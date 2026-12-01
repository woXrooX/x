/*
	window.x.Area.build(datasets, options);

	datasets: [
		{
			"label": {
				"name": string,
				"color": CSS color string (optional)
			},
			"data": {
				key: number/numeric string/null
			}
		}
	]

	options: {
		"x_axis": {
			"labels": [key, ...],
			"formatter": (key) => string
		},
		"y_axis": {
			"formatter": (value) => string
		},
		"tooltip": {
			"title": (key) => string,
			"value": (value, key, dataset) => string
		}
	}
*/



import escape_HTML from "/JavaScript/modules/parser/escape_HTML.js";

export class Area extends HTMLElement {
	/////////////////////////// Static

	/////////// Variables

	static #default_colors = ["#e05252", "#4cbb6c", "#4c8dea", "#e0a13a", "#9b6cd9", "#3bb8b0"];

	static #instance_counter = 0;

	static #animation_duration = 700;
	static #animation_stagger = 80;
	// Time (ms) for the hover to glide to a new point. It is an exponential ease-out, about 99% there by then.
	static #hover_duration = 200;
	static #reduced_motion = matchMedia("(prefers-reduced-motion: reduce)");

	//// Static initialization blocks
	// Will be evaluated during class initialization.
	// Kept after all static variables: defining the element can immediately upgrade
	// existing <x-chart-area> tags, which runs the constructor and needs the timing values ready.
	static {
		if (!customElements.get("x-chart-area")) customElements.define("x-chart-area", Area);
	}

	/////////// APIs

	static build(datasets, options = null) {
		const chart = document.createElement("x-chart-area");
		chart.options = options;
		chart.datasets = datasets;
		return chart;
	}

	/////////// Helpers

	static #to_number(value) {
		if (value === null || value === undefined || value === "") return null;
		const number = Number(value);
		return Number.isFinite(number) ? number : null;
	}

	static #round(value) {
		return Math.round(value * 100) / 100;
	}

	static #clamp(value, min, max) {
		return Math.min(Math.max(value, min), max);
	}

	static #max_of(values) {
		return values.reduce((result, value) => Math.max(result, value), 0);
	}

	static #resolve_label(dataset, index) {
		return {
			name: String(dataset?.label?.name ?? `Series ${index + 1}`),
			color: String(dataset?.label?.color ?? Area.#default_colors[index % Area.#default_colors.length])
		};
	}

	// Ticks at 1, 2 or 5 × 10^n steps, rounding the step to the nearest nice value
	// (not always up) so the axis fits the data tightly. Ticks are integer multiples
	// of the step, so 0 always lands exactly on a tick.
	static #nice_ticks(min, max, count) {
		if (min === max) max = min + 1;
		const raw_step = (max - min) / count;
		const magnitude = Math.pow(10, Math.floor(Math.log10(raw_step)));
		const residual = raw_step / magnitude;
		let multiplier = 10;
		if (residual < 1.5) multiplier = 1;
		else if (residual < 3) multiplier = 2;
		else if (residual < 7) multiplier = 5;
		const step = multiplier * magnitude;
		const start_index = Math.floor(min / step);
		const end_index = Math.ceil(max / step);
		const ticks = [];
		for (let i = start_index; i <= end_index; i++) {
			ticks.push(Number((i * step).toPrecision(12)));
		}
		return ticks;
	}

	// Monotone cubic interpolation (Fritsch–Carlson).
	// Smooth, but never overshoots above or below neighbouring points.
	static #monotone_path(points) {
		const count = points.length;
		const slopes = [];
		for (let i = 0; i < count - 1; i++) {
			slopes.push((points[i + 1].y - points[i].y) / (points[i + 1].x - points[i].x));
		}

		const tangents = [slopes[0]];
		for (let i = 1; i < count - 1; i++) {
			if (slopes[i - 1] * slopes[i] <= 0) tangents.push(0);
			else tangents.push((slopes[i - 1] + slopes[i]) / 2);
		}
		tangents.push(slopes[count - 2]);

		for (let i = 0; i < count - 1; i++) {
			if (slopes[i] === 0) {
				tangents[i] = 0;
				tangents[i + 1] = 0;
				continue;
			}
			const a = tangents[i] / slopes[i];
			const b = tangents[i + 1] / slopes[i];
			const sum = a * a + b * b;
			if (sum > 9) {
				const scale = 3 / Math.sqrt(sum);
				tangents[i] = scale * a * slopes[i];
				tangents[i + 1] = scale * b * slopes[i];
			}
		}

		let path = `M ${Area.#round(points[0].x)} ${Area.#round(points[0].y)}`;
		for (let i = 0; i < count - 1; i++) {
			const start = points[i];
			const end = points[i + 1];
			const third = (end.x - start.x) / 3;
			path += ` C ${Area.#round(start.x + third)} ${Area.#round(start.y + tangents[i] * third)}`;
			path += ` ${Area.#round(end.x - third)} ${Area.#round(end.y - tangents[i + 1] * third)}`;
			path += ` ${Area.#round(end.x)} ${Area.#round(end.y)}`;
		}
		return path;
	}

	/////////////////////////// Object

	/////////// Variables

	#datasets = [];
	#options = {};
	#width = 0;
	#height = 0;
	#layout = null;
	#hover_index = -1;
	// Where the hover is drawn now and where it is heading, both { x, offset, top, dots }:
	// crosshair x, tooltip left relative to that x, tooltip top, and one y per dot.
	#hover_now = null;
	#hover_goal = null;
	#tooltip_width = 0;
	#tooltip_height = 0;
	#tooltip_on_left = false;
	#frame = null;
	#frame_time = null;
	#observer = null;
	#intersection_observer = null;
	#visible = false;
	#should_animate = true;
	#animation_timer = null;
	#focused_index = -1;
	#uid;
	#plot;
	#svg;
	#hover_layer = null;
	#crosshair = null;
	#hover_dots = [];
	#measure_text = null;
	#tooltip;
	#legend;

	/////////// APIs

	constructor() {
		super();
		Area.#instance_counter += 1;
		this.#uid = `x_chart_area_${Area.#instance_counter}`;

		const root = this.attachShadow({ mode: "open" });

		root.innerHTML = `
			<style>
				:host {
					display: block;
					width: 100%;
					height: 100%;
					min-height: 0;
				}

				.wrapper {
					display: flex;
					flex-direction: column;
					width: 100%;
					height: 100%;
					font-size: var(--x-chart-area-font-size, 12px);
					color: var(--x-chart-area-text-color, currentColor);
				}

				.plot {
					position: relative;
					flex: 1 1 auto;
					min-height: var(--x-chart-area-min-height, 400px);
				}

				svg {
					position: absolute;
					inset: 0;
					display: block;
					width: 100%;
					height: 100%;
					overflow: visible;
				}

				svg text {
					fill: var(--x-chart-area-text-color, currentColor);
					font: inherit;
				}

				.grid {
					stroke: var(--x-chart-area-grid-color, rgba(128, 128, 128, 0.2));
					stroke-width: 1;
				}

				.grid.zero {
					stroke: var(--x-chart-area-zero-color, rgba(128, 128, 128, 0.6));
				}

				.tick {
					stroke: var(--x-chart-area-zero-color, rgba(128, 128, 128, 0.6));
					stroke-width: 1;
				}

				.line {
					fill: none;
					vector-effect: non-scaling-stroke;
					stroke-width: 2;
					stroke-linejoin: round;
					stroke-linecap: round;
				}

				.series {
					transform-box: view-box;
					transform-origin: 0 var(--zero-y, 0px);
					transition: opacity 150ms ease;
				}

				svg.focused .series {
					opacity: 0.12;
				}

				svg.focused .series.active {
					opacity: 1;
				}

				/* Hidden until the chart scrolls into view, then grown from the zero line. */
				svg.waiting .series {
					transform: scaleY(0);
				}

				svg.animate .series {
					animation: x_chart_area_grow ${Area.#animation_duration}ms cubic-bezier(0.22, 1, 0.36, 1) both;
					animation-delay: calc(var(--index) * ${Area.#animation_stagger}ms);
				}

				@keyframes x_chart_area_grow {
					from {
						transform: scaleY(0);
					}
					to {
						transform: scaleY(1);
					}
				}

				.hover {
					opacity: 0;
					transition: opacity 120ms ease;
				}

				.hover.visible {
					opacity: 1;
				}

				/*
					Crosshair, dots and tooltip stay in the DOM. JavaScript moves them every frame via transform
					(see #on_frame), so they get no transform transition here.
				*/
				.crosshair {
					stroke: var(--x-chart-area-crosshair-color, rgba(128, 128, 128, 0.7));
					stroke-width: 1;
					stroke-dasharray: 4 4;
				}

				.hover_dot {
					stroke: var(--x-chart-area-dot-stroke, rgba(255, 255, 255, 0.9));
					stroke-width: 2;
					transition: opacity 120ms ease;
				}

				.hover_dot.empty {
					opacity: 0;
				}

				.tooltip {
					position: absolute;
					top: 0;
					left: 0;
					z-index: 1;
					opacity: 0;
					visibility: hidden;
					padding: 8px 10px;
					border: 1px solid var(--x-chart-area-tooltip-border, rgba(255, 255, 255, 0.12));
					border-radius: 6px;
					background: var(--x-chart-area-tooltip-background, rgba(24, 25, 30, 0.95));
					color: var(--x-chart-area-tooltip-color, #ffffff);
					white-space: nowrap;
					pointer-events: none;
					box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
					/* Own compositor layer: moving it every frame only recomposites, no repaint. */
					will-change: transform;
					transition: opacity 120ms ease, visibility 0s linear 120ms;
				}

				.tooltip.visible {
					opacity: 1;
					visibility: visible;
					transition: opacity 120ms ease, visibility 0s;
				}

				.tooltip_title {
					margin-bottom: 4px;
					font-weight: 600;
				}

				.tooltip_rows {
					display: grid;
					grid-template-columns: auto minmax(0, auto) auto;
					align-items: center;
					column-gap: 6px;
					row-gap: 2px;
				}

				.tooltip_name {
					max-width: var(--x-chart-area-tooltip-name-max-width, 180px);
					overflow: hidden;
					text-overflow: ellipsis;
				}

				.tooltip_value {
					padding-left: 16px;
					text-align: right;
					font-variant-numeric: tabular-nums;
				}

				.swatch {
					flex: none;
					width: 10px;
					height: 10px;
					border-radius: 50%;
				}

				.legend {
					flex: none;
					display: flex;
					flex-wrap: wrap;
					justify-content: center;
					gap: 4px 12px;
					padding-top: 8px;
				}

				.legend:empty {
					display: none;
				}

				.legend_item {
					display: inline-flex;
					align-items: center;
					gap: 6px;
					padding: 2px 4px;
					border: 0;
					border-radius: 4px;
					background: none;
					color: inherit;
					font: inherit;
					cursor: pointer;
					transition: opacity 150ms ease;
				}

				.legend_item:focus-visible {
					outline: 2px solid var(--x-chart-area-focus-color, currentColor);
					outline-offset: 2px;
				}

				.legend.focused .legend_item:not(.active) {
					opacity: 0.45;
				}
			</style>
			<div class="wrapper">
				<div class="plot">
					<svg></svg>
					<div class="tooltip"></div>
				</div>
				<div class="legend"></div>
			</div>
		`;

		this.#plot = root.querySelector(".plot");
		this.#svg = root.querySelector("svg");
		this.#tooltip = root.querySelector(".tooltip");
		this.#legend = root.querySelector(".legend");

		this.#plot.addEventListener("pointermove", this.#on_pointer_move);
		this.#plot.addEventListener("pointerdown", this.#on_pointer_move);
		this.#plot.addEventListener("pointerleave", this.#on_pointer_leave);

		this.#legend.addEventListener("pointerover", this.#on_legend_enter);
		this.#legend.addEventListener("pointerout", this.#on_legend_leave);
		this.#legend.addEventListener("focusin", this.#on_legend_enter);
		this.#legend.addEventListener("focusout", this.#on_legend_leave);
	}

	get datasets() {
		return this.#datasets;
	}

	set datasets(value) {
		this.#datasets = Array.isArray(value) ? value : [];
		this.#focused_index = -1;
		this.#render_legend();
		this.#render();
	}

	get options() {
		return this.#options;
	}

	set options(value) {
		this.#options = value && typeof value === "object" ? value : {};
		this.#render();
	}

	connectedCallback() {
		if (!this.#observer) {
			this.#observer = new ResizeObserver((entries) => {
				const rect = entries[entries.length - 1].contentRect;
				const width = Math.floor(rect.width);
				const height = Math.floor(rect.height);
				if (width === this.#width && height === this.#height) return;
				this.#width = width;
				this.#height = height;
				this.#render();
			});
		}
		this.#observer.observe(this.#plot);

		// Text widths change when web fonts finish loading, so re-measure then.
		document.fonts.addEventListener("loadingdone", this.#on_fonts_loaded);
		document.fonts.ready.then(this.#on_fonts_loaded);

		// Hold the first-load animation until the chart is actually on screen.
		if (this.#should_animate) {
			if (!this.#intersection_observer) {
				this.#intersection_observer = new IntersectionObserver((entries) => {
					this.#visible = entries[entries.length - 1].isIntersecting;
					if (this.#visible) this.#maybe_animate();
					if (!this.#should_animate) this.#intersection_observer.disconnect();
				});
			}
			this.#intersection_observer.observe(this);
		}
	}

	disconnectedCallback() {
		if (this.#observer) this.#observer.disconnect();
		if (this.#intersection_observer) this.#intersection_observer.disconnect();
		document.fonts.removeEventListener("loadingdone", this.#on_fonts_loaded);
		if (this.#animation_timer) this.#finish_animation();
		this.#visible = false;
		this.#hide_tooltip();
	}

	/////////// Helpers

	#on_fonts_loaded = () => {
		if (this.isConnected) this.#render();
	};

	// Reads options.x_axis, options.y_axis and options.tooltip, filling in defaults.
	#config() {
		const options = this.#options;
		const x_axis = options.x_axis || {};
		const y_axis = options.y_axis || {};
		const tooltip = options.tooltip || {};
		const number_format = new Intl.NumberFormat();
		const x_format = typeof x_axis.formatter === "function" ? x_axis.formatter : (key) => String(key);
		const y_format = typeof y_axis.formatter === "function" ? y_axis.formatter : (value) => number_format.format(value);
		return {
			labels: Array.isArray(x_axis.labels) ? x_axis.labels : [],
			x_axis: x_format,
			y_axis: y_format,
			tooltip_title: typeof tooltip.title === "function" ? tooltip.title : x_format,
			tooltip_value: typeof tooltip.value === "function" ? tooltip.value : (value) => y_format(value)
		};
	}

	// Measures with a real SVG <text> so the width matches exactly how labels render.
	#measure(text) {
		this.#measure_text.textContent = text;
		return this.#measure_text.getComputedTextLength();
	}

	#clear() {
		this.#svg.innerHTML = "";
		this.#hover_layer = null;
		this.#crosshair = null;
		this.#hover_dots = [];
		this.#measure_text = null;
		this.#layout = null;
	}

	#render_legend() {
		this.#legend.innerHTML = this.#datasets.map((dataset, index) => {
			const label = Area.#resolve_label(dataset, index);
			return `<button type="button" class="legend_item" data-index="${index}"><span class="swatch" style="background: ${escape_HTML(label.color)}"></span>${escape_HTML(label.name)}</button>`;
		}).join("");
	}

	#render() {
		this.#hide_tooltip();
		// A redraw moves every point, so the next hover starts fresh.
		this.#hover_now = null;
		this.#hover_goal = null;
		const width = this.#width;
		const height = this.#height;
		const formatters = this.#config();
		const labels = formatters.labels;
		if (width <= 0 || height <= 0 || labels.length === 0) {
			this.#clear();
			return;
		}

		const series = this.#datasets.map((dataset, index) => {
			const label = Area.#resolve_label(dataset, index);
			return {
				dataset: dataset,
				name: label.name,
				color: label.color,
				values: labels.map((key) => Area.#to_number(dataset?.data?.[key]))
			};
		});

		// Starting at 0 keeps the zero line always inside the y domain.
		let min = 0;
		let max = 0;
		for (const item of series) {
			for (const value of item.values) {
				if (value === null) continue;
				if (value < min) min = value;
				if (value > max) max = value;
			}
		}

		const computed = getComputedStyle(this.#plot);
		const font_size = parseFloat(computed.fontSize) || 12;

		const tick_length = 5;
		const label_gap = 8;
		const top = Math.ceil(font_size / 2) + 2;
		const bottom = height - Math.ceil(font_size) - tick_length - label_gap - 4;
		if (bottom - top < 10) {
			this.#clear();
			return;
		}

		// Temporary measuring element; replaced by the final markup below.
		this.#svg.innerHTML = `<text visibility="hidden"></text>`;
		this.#measure_text = this.#svg.firstChild;

		const ticks = Area.#nice_ticks(min, max, Math.max(2, Math.round((bottom - top) / 50)));
		const y_texts = ticks.map((tick) => String(formatters.y_axis(tick)));
		const x_texts = labels.map((key) => String(formatters.x_axis(key)));
		const x_widths = x_texts.map((text) => this.#measure(text));
		const max_x_width = Area.#max_of(x_widths);
		const max_y_width = Area.#max_of(y_texts.map((text) => this.#measure(text)));
		this.#measure_text = null;

		const left = Math.ceil(Math.max(max_y_width + 10, x_widths[0] / 2 + 2));
		const right = Math.floor(width - Math.max(8, max_x_width / 2 + 2));
		if (right - left < 10) {
			this.#clear();
			return;
		}

		const spacing = labels.length > 1 ? (right - left) / (labels.length - 1) : 0;
		const x_of = (index) => (labels.length > 1 ? left + index * spacing : (left + right) / 2);
		const y_min = ticks[0];
		const y_max = ticks[ticks.length - 1];
		const y_of = (value) => bottom - ((value - y_min) / (y_max - y_min)) * (bottom - top);
		const zero_y = Area.#round(y_of(0));

		// Show every nth x label so labels never overlap.
		const label_step = spacing > 0 ? Math.max(1, Math.ceil((max_x_width + 16) / spacing)) : 1;

		let grid = "";
		ticks.forEach((tick, index) => {
			const y = Area.#round(y_of(tick));
			grid += `<line class="${tick === 0 ? "grid zero" : "grid"}" x1="${left}" x2="${right}" y1="${y}" y2="${y}"></line>`;
			grid += `<text x="${left - 10}" y="${y}" text-anchor="end" dominant-baseline="middle">${escape_HTML(y_texts[index])}</text>`;
		});

		let x_axis = "";
		labels.forEach((key, index) => {
			// First and last are always shown; regular labels too close to the last are skipped.
			const last_index = labels.length - 1;
			const is_edge = index === 0 || index === last_index;
			const is_regular = index % label_step === 0 && last_index - index >= label_step;
			if (!is_edge && !is_regular) return;
			const x = Area.#round(x_of(index));
			x_axis += `<line class="tick" x1="${x}" x2="${x}" y1="${bottom}" y2="${bottom + tick_length}"></line>`;
			x_axis += `<text x="${x}" y="${bottom + tick_length + label_gap}" text-anchor="middle" dominant-baseline="hanging">${escape_HTML(x_texts[index])}</text>`;
		});

		// Fade toward the zero line from both sides (positive and negative).
		const zero_offset = Area.#round(Area.#clamp((zero_y - top) / (bottom - top), 0, 1));
		let defs = "";
		let areas = "";
		let lines = "";

		series.forEach((item, index) => {
			const gradient_id = `${this.#uid}_${index}`;
			const color = escape_HTML(item.color);
			defs += `<linearGradient id="${gradient_id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${top}" y2="${bottom}">`;
			defs += `<stop offset="0" style="stop-color: ${color}; stop-opacity: 0.5"></stop>`;
			defs += `<stop offset="${zero_offset}" style="stop-color: ${color}; stop-opacity: 0.05"></stop>`;
			defs += `<stop offset="1" style="stop-color: ${color}; stop-opacity: 0.5"></stop>`;
			defs += `</linearGradient>`;

			// Split into runs of consecutive non-null values; null = gap.
			const runs = [];
			let current = [];
			item.values.forEach((value, value_index) => {
				if (value === null) {
					if (current.length > 0) runs.push(current);
					current = [];
					return;
				}
				current.push({ x: x_of(value_index), y: y_of(value) });
			});
			if (current.length > 0) runs.push(current);

			let area_markup = "";
			let line_markup = "";
			for (const run of runs) {
				if (run.length === 1) {
					line_markup += `<circle cx="${Area.#round(run[0].x)}" cy="${Area.#round(run[0].y)}" r="3" style="fill: ${color}"></circle>`;
					continue;
				}
				const curve = Area.#monotone_path(run);
				const first = run[0];
				const last = run[run.length - 1];
				area_markup += `<path d="${curve} L ${Area.#round(last.x)} ${zero_y} L ${Area.#round(first.x)} ${zero_y} Z" fill="url(#${gradient_id})"></path>`;
				line_markup += `<path class="line" d="${curve}" style="stroke: ${color}"></path>`;
			}

			// Each series gets a group in the area layer and one in the line layer,
			// so it can be dimmed or animated as a unit while lines stay above all areas.
			const group = `class="series" data-index="${index}" style="--index: ${index}"`;
			areas += `<g ${group}>${area_markup}</g>`;
			lines += `<g ${group}>${line_markup}</g>`;
		});

		let hover = `<line class="crosshair" x1="0" x2="0" y1="${top}" y2="${bottom}"></line>`;
		for (const item of series) {
			hover += `<circle class="hover_dot empty" cx="0" cy="0" r="4" style="fill: ${escape_HTML(item.color)}"></circle>`;
		}

		this.#svg.style.setProperty("--zero-y", `${zero_y}px`);
		this.#svg.innerHTML = `<defs>${defs}</defs>${grid}<g class="areas">${areas}</g><g class="lines">${lines}</g>${x_axis}<g class="hover">${hover}</g>`;
		this.#hover_layer = this.#svg.querySelector(".hover");
		this.#crosshair = this.#hover_layer.querySelector(".crosshair");
		this.#hover_dots = [...this.#hover_layer.querySelectorAll(".hover_dot")];
		this.#layout = {
			labels: labels,
			series: series,
			x_of: x_of,
			y_of: y_of,
			left: left,
			right: right,
			top: top,
			bottom: bottom,
			spacing: spacing,
			formatters: formatters
		};

		this.#apply_focus();
		this.#maybe_animate();
	}

	#maybe_animate() {
		if (!this.#should_animate || !this.#layout) return;
		if (Area.#reduced_motion.matches) {
			this.#should_animate = false;
			return;
		}
		if (!this.#visible) {
			this.#svg.classList.add("waiting");
			return;
		}

		this.#should_animate = false;
		this.#svg.classList.remove("waiting");
		this.#svg.classList.add("animate");
		const total = Area.#animation_duration + Math.max(0, this.#layout.series.length - 1) * Area.#animation_stagger;
		this.#animation_timer = setTimeout(() => this.#finish_animation(), total + 50);
	}

	// Removing the class matters: later redraws (resize, data) must not replay the animation.
	#finish_animation() {
		clearTimeout(this.#animation_timer);
		this.#animation_timer = null;
		this.#svg.classList.remove("waiting", "animate");
	}

	#on_legend_enter = (event) => {
		const item = event.target.closest(".legend_item");
		if (item) this.#set_focus(Number(item.dataset.index));
	};

	#on_legend_leave = (event) => {
		const next = event.relatedTarget instanceof Element ? event.relatedTarget.closest(".legend_item") : null;
		if (!next) this.#set_focus(-1);
	};

	#set_focus(index) {
		if (index === this.#focused_index) return;
		this.#focused_index = index;
		this.#apply_focus();
	}

	#apply_focus() {
		const index = this.#focused_index;
		const focused = index >= 0;
		this.#svg.classList.toggle("focused", focused);
		this.#legend.classList.toggle("focused", focused);

		for (const element of this.#svg.querySelectorAll(".series")) {
			const active = Number(element.dataset.index) === index;
			element.classList.toggle("active", active);
			// SVG stacks by DOM order, so move the active series to the top of its layer.
			if (active) element.parentNode.appendChild(element);
		}
		for (const item of this.#legend.querySelectorAll(".legend_item")) {
			item.classList.toggle("active", Number(item.dataset.index) === index);
		}
	}

	#on_pointer_move = (event) => {
		const layout = this.#layout;
		if (!layout) return;

		const rect = this.#plot.getBoundingClientRect();
		const pointer_x = event.clientX - rect.left;
		const pointer_y = event.clientY - rect.top;
		const outside_x = pointer_x < layout.left - 8 || pointer_x > layout.right + 8;
		const outside_y = pointer_y < layout.top || pointer_y > layout.bottom;
		if (outside_x || outside_y) {
			this.#hide_tooltip();
			return;
		}

		let index = 0;
		if (layout.spacing > 0) {
			index = Area.#clamp(Math.round((pointer_x - layout.left) / layout.spacing), 0, layout.labels.length - 1);
		}

		const appearing = this.#hover_index === -1;
		if (index !== this.#hover_index) {
			this.#hover_index = index;
			this.#draw_hover(index);
		}
		this.#aim_hover(index, pointer_y);

		if (!appearing) {
			this.#request_frame();
			return;
		}

		// A new hover appears in place instead of gliding in from where the last one ended.
		const goal = this.#hover_goal;
		this.#hover_now = { x: goal.x, offset: goal.offset, top: goal.top, dots: [...goal.dots] };
		this.#apply_hover();
		this.#hover_layer.classList.add("visible");
		this.#tooltip.classList.add("visible");
	};

	#on_pointer_leave = () => {
		this.#hide_tooltip();
	};

	// Fills the tooltip for one point. Runs only when the point changes, not on every mouse move.
	#draw_hover(index) {
		const layout = this.#layout;
		const key = layout.labels[index];
		let rows = "";

		layout.series.forEach((item, series_index) => {
			const value = item.values[index];
			this.#hover_dots[series_index].classList.toggle("empty", value === null);
			if (value === null) return;

			const color = escape_HTML(item.color);
			const text = String(layout.formatters.tooltip_value(value, key, item.dataset));
			rows += `<span class="swatch" style="background: ${color}"></span><span class="tooltip_name">${escape_HTML(item.name)}</span><span class="tooltip_value">${escape_HTML(text)}</span>`;
		});

		const title = String(layout.formatters.tooltip_title(key));
		this.#tooltip.innerHTML = `<div class="tooltip_title">${escape_HTML(title)}</div><div class="tooltip_rows">${rows}</div>`;

		// Reading a size right after changing the DOM forces a layout, so measure once here
		// and reuse the numbers on every mouse move and frame.
		this.#tooltip_width = this.#tooltip.offsetWidth;
		this.#tooltip_height = this.#tooltip.offsetHeight;
	}

	// Sets where the crosshair, dots and tooltip should end up for this point and pointer height.
	#aim_hover(index, pointer_y) {
		const layout = this.#layout;
		const previous = this.#hover_goal;
		const gap = 12;
		const flip_back_room = layout.spacing + 40;
		const x = layout.x_of(index);
		const width = this.#tooltip_width;
		const height = this.#tooltip_height;

		// Right of the crosshair, or left when it doesn't fit. Once on the left it comes back only with room
		// to spare: one point's spacing plus 40px. Neighbouring points differ by about one spacing,
		// so wobbling between them can't make it swing.
		const right_room = this.#width - (x + gap + width);
		const left_room = x - gap - width;
		const needed_room = this.#tooltip_on_left ? flip_back_room : 0;
		this.#tooltip_on_left = right_room < needed_room && (right_room < 0 || left_room >= 0);

		this.#hover_goal = {
			x: x,
			offset: this.#tooltip_on_left ? -gap - width : gap,
			top: Area.#clamp(pointer_y - height / 2, 0, Math.max(0, this.#height - height)),
			// A dot with no value is faded out and keeps its last height,
			// so when it returns it glides from nearby instead of from the chart's corner.
			dots: layout.series.map((item, series_index) => {
				const value = item.values[index];
				if (value !== null) return layout.y_of(value);
				return previous ? previous.dots[series_index] : layout.y_of(0);
			})
		};
	}

	// Puts the crosshair, dots and tooltip where #hover_now says.
	#apply_hover() {
		const now = this.#hover_now;
		const x = Area.#round(now.x);
		this.#crosshair.style.transform = `translate(${x}px, 0px)`;
		this.#hover_dots.forEach((dot, index) => {
			dot.style.transform = `translate(${x}px, ${Area.#round(now.dots[index])}px)`;
		});

		// The tooltip is placed from the crosshair's current x, so the two always move as one.
		// Snapped to whole device pixels so its text stays sharp while it moves.
		const ratio = window.devicePixelRatio || 1;
		const left = Area.#clamp(now.x + now.offset, 0, Math.max(0, this.#width - this.#tooltip_width));
		this.#tooltip.style.transform = `translate(${Math.round(left * ratio) / ratio}px, ${Math.round(now.top * ratio) / ratio}px)`;
	}

	#request_frame() {
		if (this.#frame === null) this.#frame = requestAnimationFrame(this.#on_frame);
	}

	#cancel_frame() {
		if (this.#frame !== null) cancelAnimationFrame(this.#frame);
		this.#frame = null;
		this.#frame_time = null;
	}

	// One step of the hover glide. Requests the next frame until everything has arrived.
	#on_frame = (time) => {
		// Real time since the last frame keeps the speed the same at 60, 120 or 144 Hz.
		const elapsed = this.#frame_time === null ? 1000 / 60 : Math.min(time - this.#frame_time, 100);
		this.#frame_time = time;

		// Exponential ease-out: each millisecond covers the same share of the remaining distance.
		// If the goal moves mid-glide, the motion just bends toward it; nothing restarts.
		const share = Area.#reduced_motion.matches ? 1 : 1 - Math.exp(-5 * elapsed / Area.#hover_duration);
		const now = this.#hover_now;
		const goal = this.#hover_goal;
		let moving = false;
		const ease = (from, to) => {
			const next = from + (to - from) * share;
			if (Math.abs(to - next) < 0.1) return to;
			moving = true;
			return next;
		};

		now.x = ease(now.x, goal.x);
		now.offset = ease(now.offset, goal.offset);
		now.top = ease(now.top, goal.top);
		now.dots = now.dots.map((y, index) => ease(y, goal.dots[index]));
		this.#apply_hover();

		this.#frame = null;
		if (moving) this.#request_frame();
		else this.#frame_time = null;
	};

	#hide_tooltip() {
		this.#hover_index = -1;
		this.#tooltip_on_left = false;
		this.#cancel_frame();
		this.#tooltip.classList.remove("visible");
		if (this.#hover_layer) this.#hover_layer.classList.remove("visible");
	}
}

window.x["Area"] = Area;

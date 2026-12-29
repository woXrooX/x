/*
	window.x.Bar.build(data, options);

	data: [
		{
			"name": string,
			"value": number/numeric string/null, or a list of them for a bar with several values,
			"color": CSS color string, or a list with one per value (optional)
		}
	]

	options: {
		"direction": "vertical"/"horizontal",
		"layout": "overlapping"/"side_by_side"/"stacked",
		"values": [
			{
				"name": string,
				"color": CSS color string (optional),
				"negative_color": CSS color string (optional, used below zero)
			}
		],
		"color": CSS color string,
		"name_axis": {
			"formatter": (item) => string
		},
		"value_axis": {
			"visible": true/false,
			"formatter": (value) => string
		},
		"tooltip": {
			"name": (item) => string,
			"value": (item, index) => string
		},
		"legend": {
			"visible": true/false
		},
		"empty": string
	}

	Bars with several values:
		"values" describes each value once, in the order of the lists in the data. The names show in the tooltip and the legend.
		The tooltip's "value" runs once for each value: item.value is the list, and index says which one it is.

	Layouts of those bars:
		overlapping (default): all start at zero, later values in front. Where a longer bar covers a shorter one, a thin gap marks the end of the shorter one.
		side_by_side: all start at zero, next to each other.
		stacked: each starts where the one before it ends, so together they reach the total. Values below zero stack in the other direction.

	The layout can change at any time, the data stays the same:
		chart.options = {...chart.options, "layout": "stacked"};
*/



import escape_HTML from "/JavaScript/modules/parser/escape_HTML.js";

// Standard class style
export class Bar extends HTMLElement {
	/////////////////////////// Static

	/////////// Variables
	static #default_colors = ["var(--color-brand, #6366f1)", "#e05252", "#4cbb6c", "#e0a13a", "#9b6cd9", "#3bb8b0"];
	static #instance_counter = 0;
	static #bar_ratio = 0.64;
	static #bar_max_width = 56;
	static #bar_radius = 6;
	static #bar_extra = 3; // Added to every bar's thickness, but always leaves 2px between neighbours.
	static #part_gap = 2; // Between the parts of one bar, when it has several values.
	static #tick_length = 5;
	static #label_gap = 8;
	static #tick_spacing = 56;
	static #tick_label_min_gap = 16;
	static #bar_max_thickness = 28;
	static #name_gap = 6;
	static #tooltip_gap = 12;
	static #animation_duration = 700;
	static #animation_stagger = 50;
	// Hover timing in ms: the bar highlight transitions, and the band and tooltip glide
	// (an exponential ease-out, about 99% of the way there by then).
	static #hover_duration = 180;
	static #hover_easing = "cubic-bezier(0.22, 1, 0.36, 1)";
	static #reduced_motion = matchMedia("(prefers-reduced-motion: reduce)");

	//// Static initialization blocks
	// Must come after all static variables: defining the element can upgrade
	// existing <x-chart-bar> tags right away, which runs the constructor,
	// and the constructor reads #instance_counter and the timing values.
	static {
		if (!customElements.get("x-chart-bar")) customElements.define("x-chart-bar", Bar);
	}

	/////////// APIs

	static build(data, options = null) {
		const chart = document.createElement("x-chart-bar");
		chart.options = options;
		chart.data = data;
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

	/*
		An item is one bar, and each of its values is a part of that bar.
		Formatters receive item.data: a copy of the caller's item with name as a string and value as the number the bar was drawn from,
		or the list of them. The caller's object is never changed.
	*/
	static #resolve_items(data, options) {
		const items = [];

		if (!Array.isArray(data)) return items;

		for (const item of data) {
			const name = String(item?.name ?? '');
			const is_list = Array.isArray(item?.value);
			const numbers = [];
			const parts = [];

			for (const [index, entry] of (is_list ? item.value : [item?.value]).entries()) {
				const value = Bar.#to_number(entry);

				numbers.push(value);
				parts.push({value, color: Bar.#resolve_color(options, index, value, item)});
			}

			const [min, max] = Bar.#place_parts(parts, options?.layout);

			items.push({
				data: {...item, name, value: is_list ? numbers : numbers[0]},
				name,
				parts,
				min,
				max
			});
		}

		return items;
	}

	// The item's own color wins, then the one "values" has for this value, then the defaults.
	static #resolve_color(options, index, value = null, item = null) {
		const own_color = Array.isArray(item?.color) ? item.color[index] : item?.color;
		const description = options?.values?.[index];
		const negative_color = value < 0 ? description?.negative_color : null;
		const first_color = index === 0 ? options?.color : null;
		const default_color = Bar.#default_colors[index % Bar.#default_colors.length];

		return String(own_color ?? negative_color ?? description?.color ?? first_color ?? default_color);
	}

	/*
		The one place where the layouts differ, apart from side by side parts each getting a lane of their own.
		Every part gets a start and its stops, as values, not pixels. It's drawn from the start through each stop, with a gap after every stop but the last.
		Returns how far the whole bar reaches below and above zero.
	*/
	static #place_parts(parts, layout) {
		const is_stacked = layout === "stacked";
		const is_overlapping = !is_stacked && layout !== "side_by_side";
		let min = 0;
		let max = 0;

		for (const [index, part] of parts.entries()) {
			part.start = 0;
			part.stops = [];

			if (part.value === null) continue;

			// Values above and below zero pile up on their own side, so min and max are also the two ends of the stack so far
			if (is_stacked) part.start = part.value < 0 ? min : max;

			// This part is in front of the ones before it. Where it would hide the end of a shorter one, it stops to show it.
			if (is_overlapping)
				for (const {value} of parts.slice(0, index))
					if (Math.sign(value) === Math.sign(part.value) && Math.abs(value) < Math.abs(part.value)) part.stops.push(value);

			part.stops.sort((a, b) => Math.abs(a) - Math.abs(b));
			part.stops.push(part.start + part.value);

			min = Math.min(min, part.stops.at(-1));
			max = Math.max(max, part.stops.at(-1));
		}

		// In a stack only the outer ends are round
		for (const part of parts) part.is_round = !is_stacked || part.stops.at(-1) === min || part.stops.at(-1) === max;

		return [min, max];
	}

	// Ticks at 1, 2 or 5 × 10^n steps. Ticks are integer multiples of the step,
	// so 0 always lands exactly on a tick.
	static #nice_ticks(min, max, count) {
		if (min === max) max = min + 1;
		const raw_step = (max - min) / Math.max(1, count);
		const power = Math.pow(10, Math.floor(Math.log10(raw_step)));
		const fraction = raw_step / power;

		let multiplier = 10;
		if (fraction < 1.5) multiplier = 1;
		else if (fraction < 3) multiplier = 2;
		else if (fraction < 7) multiplier = 5;

		const step = multiplier * power;
		const decimals = Math.max(0, -Math.floor(Math.log10(step)));
		const ticks = [];
		for (let i = Math.floor(min / step); i <= Math.ceil(max / step); i++) ticks.push(Number((i * step).toFixed(decimals)));
		return ticks;
	}

	// Rounded corners only on the far end of the bar; the end on the zero line stays flat.
	static #bar_path_vertical(x, width, y_end, y_zero, radius) {
		const round = Bar.#round;
		const r = round(Math.min(radius, width / 2, Math.abs(y_zero - y_end)));
		const left = round(x);
		const right = round(x + width);
		const zero = round(y_zero);
		const end = round(y_end);

		if (y_end <= y_zero) {
			return `M ${left} ${zero} V ${round(end + r)} A ${r} ${r} 0 0 1 ${round(left + r)} ${end} H ${round(right - r)} A ${r} ${r} 0 0 1 ${right} ${round(end + r)} V ${zero} Z`;
		}
		return `M ${left} ${zero} V ${round(end - r)} A ${r} ${r} 0 0 0 ${round(left + r)} ${end} H ${round(right - r)} A ${r} ${r} 0 0 0 ${right} ${round(end - r)} V ${zero} Z`;
	}

	static #bar_path_horizontal(y, height, x_end, x_zero, radius) {
		const round = Bar.#round;
		const r = round(Math.min(radius, height / 2, Math.abs(x_end - x_zero)));
		const top = round(y);
		const bottom = round(y + height);
		const zero = round(x_zero);
		const end = round(x_end);

		if (x_end >= x_zero) {
			return `M ${zero} ${top} H ${round(end - r)} A ${r} ${r} 0 0 1 ${end} ${round(top + r)} V ${round(bottom - r)} A ${r} ${r} 0 0 1 ${round(end - r)} ${bottom} H ${zero} Z`;
		}
		return `M ${zero} ${top} H ${round(end + r)} A ${r} ${r} 0 0 0 ${end} ${round(top + r)} V ${round(bottom - r)} A ${r} ${r} 0 0 0 ${round(end + r)} ${bottom} H ${zero} Z`;
	}

	/////////////////////////// Object

	/////////// Variables
	#data = [];
	#options = {};
	#items = [];
	#part_count = 1; // The most values any bar has.
	#lane_count = 1; // How many parts sit next to each other in a bar.
	#width = 0;
	#height = 0;
	#layout = null;
	#hover_index = -1;
	#focused_index = -1; // The value picked out by the legend.
	/*
		Where the hover is drawn now and where it is heading, both { position, offset, follow }:
		position: start of the hovered band along the category axis (x for vertical bars, y for horizontal),
		offset: the tooltip's start relative to position, on the same axis,
		follow: the tooltip's coordinate on the other axis, where it follows the pointer.
	*/
	#hover_now = null;
	#hover_goal = null;
	#tooltip_width = 0;
	#tooltip_height = 0;
	#tooltip_flipped = false; // Left of the bar (vertical) or above it (horizontal), instead of the usual side.
	#frame = null;
	#frame_time = null;
	#animation_state = "waiting"; // waiting | playing | done
	#animation_timer = null;
	#resize_observer = null;
	#intersection_observer = null;
	#uid;
	#plot;
	#svg;
	#hover_band;
	#tooltip;
	#tooltip_title;
	#tooltip_rows;
	#legend;
	#measure_text;

	/////////// APIs

	constructor() {
		super();
		Bar.#instance_counter += 1;
		this.#uid = `x_chart_bar_${Bar.#instance_counter}`;

		const root = this.attachShadow({ mode: "open" });
		root.innerHTML = `
			<style>
				:host {
					display: block;
					position: relative;
					width: 100%;
					height: 100%;
					font-size: var(--x-chart-bar-font-size, 12px);
				}

				.wrapper {
					display: flex;
					flex-direction: column;
					width: 100%;
					height: 100%;
				}

				.plot {
					position: relative;
					flex: 1 1 auto;
					min-height: var(--x-chart-bar-min-height, 400px);
				}

				svg.chart {
					position: absolute;
					inset: 0;
					display: block;
					width: 100%;
					height: 100%;
					overflow: visible;
				}

				svg text {
					fill: var(--x-chart-bar-text-color, currentColor);
					font: inherit;
				}

				svg.measure {
					position: absolute;
					width: 0;
					height: 0;
					overflow: hidden;
					visibility: hidden;
				}

				.grid {
					stroke: var(--x-chart-bar-grid-color, rgba(128, 128, 128, 0.2));
					stroke-width: 1;
				}

				.grid.zero,
				.tick {
					stroke: var(--x-chart-bar-zero-color, rgba(128, 128, 128, 0.6));
					stroke-width: 1;
				}

				.bar {
					transform-box: view-box;
					transition: opacity ${Bar.#hover_duration}ms ${Bar.#hover_easing}, filter ${Bar.#hover_duration}ms ${Bar.#hover_easing};
				}

				.bars.hovering .bar:not(.active) {
					opacity: 0.35;
				}

				/* Not for bars with several values: it would turn a light gray part white. */
				.bars:not(.multiple) .bar.active {
					filter: brightness(1.12) saturate(1.1);
				}

				.part {
					transition: opacity ${Bar.#hover_duration}ms ${Bar.#hover_easing};
				}

				.bars.focused .part:not(.active) {
					opacity: 0.35;
				}

				.bars.pending .bar {
					transform: scaleY(0);
				}

				.bars.animate .bar {
					animation: x_chart_bar_grow ${Bar.#animation_duration}ms ${Bar.#hover_easing} both;
				}

				.bars.horizontal.pending .bar {
					transform: scaleX(0);
				}

				.bars.horizontal.animate .bar {
					animation-name: x_chart_bar_grow_x;
				}

				@keyframes x_chart_bar_grow_x {
					from { transform: scaleX(0); }
					to { transform: scaleX(1); }
				}

				@keyframes x_chart_bar_grow {
					from { transform: scaleY(0); }
					to { transform: scaleY(1); }
				}

				/*
					The hover band and tooltip are moved every frame by JavaScript (see #on_frame),
					so they get no transform transition. will-change keeps each on its own layer,
					so moving them only recomposites instead of repainting.
				*/
				.hover_band {
					position: absolute;
					top: 0;
					left: 0;
					border-radius: 8px;
					background: var(--x-chart-bar-hover-background, color-mix(in srgb, var(--color-brand, rgb(128, 128, 128)) 10%, transparent));
					opacity: 0;
					pointer-events: none;
					will-change: transform;
					transition: opacity 120ms ease;
				}

				.hover_band.visible {
					opacity: 1;
				}

				.tooltip {
					position: absolute;
					top: 0;
					left: 0;
					z-index: 1;
					padding: 8px 10px;
					border: 1px solid var(--x-chart-bar-tooltip-border, rgba(255, 255, 255, 0.12));
					border-radius: 6px;
					background: var(--x-chart-bar-tooltip-background, rgba(24, 25, 30, 0.95));
					color: var(--x-chart-bar-tooltip-color, #ffffff);
					white-space: nowrap;
					pointer-events: none;
					box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
					opacity: 0;
					visibility: hidden;
					will-change: transform;
					transition: opacity 120ms ease, visibility 120ms;
				}

				.tooltip.visible {
					opacity: 1;
					visibility: visible;
				}

				.tooltip_title {
					margin-bottom: 4px;
					font-weight: 600;
				}

				.tooltip_rows {
					display: grid;
					grid-template-columns: auto auto 1fr;
					align-items: center;
					gap: 2px 6px;
				}

				.tooltip_value {
					font-variant-numeric: tabular-nums;
				}

				/* A single value has no name after it, so it goes to the right edge. */
				.tooltip_value:last-child {
					grid-column: 2 / -1;
					justify-self: end;
				}

				.tooltip_name {
					opacity: 0.7;
				}

				.swatch {
					flex: none;
					width: 10px;
					height: 10px;
					border-radius: 3px;
				}

				.legend {
					flex: none;
					display: flex;
					flex-wrap: wrap;
					justify-content: center;
					gap: 4px 12px;
					padding-top: 8px;
					color: var(--x-chart-bar-text-color, currentColor);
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
					outline: 2px solid var(--x-chart-bar-focus-color, currentColor);
					outline-offset: 2px;
				}

				.legend.focused .legend_item:not(.active) {
					opacity: 0.45;
				}

				@media (prefers-reduced-motion: reduce) {
					.bars.pending .bar,
					.bars.horizontal.pending .bar {
						transform: none;
					}

					.bars.animate .bar,
					.bars.horizontal.animate .bar {
						animation: none;
					}

					.hover_band,
					.tooltip {
						transition: none;
					}
				}
			</style>
			<div class="wrapper">
				<div class="plot">
					<div class="hover_band"></div>
					<svg class="chart"></svg>
					<div class="tooltip">
						<div class="tooltip_title"></div>
						<div class="tooltip_rows"></div>
					</div>
					<svg class="measure" aria-hidden="true"><text></text></svg>
				</div>
				<div class="legend"></div>
			</div>
		`;

		this.#plot = root.querySelector(".plot");
		this.#svg = root.querySelector("svg.chart");
		this.#hover_band = root.querySelector(".hover_band");
		this.#tooltip = root.querySelector(".tooltip");
		this.#tooltip_title = root.querySelector(".tooltip_title");
		this.#tooltip_rows = root.querySelector(".tooltip_rows");
		this.#legend = root.querySelector(".legend");
		this.#measure_text = root.querySelector("svg.measure text");

		this.#plot.addEventListener("pointermove", this.#on_pointer_move);
		this.#plot.addEventListener("pointerdown", this.#on_pointer_move);
		this.#plot.addEventListener("pointerleave", this.#on_pointer_leave);

		this.#legend.addEventListener("pointerover", this.#on_legend_enter);
		this.#legend.addEventListener("pointerout", this.#on_legend_leave);
		this.#legend.addEventListener("focusin", this.#on_legend_enter);
		this.#legend.addEventListener("focusout", this.#on_legend_leave);
	}

	get data() {
		return this.#data;
	}

	set data(value) {
		this.#data = Array.isArray(value) ? value : [];
		this.#refresh();
	}

	get options() {
		return this.#options;
	}

	set options(value) {
		this.#options = value && typeof value === "object" ? value : {};
		this.#refresh();
	}

	connectedCallback() {
		this.#resize_observer = new ResizeObserver(this.#on_resize);
		this.#resize_observer.observe(this.#plot);

		if (this.#animation_state === "waiting") {
			this.#intersection_observer = new IntersectionObserver(this.#on_intersect, { threshold: 0.2 });
			this.#intersection_observer.observe(this);
		}

		document.fonts?.addEventListener("loadingdone", this.#on_fonts);
		document.fonts?.ready.then(this.#on_fonts);
	}

	disconnectedCallback() {
		this.#resize_observer?.disconnect();
		this.#resize_observer = null;
		this.#intersection_observer?.disconnect();
		this.#intersection_observer = null;
		document.fonts?.removeEventListener("loadingdone", this.#on_fonts);

		clearTimeout(this.#animation_timer);
		if (this.#animation_state === "playing") this.#animation_state = "done";
		this.#hide_tooltip();
	}

	/////////// Helpers

	#on_resize = (entries) => {
		const rect = entries[0].contentRect;
		this.#width = rect.width;
		this.#height = rect.height;
		this.#render();
	};

	#on_intersect = (entries) => {
		if (!entries.some((entry) => entry.isIntersecting)) return;
		this.#intersection_observer?.disconnect();
		this.#intersection_observer = null;
		if (this.#animation_state !== "waiting") return;

		if (Bar.#reduced_motion.matches) {
			this.#animation_state = "done";
		} else {
			this.#animation_state = "playing";
			const total = Bar.#animation_duration + Bar.#animation_stagger * Math.max(0, this.#items.length - 1);
			this.#animation_timer = setTimeout(() => { this.#animation_state = "done"; }, total);
		}
		this.#render();
	};

	#on_fonts = () => {
		if (this.isConnected) this.#render();
	};

	#on_pointer_move = (event) => {
		const layout = this.#layout;
		if (!layout || this.#items.length === 0) return;

		const rect = this.#plot.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const y = event.clientY - rect.top;

		// The pointer position along the category axis picks the bar.
		const position = layout.horizontal ? y : x;
		const start = layout.horizontal ? layout.top : layout.left;
		const end = layout.horizontal ? layout.bottom : layout.right;
		if (position < start || position > end) {
			this.#hide_tooltip();
			return;
		}

		const index = Bar.#clamp(Math.floor((position - start) / layout.band), 0, this.#items.length - 1);
		this.#show_tooltip(index, x, y);
	};

	#on_pointer_leave = () => {
		this.#hide_tooltip();
	};

	#on_legend_enter = (event) => {
		const item = event.target.closest(".legend_item");
		if (item) this.#set_focus(Number(item.dataset.index));
	};

	#on_legend_leave = (event) => {
		const next = event.relatedTarget instanceof Element ? event.relatedTarget.closest(".legend_item") : null;
		if (!next) this.#set_focus(-1);
	};

	#is_horizontal() {
		return this.#options?.direction === "horizontal";
	}

	#show_value_axis() {
		return this.#options?.value_axis?.visible !== false;
	}

	// With the axis visible the scale ends on the rounded ticks, so the grid lines up.
	// Hidden, it ends on the real min and max, so the longest bar fills the space.
	#domain(ticks, min, max) {
		if (this.#show_value_axis()) return [ticks[0], ticks[ticks.length - 1]];
		return [min, max > min ? max : min + 1];
	}

	// The data and the options decide together what the parts are, so a change to either one starts here.
	#refresh() {
		this.#items = Bar.#resolve_items(this.#data, this.#options);

		this.#part_count = 1;
		for (const item of this.#items) this.#part_count = Math.max(this.#part_count, item.parts.length);
		this.#lane_count = this.#options?.layout === "side_by_side" ? this.#part_count : 1;

		this.#focused_index = -1;
		this.#render_legend();
		this.#render();
	}

	// Only bars with several values that have names need one.
	#render_legend() {
		const descriptions = this.#options?.values;
		let markup = '';

		if (this.#part_count > 1 && Array.isArray(descriptions) && this.#options?.legend?.visible !== false)
			for (const [index, description] of descriptions.slice(0, this.#part_count).entries())
				markup += `<button type="button" class="legend_item" data-index="${index}"><span class="swatch" style="background: ${escape_HTML(Bar.#resolve_color(this.#options, index))}"></span>${escape_HTML(description?.name)}</button>`;

		this.#legend.innerHTML = markup;
	}

	#render() {
		this.#hide_tooltip();
		this.#layout = null;

		const width = this.#width;
		const height = this.#height;
		if (width <= 0 || height <= 0) {
			this.#svg.innerHTML = "";
			return;
		}

		const round = Bar.#round;
		const font_size = parseFloat(getComputedStyle(this.#plot).fontSize) || 12;

		if (this.#items.length === 0) {
			const empty_text = String(this.#options?.empty ?? x.Lang.use("no_data"));
			this.#svg.innerHTML = `<text x="${round(width / 2)}" y="${round(height / 2)}" text-anchor="middle" dominant-baseline="middle">${escape_HTML(empty_text)}</text>`;
			return;
		}

		let min = 0;
		let max = 0;
		for (const item of this.#items) {
			min = Math.min(min, item.min);
			max = Math.max(max, item.max);
		}

		if (this.#is_horizontal()) this.#svg.innerHTML = this.#render_horizontal(min, max, font_size);
		else this.#svg.innerHTML = this.#render_vertical(min, max, font_size);

		this.#apply_focus();
	}

	// Categories along the bottom, values up the left side.
	#render_vertical(min, max, font_size) {
		const round = Bar.#round;
		const items = this.#items;
		const width = this.#width;
		const height = this.#height;
		const tick_length = Bar.#tick_length;
		const label_gap = Bar.#label_gap;

		const show_value_axis = this.#show_value_axis();
		const top = show_value_axis ? Math.ceil(font_size / 2) + 2 : 2;
		const bottom = height - Math.ceil(font_size) - tick_length - label_gap - 4;

		// A hidden value axis keeps only the zero line.
		let ticks = [0];
		let value_texts = [];
		let left = 4;
		if (show_value_axis) {
			ticks = Bar.#nice_ticks(min, max, Math.max(2, Math.floor((bottom - top) / Bar.#tick_spacing)));
			value_texts = ticks.map((tick) => this.#format_value(tick));
			left = Math.ceil(value_texts.reduce((result, text) => Math.max(result, this.#measure(text)), 0)) + 10;
		}
		const right = width - 4;
		if (right <= left || bottom <= top) return "";

		const [domain_min, domain_max] = this.#domain(ticks, min, max);
		const scale_y = (value) => bottom - (value - domain_min) / (domain_max - domain_min) * (bottom - top);
		const band = (right - left) / items.length;
		const bar_size = Math.max(1, Math.min(Math.min(band * Bar.#bar_ratio, Bar.#bar_max_width * this.#lane_count) + Bar.#bar_extra, band - 2));

		let grid = "";
		ticks.forEach((tick, index) => {
			const y = round(scale_y(tick));
			grid += `<line class="grid${tick === 0 ? " zero" : ""}" x1="${left}" x2="${round(right)}" y1="${y}" y2="${y}"></line>`;
			if (show_value_axis) grid += `<text x="${left - 8}" y="${y}" text-anchor="end" dominant-baseline="middle">${escape_HTML(value_texts[index])}</text>`;
		});

		// When bands are too narrow for a label, only every n-th bar gets one.
		const label_step = Math.max(1, Math.ceil(font_size * 3 / band));
		const label_width = band * label_step - 6;

		let bars = "";
		let axis = "";
		items.forEach((item, index) => {
			const center = left + band * (index + 0.5);
			axis += `<line class="tick" x1="${round(center)}" x2="${round(center)}" y1="${round(bottom)}" y2="${round(bottom + tick_length)}"></line>`;

			if (index % label_step === 0) {
				const text = this.#fit_text(this.#format_category(item), label_width);
				if (text) axis += `<text x="${round(center)}" y="${round(bottom + tick_length + label_gap)}" text-anchor="middle" dominant-baseline="hanging">${escape_HTML(text)}</text>`;
			}

			bars += this.#bar_markup(index, center - bar_size / 2, bar_size, scale_y);
		});

		this.#layout = { horizontal: false, left, right, top, bottom, band, bar_size, bar_center: band / 2 };
		return `${grid}<g class="${this.#bars_class()}">${bars}</g>${axis}`;
	}

	// Values along the bottom; each row has its name on top and its bar underneath.
	#render_horizontal(min, max, font_size) {
		const round = Bar.#round;
		const items = this.#items;
		const width = this.#width;
		const height = this.#height;
		const label_gap = Bar.#label_gap;

		const show_value_axis = this.#show_value_axis();
		const top = 2;
		const bottom = show_value_axis ? height - Math.ceil(font_size) - label_gap - 4 : height - 2;
		const plot_estimate = width - 8;

		// A hidden value axis keeps only the zero line.
		let ticks = [0];
		let value_texts = [];
		let left = 4;
		let right = width - 4;
		if (show_value_axis) {
			// Fewer ticks until the widest value label fits between two gridlines.
			for (let count = Math.max(2, Math.floor(plot_estimate / Bar.#tick_spacing)); count >= 2; count--) {
				ticks = Bar.#nice_ticks(min, max, count);
				value_texts = ticks.map((tick) => this.#format_value(tick));
				const widest_value = value_texts.reduce((result, text) => Math.max(result, this.#measure(text)), 0);
				if (plot_estimate / Math.max(1, ticks.length - 1) >= widest_value + Bar.#tick_label_min_gap) break;
			}

			// First and last value labels are centered on the plot edges, so half of each hangs outside.
			left = Math.ceil(Math.max(4, this.#measure(value_texts[0]) / 2)) + 2;
			right = width - Math.ceil(this.#measure(value_texts[value_texts.length - 1]) / 2) - 2;
		}
		if (right <= left || bottom <= top) return "";

		const [domain_min, domain_max] = this.#domain(ticks, min, max);
		const scale_x = (value) => left + (value - domain_min) / (domain_max - domain_min) * (right - left);
		const band = (bottom - top) / items.length;

		// Each row stacks a name line and a bar, centered in the row.
		// Rows too short for both drop the names; the tooltip still shows them.
		const name_space = Math.ceil(font_size) + Bar.#name_gap;
		const show_names = band >= name_space + 6;
		const bar_room = show_names ? band - name_space : band;
		const bar_size = Math.max(1, Math.min(Math.min(bar_room * Bar.#bar_ratio, Bar.#bar_max_thickness * this.#lane_count) + Bar.#bar_extra, bar_room - 2));
		const block_size = (show_names ? name_space : 0) + bar_size;
		const block_offset = (band - block_size) / 2;
		const bar_offset = block_offset + (show_names ? name_space : 0);

		let grid = "";
		ticks.forEach((tick, index) => {
			const x = round(scale_x(tick));
			grid += `<line class="grid${tick === 0 ? " zero" : ""}" x1="${x}" x2="${x}" y1="${round(top)}" y2="${round(bottom)}"></line>`;
			if (show_value_axis) grid += `<text x="${x}" y="${round(bottom + label_gap)}" text-anchor="middle" dominant-baseline="hanging">${escape_HTML(value_texts[index])}</text>`;
		});

		let bars = "";
		let names = "";
		items.forEach((item, index) => {
			const row_top = top + band * index;

			if (show_names) {
				const text = this.#fit_text(this.#format_category(item), right - left);
				if (text) names += `<text class="name" x="${round(left)}" y="${round(row_top + block_offset)}" text-anchor="start" dominant-baseline="hanging">${escape_HTML(text)}</text>`;
			}

			bars += this.#bar_markup(index, row_top + bar_offset, bar_size, scale_x);
		});

		this.#layout = { horizontal: true, left, right, top, bottom, band, bar_size, bar_center: bar_offset + bar_size / 2 };
		return `${grid}<g class="${this.#bars_class()}">${bars}</g>${names}`;
	}

	// Solid at the far end (x1, y1), fading toward the zero line (x2, y2); works for negative bars too.
	#gradient_markup(index, color, x1, y1, x2, y2) {
		const round = Bar.#round;
		const safe_color = escape_HTML(color);
		return `<linearGradient id="${this.#uid}_gradient_${index}" gradientUnits="userSpaceOnUse" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}"><stop offset="0" style="stop-color: ${safe_color}"></stop><stop offset="1" style="stop-color: ${safe_color}; stop-opacity: 0.55"></stop></linearGradient>`;
	}

	/*
		One bar with all its parts in a group, so they grow, fade and light up as one.
		across and size are where the bar starts on the name axis and how thick it is. scale turns a value into its place on the value axis.
	*/
	#bar_markup(index, across, size, scale) {
		const is_horizontal = this.#is_horizontal();
		const bar_path = is_horizontal ? Bar.#bar_path_horizontal : Bar.#bar_path_vertical;
		const zero = scale(0);

		// Several values share their edges, so those go on whole pixels of the screen. On a soft edge the part behind would shine through.
		const snap = (value) => this.#part_count > 1 ? Math.round(value * devicePixelRatio) / devicePixelRatio : value;
		const bar_start = snap(across);
		const bar_size = snap(size);
		const lane_gap = Math.min(Bar.#part_gap, bar_size / this.#lane_count / 4);
		const lane_size = (bar_size - lane_gap * (this.#lane_count - 1)) / this.#lane_count;
		let markup = '';

		for (const [part_index, part] of this.#items[index].parts.entries()) {
			if (part.value === null) continue;

			const lane_start = bar_start + (lane_size + lane_gap) * (part_index % this.#lane_count);
			let path = '';
			let start = part.start;

			for (const [stop_index, stop] of part.stops.entries()) {
				const from = scale(start);
				const to = scale(stop);
				const is_last = stop_index === part.stops.length - 1;

				// Too close to the next stop for a gap: the two ends look the same anyway
				if (!is_last && Math.abs(scale(part.stops[stop_index + 1]) - to) < Bar.#part_gap * 2) continue;

				// The gap goes after a stop, so what ends there ends exactly at its value. A short piece gives it at most half its length.
				const gap = start === 0 ? 0 : Math.sign(to - from) * Math.min(Bar.#part_gap, Math.abs(to - from) / 2);

				path += bar_path(lane_start, lane_size, to, from + gap, is_last && part.is_round ? Bar.#bar_radius : 0);
				start = stop;
			}

			// A single value fades toward the zero line. Several are solid, or the ones behind would show through.
			let fill = `style="fill: ${escape_HTML(part.color)}"`;
			if (this.#part_count === 1) {
				const end = scale(part.value);

				markup += is_horizontal ? this.#gradient_markup(index, part.color, end, 0, zero, 0) : this.#gradient_markup(index, part.color, 0, end, 0, zero);
				fill = `fill="url(#${this.#uid}_gradient_${index})"`;
			}

			markup += `<path class="part" data-index="${part_index}" d="${path}" ${fill}></path>`;
		}

		const origin = is_horizontal ? `${Bar.#round(zero)}px 0` : `0 ${Bar.#round(zero)}px`;
		const delay = this.#animation_state === "playing" ? index * Bar.#animation_stagger : 0;

		return `<g class="bar" data-index="${index}" style="transform-origin: ${origin}; animation-delay: ${delay}ms">${markup}</g>`;
	}

	#bars_class() {
		let bars_class = this.#is_horizontal() ? "bars horizontal" : "bars";
		if (this.#part_count > 1) bars_class += " multiple";
		if (this.#animation_state === "waiting") bars_class += " pending";
		else if (this.#animation_state === "playing") bars_class += " animate";
		return bars_class;
	}

	#show_tooltip(index, pointer_x, pointer_y) {
		const layout = this.#layout;
		const appearing = this.#hover_index === -1;

		if (index !== this.#hover_index) {
			const item = this.#items[index];
			this.#hover_index = index;
			this.#tooltip_title.textContent = this.#tooltip_title_text(item);
			this.#tooltip_rows.innerHTML = this.#tooltip_rows_markup(item);
			this.#set_active(index);

			// Reading a size right after changing the DOM forces a layout, so measure once here
			// and reuse the numbers on every mouse move and frame.
			this.#tooltip_width = this.#tooltip.offsetWidth;
			this.#tooltip_height = this.#tooltip.offsetHeight;
		}
		this.#aim_hover(index, pointer_x, pointer_y);

		if (!appearing) {
			this.#request_frame();
			return;
		}

		// The band's size depends only on the layout, and a new layout hides the hover, so set it once per hover.
		const round = Bar.#round;
		const band_size = round(layout.band - this.#band_inset() * 2);
		const band_length = round(layout.horizontal ? layout.right - layout.left : layout.bottom - layout.top);
		this.#hover_band.style.width = `${layout.horizontal ? band_length : band_size}px`;
		this.#hover_band.style.height = `${layout.horizontal ? band_size : band_length}px`;

		// A new hover appears in place instead of gliding in from where the last one ended.
		const goal = this.#hover_goal;
		this.#hover_now = { position: goal.position, offset: goal.offset, follow: goal.follow };
		this.#apply_hover();
		this.#hover_band.classList.add("visible");
		this.#tooltip.classList.add("visible");
	}

	// Space kept between neighbouring hover bands, when the bands are wide enough to spare it.
	#band_inset() {
		return this.#layout.band > 8 ? 2 : 0;
	}

	// Sets where the band and tooltip should end up for this bar and pointer position.
	#aim_hover(index, pointer_x, pointer_y) {
		const layout = this.#layout;
		const gap = Bar.#tooltip_gap;
		const flip_back_room = layout.band + 40;
		const position = (layout.horizontal ? layout.top : layout.left) + layout.band * index;

		// Along the category axis the tooltip sits after the bar (right of it, or below it when horizontal),
		// or before it when there is no room. Once flipped it comes back only with room to spare: one band
		// plus 40px. Neighbouring bars differ by about one band, so wobbling between them can't make it swing.
		const size = layout.horizontal ? this.#tooltip_height : this.#tooltip_width;
		const limit = layout.horizontal ? this.#height : this.#width;
		const after = layout.bar_center + layout.bar_size / 2 + gap;
		const before = layout.bar_center - layout.bar_size / 2 - gap - size;
		const after_room = limit - (position + after + size);
		const before_room = position + before;
		const needed_room = this.#tooltip_flipped ? flip_back_room : 0;
		this.#tooltip_flipped = after_room < needed_room && (after_room < 0 || before_room >= 0);

		// On the other axis it follows the pointer, kept inside the plot.
		let follow = 0;
		if (layout.horizontal)
			follow = Bar.#clamp(pointer_x - this.#tooltip_width / 2, 0, Math.max(0, this.#width - this.#tooltip_width));
		else
			follow = Bar.#clamp(pointer_y - this.#tooltip_height / 2, 0, Math.max(0, this.#height - this.#tooltip_height));

		this.#hover_goal = {
			position: position,
			offset: this.#tooltip_flipped ? before : after,
			follow: follow
		};
	}

	// Puts the band and tooltip where #hover_now says.
	#apply_hover() {
		const layout = this.#layout;
		const now = this.#hover_now;
		const round = Bar.#round;
		const band_start = round(now.position + this.#band_inset());

		// The tooltip is placed from the band's current position, so the two always move as one.
		let left = 0;
		let top = 0;
		if (layout.horizontal) {
			this.#hover_band.style.transform = `translate(${round(layout.left)}px, ${band_start}px)`;
			left = now.follow;
			top = Bar.#clamp(now.position + now.offset, 0, Math.max(0, this.#height - this.#tooltip_height));
		} else {
			this.#hover_band.style.transform = `translate(${band_start}px, ${round(layout.top)}px)`;
			left = Bar.#clamp(now.position + now.offset, 0, Math.max(0, this.#width - this.#tooltip_width));
			top = now.follow;
		}

		// Snapped to whole device pixels so the tooltip text stays sharp while it moves.
		const ratio = window.devicePixelRatio || 1;
		this.#tooltip.style.transform = `translate(${Math.round(left * ratio) / ratio}px, ${Math.round(top * ratio) / ratio}px)`;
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
		const share = Bar.#reduced_motion.matches ? 1 : 1 - Math.exp(-5 * elapsed / Bar.#hover_duration);
		const now = this.#hover_now;
		const goal = this.#hover_goal;
		let moving = false;
		const ease = (from, to) => {
			const next = from + (to - from) * share;
			if (Math.abs(to - next) < 0.1) return to;
			moving = true;
			return next;
		};

		now.position = ease(now.position, goal.position);
		now.offset = ease(now.offset, goal.offset);
		now.follow = ease(now.follow, goal.follow);
		this.#apply_hover();

		this.#frame = null;
		if (moving) this.#request_frame();
		else this.#frame_time = null;
	};

	#hide_tooltip() {
		this.#hover_index = -1;
		this.#tooltip_flipped = false;
		this.#cancel_frame();
		this.#tooltip.classList.remove("visible");
		this.#hover_band.classList.remove("visible");
		this.#set_active(-1);
	}

	#set_active(index) {
		const group = this.#svg.querySelector(".bars");
		if (!group) return;
		group.classList.toggle("hovering", index >= 0);
		for (const bar of group.querySelectorAll(".bar")) bar.classList.toggle("active", Number(bar.dataset.index) === index);
	}

	#set_focus(index) {
		if (index === this.#focused_index) return;

		this.#focused_index = index;
		this.#apply_focus();
	}

	// Picks out one value in every bar, or none for -1.
	#apply_focus() {
		const index = this.#focused_index;

		this.#legend.classList.toggle("focused", index >= 0);
		for (const item of this.#legend.querySelectorAll(".legend_item")) item.classList.toggle("active", Number(item.dataset.index) === index);

		this.#svg.querySelector(".bars")?.classList.toggle("focused", index >= 0);
		for (const part of this.#svg.querySelectorAll(".part")) part.classList.toggle("active", Number(part.dataset.index) === index);
	}

	#measure(text) {
		this.#measure_text.textContent = text;
		return this.#measure_text.getComputedTextLength();
	}

	// Shortens text with an ellipsis until it fits; returns "" if nothing fits.
	#fit_text(text, max_width) {
		if (this.#measure(text) <= max_width) return text;
		let low = 0;
		let high = text.length;
		while (low < high) {
			const middle = Math.ceil((low + high) / 2);
			if (this.#measure(text.slice(0, middle).trimEnd() + "…") <= max_width) low = middle;
			else high = middle - 1;
		}
		return low > 0 ? text.slice(0, low).trimEnd() + "…" : "";
	}

	#format_category(item) {
		const formatter = this.#options?.name_axis?.formatter;
		return String(typeof formatter === "function" ? formatter(item.data) : item.name);
	}

	#format_value(value) {
		const formatter = this.#options?.value_axis?.formatter;
		return String(typeof formatter === "function" ? formatter(value) : value.toLocaleString());
	}

	#tooltip_title_text(item) {
		const formatter = this.#options?.tooltip?.name;
		return String(typeof formatter === "function" ? formatter(item.data) : item.name);
	}

	#tooltip_rows_markup(item) {
		let markup = '';

		for (const [index, part] of item.parts.entries()) {
			markup += `<span class="swatch" style="background: ${escape_HTML(part.color)}"></span><span class="tooltip_value">${escape_HTML(this.#tooltip_value_text(item, index))}</span>`;
			if (this.#part_count > 1) markup += `<span class="tooltip_name">${escape_HTML(this.#options?.values?.[index]?.name)}</span>`;
		}

		return markup;
	}

	#tooltip_value_text(item, index) {
		const value = item.parts[index].value;
		if (value === null) return '—';
		const formatter = this.#options?.tooltip?.value;
		if (typeof formatter === "function") return String(formatter(item.data, index));
		return this.#format_value(value);
	}
}

window.x["Bar"] = Bar;

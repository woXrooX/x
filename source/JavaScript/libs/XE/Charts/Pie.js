/*
	window.x.Pie.build(data, options);

	data: [
		{
			"name": string,
			"value": number/numeric string/null,
			"color": CSS color string (optional)
		}
	]

	options: {
		"inner_radius": 0-0.9/null,
		"gap": number (px between slices, default 4)/null,
		"border_radius": number (px, default 6; shrinks to fit each slice, so a large value gives fully round ends)/null,
		"name": {
			"formatter": (item) => string
		},
		"value": {
			"formatter": (value) => string
		},
		"tooltip": {
			"name": (item) => string,
			"value": (item) => string
		},
		"legend": {
			"visible": true/false
		},
		"center": {
			"visible": true/false,
			"title": string (default x.Lang.use("total"))
		},
		"empty": string (default x.Lang.use("no_data"))
	}

	Lang keys:
		no_data, total
*/



import escape_HTML from "/JavaScript/modules/parser/escape_HTML.js";

// Standard class style
export class Pie extends HTMLElement {
	/////////////////////////// Static

	/////////// Variables

	static #default_colors = ["var(--color-brand, #4c8dea)", "#e05252", "#4cbb6c", "#e0a13a", "#9b6cd9", "#3bb8b0"];
	static #percent_format = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
	static #instance_counter = 0;
	// Defaults for options.gap and options.border_radius, in px.
	static #default_gap = 4;
	static #default_border_radius = 6;
	static #hover_offset = 8; // How far the active slice moves out from the center.
	static #edge_padding = 2;
	static #tooltip_gap = 12;
	static #animation_duration = 900;
	// Hover timing in ms: the slice pop-out transitions, and the tooltip glide
	// (an exponential ease-out, about 99% of the way there by then).
	static #hover_duration = 180;
	static #hover_easing = "cubic-bezier(0.22, 1, 0.36, 1)";
	static #reduced_motion = matchMedia("(prefers-reduced-motion: reduce)");

	//// Static initialization blocks
	// Must come after all static variables: defining the element can upgrade
	// existing <x-chart-pie> tags right away, which runs the constructor,
	// and the constructor reads #instance_counter and the timing values.
	static {
		if (!customElements.get("x-chart-pie")) customElements.define("x-chart-pie", Pie);
	}

	/////////// APIs

	// The only way in. Being inside the class, it can call the new chart's private #load.
	static build(data, options = null) {
		const chart = document.createElement("x-chart-pie");
		chart.#load(data, options);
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

	// Formatters receive item.data: a copy of the caller's item with name as a string
	// and value as the number the slice was drawn from. The caller's object is never changed.
	static #resolve_items(data) {
		const items = [];
		if (!Array.isArray(data)) return items;
		for (const [index, item] of data.entries()) {
			const name = String(item?.name ?? "");
			const value = Pie.#to_number(item?.value);
			items.push({
				data: { ...item, name, value },
				name,
				value,
				color: String(item?.color ?? Pie.#default_colors[index % Pie.#default_colors.length])
			});
		}
		return items;
	}

	// Angles are measured clockwise from 12 o'clock. across moves the point sideways off the ray, toward larger angles.
	static #point(cx, cy, radius, angle, across = 0) {
		const round = Pie.#round;
		const sin = Math.sin(angle);
		const cos = Math.cos(angle);
		return `${round(cx + radius * sin + across * cos)} ${round(cy - radius * cos + across * sin)}`;
	}

	// A single slice covering the whole circle: two half-circle arcs, plus the hole drawn
	// in the opposite direction so the default fill rule leaves it empty.
	static #ring_path(cx, cy, outer, inner) {
		const round = Pie.#round;
		const top = Pie.#point(cx, cy, outer, 0);
		const bottom = Pie.#point(cx, cy, outer, Math.PI);
		let path = `M ${top} A ${round(outer)} ${round(outer)} 0 1 1 ${bottom} A ${round(outer)} ${round(outer)} 0 1 1 ${top} Z`;
		if (inner > 0) {
			const inner_top = Pie.#point(cx, cy, inner, 0);
			const inner_bottom = Pie.#point(cx, cy, inner, Math.PI);
			path += ` M ${inner_top} A ${round(inner)} ${round(inner)} 0 1 0 ${inner_bottom} A ${round(inner)} ${round(inner)} 0 1 0 ${inner_top} Z`;
		}
		return path;
	}

	/*
		Each straight edge is shifted inward by half the gap, so the gap keeps the same width
		all the way from the center to the rim (trimming a fixed angle would make it a wedge).

		Each corner is rounded by a small circle touching both the edge and the arc. The circle's
		center is r inside the arc, so outer - r from the pie's center (inner + r for the hole),
		and half_gap + r from the slice's radial line, so it sits asin((half_gap + r) / distance)
		past that line. The arc starts at that angle, and the edge stops where it passes closest to the circle's center.
	*/
	static #slice_path(cx, cy, outer, inner, start, end, gap, border_radius) {
		const round = Pie.#round;
		const point = Pie.#point;
		const sweep = end - start;
		const half_sweep = sweep / 2;

		// Thin slices give up part of their gap instead of vanishing: it may take at most half their
		// width, measured at the inner edge but no closer to the center than a quarter radius.
		const half_gap = Math.min(gap / 2, Math.max(inner, outer / 4) * Math.sin(sweep / 4));

		// The edges reach the inner arc unless they meet before it, as they always do in a pie.
		const ring = inner > 0 && half_gap < inner * Math.sin(Math.min(half_sweep, Math.PI / 2));

		// Corners shrink to fit. The outer and inner corner of one edge share the ring's
		// thickness (both at the limit, they join into a round end), and on a thin slice
		// the two corners of one arc can at most meet in its middle.
		const limit = (outer - Math.max(inner, half_gap)) / 2;
		let outer_corner = Math.min(border_radius, limit);
		let inner_corner = Math.min(border_radius, limit);
		if (half_sweep < Math.PI / 2) {
			const sin = Math.sin(half_sweep);
			outer_corner = Math.min(outer_corner, (outer * sin - half_gap) / (1 + sin));
			inner_corner = Math.min(inner_corner, (inner * sin - half_gap) / (1 - sin));
		}
		const corner = (radius, to) => ` A ${round(radius)} ${round(radius)} 0 0 1 ${to}`;

		const outer_center = outer - outer_corner;
		const outer_pad = Math.asin((half_gap + outer_corner) / outer_center);
		const outer_edge = outer_center * Math.cos(outer_pad);
		const outer_large = sweep - outer_pad * 2 > Math.PI ? 1 : 0;
		let path = `M ${point(cx, cy, outer_edge, start, half_gap)}`;
		path += corner(outer_corner, point(cx, cy, outer, start + outer_pad));
		path += ` A ${round(outer)} ${round(outer)} 0 ${outer_large} 1 ${point(cx, cy, outer, end - outer_pad)}`;
		path += corner(outer_corner, point(cx, cy, outer_edge, end, -half_gap));

		if (ring) {
			const inner_center = inner + inner_corner;
			const inner_pad = Math.asin((half_gap + inner_corner) / inner_center);
			const inner_edge = inner_center * Math.cos(inner_pad);
			const inner_large = sweep - inner_pad * 2 > Math.PI ? 1 : 0;
			path += ` L ${point(cx, cy, inner_edge, end, -half_gap)}`;
			path += corner(inner_corner, point(cx, cy, inner, end - inner_pad));
			path += ` A ${round(inner)} ${round(inner)} 0 ${inner_large} 0 ${point(cx, cy, inner, start + inner_pad)}`;
			path += corner(inner_corner, point(cx, cy, inner_edge, start, half_gap));
		} else {
			// The shifted edges meet on the bisector, a little away from the center. In a slice bigger than
			// half the pie they'd only meet past the center, leaving a spike of gap inside it, so they stop level with the center.
			const along = Math.max(0, half_gap / Math.tan(half_sweep));
			path += ` L ${point(cx, cy, along, end, -half_gap)}`;
			path += ` L ${point(cx, cy, along, start, half_gap)}`;
		}
		return path + " Z";
	}

	/////////////////////////// Object

	/////////// Variables

	#options = {};
	#items = [];
	#total = 0;
	#width = 0;
	#height = 0;
	#layout = null;
	#hover_index = -1; // Slice under the pointer; drives the tooltip.
	#active_index = -1; // Highlighted slice, from the pointer or the legend.
	// Where the tooltip is drawn now and where it is heading, both { left, top }.
	#hover_now = null;
	#hover_goal = null;
	#tooltip_width = 0;
	#tooltip_height = 0;
	#tooltip_on_left = false;
	#frame = null;
	#frame_time = null;
	#animation_state = "waiting"; // waiting | playing | done
	#animation_timer = null;
	#resize_observer = null;
	#intersection_observer = null;
	#uid;
	#plot;
	#svg;
	#tooltip;
	#tooltip_title;
	#tooltip_value;
	#tooltip_share;
	#tooltip_swatch;
	#legend;
	#measure_text;
	#center_title = null;
	#center_value = null;

	/////////// APIs

	constructor() {
		super();
		Pie.#instance_counter += 1;
		this.#uid = `x_chart_pie_${Pie.#instance_counter}`;

		const root = this.attachShadow({ mode: "open" });
		root.innerHTML = `
			<style>
				:host {
					display: block;
					width: 100%;
					height: 100%;
					min-height: 0;
					font-size: var(--x-chart-pie-font-size, 12px);
					color: var(--x-chart-pie-text-color, currentColor);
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
					min-height: var(--x-chart-pie-min-height, 300px);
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
					fill: var(--x-chart-pie-text-color, currentColor);
					font: inherit;
				}

				svg.measure {
					position: absolute;
					width: 0;
					height: 0;
					overflow: hidden;
					visibility: hidden;
				}

				.slice {
					transition: transform ${Pie.#hover_duration}ms ${Pie.#hover_easing}, opacity ${Pie.#hover_duration}ms ${Pie.#hover_easing}, filter ${Pie.#hover_duration}ms ${Pie.#hover_easing};
				}

				.slices.hovering .slice:not(.active) {
					opacity: 0.35;
				}

				.slice.active {
					transform: translate(var(--pop-x, 0px), var(--pop-y, 0px));
					filter: brightness(1.12) saturate(1.1);
				}

				/* Hidden until the chart scrolls into view, then swept in clockwise from 12 o'clock. */
				svg.chart.pending .reveal {
					stroke-dashoffset: 100;
				}

				svg.chart.animate .reveal {
					animation: x_chart_pie_reveal ${Pie.#animation_duration}ms ${Pie.#hover_easing} both;
				}

				@keyframes x_chart_pie_reveal {
					from { stroke-dashoffset: 100; }
					to { stroke-dashoffset: 0; }
				}

				.center_title {
					opacity: 0.7;
				}

				.center_value {
					font-size: 1.6em;
					font-weight: 600;
					font-variant-numeric: tabular-nums;
				}

				/*
					The tooltip is moved every frame by JavaScript (see #on_frame), so it gets no transform transition.
					will-change keeps it on its own layer, so moving it only recomposites instead of repainting.
				*/
				.tooltip {
					position: absolute;
					top: 0;
					left: 0;
					z-index: 1;
					padding: 8px 10px;
					border: 1px solid var(--x-chart-pie-tooltip-border, rgba(255, 255, 255, 0.12));
					border-radius: 6px;
					background: var(--x-chart-pie-tooltip-background, rgba(24, 25, 30, 0.95));
					color: var(--x-chart-pie-tooltip-color, #ffffff);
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

				.tooltip_row {
					display: flex;
					align-items: center;
					gap: 6px;
				}

				.tooltip_value {
					margin-left: auto;
					font-variant-numeric: tabular-nums;
				}

				.tooltip_share {
					padding-left: 8px;
					opacity: 0.7;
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

				.legend:empty,
				.legend[hidden] {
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
					outline: 2px solid var(--x-chart-pie-focus-color, currentColor);
					outline-offset: 2px;
				}

				.legend.focused .legend_item:not(.active) {
					opacity: 0.45;
				}

				@media (prefers-reduced-motion: reduce) {
					.slice,
					.tooltip {
						transition: none;
					}
				}
			</style>
			<div class="wrapper">
				<div class="plot">
					<svg class="chart"></svg>
					<div class="tooltip">
						<div class="tooltip_title"></div>
						<div class="tooltip_row">
							<span class="swatch"></span>
							<span class="tooltip_value"></span>
							<span class="tooltip_share"></span>
						</div>
					</div>
					<svg class="measure" aria-hidden="true"><text></text></svg>
				</div>
				<div class="legend"></div>
			</div>
		`;

		this.#plot = root.querySelector(".plot");
		this.#svg = root.querySelector("svg.chart");
		this.#tooltip = root.querySelector(".tooltip");
		this.#tooltip_title = root.querySelector(".tooltip_title");
		this.#tooltip_value = root.querySelector(".tooltip_value");
		this.#tooltip_share = root.querySelector(".tooltip_share");
		this.#tooltip_swatch = root.querySelector(".tooltip .swatch");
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

	connectedCallback() {
		if (!this.#resize_observer) this.#resize_observer = new ResizeObserver(this.#on_resize);
		this.#resize_observer.observe(this.#plot);

		if (this.#animation_state === "waiting") {
			this.#intersection_observer = new IntersectionObserver(this.#on_intersect, { threshold: 0.2 });
			this.#intersection_observer.observe(this);
		}

		// Text widths change when web fonts finish loading, so re-measure then.
		document.fonts?.addEventListener("loadingdone", this.#on_fonts);
		document.fonts?.ready.then(this.#on_fonts);
	}

	disconnectedCallback() {
		this.#resize_observer?.disconnect();
		this.#intersection_observer?.disconnect();
		this.#intersection_observer = null;
		document.fonts?.removeEventListener("loadingdone", this.#on_fonts);

		clearTimeout(this.#animation_timer);
		if (this.#animation_state === "playing") this.#animation_state = "done";
		this.#hide_tooltip();
	}

	/////////// Helpers

	// Called once, by build(). A public set_data() could reuse it to update a live chart in place.
	#load(data, options) {
		this.#options = options && typeof options === "object" ? options : {};
		this.#items = Pie.#resolve_items(data);
		this.#total = 0;
		for (const item of this.#items) if (item.value !== null && item.value > 0) this.#total += item.value;
		this.#render_legend();
		this.#render();
	}

	#on_resize = (entries) => {
		const rect = entries[entries.length - 1].contentRect;
		if (rect.width === this.#width && rect.height === this.#height) return;
		this.#width = rect.width;
		this.#height = rect.height;
		this.#render();
	};

	#on_intersect = (entries) => {
		if (!entries.some((entry) => entry.isIntersecting)) return;
		this.#intersection_observer?.disconnect();
		this.#intersection_observer = null;
		if (this.#animation_state !== "waiting") return;

		if (Pie.#reduced_motion.matches) this.#animation_state = "done";
		else {
			this.#animation_state = "playing";
			this.#animation_timer = setTimeout(() => this.#finish_animation(), Pie.#animation_duration + 50);
		}
		this.#render();
	};

	// Redrawing without the reveal mask means later redraws (resize, data) never replay the sweep.
	#finish_animation() {
		this.#animation_timer = null;
		this.#animation_state = "done";
		this.#render();
	}

	#on_fonts = () => {
		if (this.isConnected) this.#render();
	};

	#on_pointer_move = (event) => {
		if (!this.#layout) return;
		const rect = this.#plot.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const y = event.clientY - rect.top;
		const index = this.#index_at(x, y);
		if (index < 0) this.#hide_tooltip();
		else this.#show_tooltip(index, x, y);
	};

	#on_pointer_leave = () => {
		this.#hide_tooltip();
	};

	#on_legend_enter = (event) => {
		const item = event.target.closest(".legend_item");
		if (item) this.#set_active(Number(item.dataset.index));
	};

	#on_legend_leave = (event) => {
		const next = event.relatedTarget instanceof Element ? event.relatedTarget.closest(".legend_item") : null;
		if (!next) this.#set_active(-1);
	};

	// The pointer's angle around the center picks the slice; the hole and the outside pick nothing.
	#index_at(x, y) {
		const layout = this.#layout;
		const dx = x - layout.cx;
		const dy = y - layout.cy;
		const distance = Math.hypot(dx, dy);
		if (distance < layout.inner || distance > layout.outer + Pie.#hover_offset) return -1;

		let angle = Math.atan2(dx, -dy);
		if (angle < 0) angle += Math.PI * 2;
		for (const slice of layout.slices) if (angle >= slice.start && angle < slice.end) return slice.index;
		return -1;
	}

	#inner_ratio() {
		return Pie.#clamp(Pie.#to_number(this.#options?.inner_radius) ?? 0, 0, 0.9);
	}

	#gap() {
		return Math.max(Pie.#to_number(this.#options?.gap) ?? Pie.#default_gap, 0);
	}

	#border_radius() {
		return Math.max(Pie.#to_number(this.#options?.border_radius) ?? Pie.#default_border_radius, 0);
	}

	#render_legend() {
		this.#legend.hidden = this.#options?.legend?.visible === false;
		let markup = "";
		for (const [index, item] of this.#items.entries()) {
			markup += `<button type="button" class="legend_item" data-index="${index}"><span class="swatch" style="background: ${escape_HTML(item.color)}"></span>${escape_HTML(this.#name_text(item))}</button>`;
		}
		this.#legend.innerHTML = markup;
	}

	#render() {
		this.#hide_tooltip();
		this.#layout = null;
		this.#center_title = null;
		this.#center_value = null;

		const width = this.#width;
		const height = this.#height;
		this.#svg.setAttribute("class", this.#svg_class());
		if (width <= 0 || height <= 0) {
			this.#svg.innerHTML = "";
			return;
		}

		const round = Pie.#round;
		if (this.#total <= 0) {
			const empty_text = String(this.#options?.empty ?? x.Lang.use("no_data"));
			this.#svg.innerHTML = `<text x="${round(width / 2)}" y="${round(height / 2)}" text-anchor="middle" dominant-baseline="middle">${escape_HTML(empty_text)}</text>`;
			return;
		}

		// Room is left around the pie so the active slice can move out without clipping.
		const outer = Math.min(width, height) / 2 - Pie.#hover_offset - Pie.#edge_padding;
		if (outer < 10) {
			this.#svg.innerHTML = "";
			return;
		}
		const cx = width / 2;
		const cy = height / 2;
		const inner = outer * this.#inner_ratio();

		// Slices start at 12 o'clock and run clockwise; zero and negative values get no slice.
		const slices = [];
		let angle = 0;
		for (const [index, item] of this.#items.entries()) {
			if (item.value === null || item.value <= 0) continue;
			const sweep = item.value / this.#total * Math.PI * 2;
			slices.push({ index, start: angle, end: angle + sweep });
			angle += sweep;
		}
		const single = slices.length === 1;
		const gap = this.#gap();
		const border_radius = this.#border_radius();

		let defs = "";
		let markup = "";
		for (const slice of slices) {
			const item = this.#items[slice.index];
			const middle = (slice.start + slice.end) / 2;
			const offset = single ? 0 : Pie.#hover_offset;
			const pop_x = round(Math.sin(middle) * offset);
			const pop_y = round(-Math.cos(middle) * offset);
			const path = single ? Pie.#ring_path(cx, cy, outer, inner) : Pie.#slice_path(cx, cy, outer, inner, slice.start, slice.end, gap, border_radius);
			// Flat colour: a fade toward the center would darken every slice into the same spot and read as a shadow.
			markup += `<path class="slice" data-index="${slice.index}" d="${path}" style="fill: ${escape_HTML(item.color)}; --pop-x: ${pop_x}px; --pop-y: ${pop_y}px"></path>`;
		}

		/*
			The sweep animation: a mask circle whose thick stroke covers the whole pie.
			pathLength="100" makes the dash math independent of size, and animating
			stroke-dashoffset from 100 to 0 draws the stroke, and so reveals the slices, clockwise.
		*/
		let mask = "";
		if (this.#animation_state !== "done") {
			const reach = outer + Pie.#hover_offset + Pie.#edge_padding;
			defs += `<mask id="${this.#uid}_reveal" maskUnits="userSpaceOnUse"><circle class="reveal" cx="${round(cx)}" cy="${round(cy)}" r="${round(reach / 2)}" fill="none" stroke="#ffffff" stroke-width="${round(reach)}" pathLength="100" stroke-dasharray="100 100" transform="rotate(-90 ${round(cx)} ${round(cy)})"></circle></mask>`;
			mask = ` mask="url(#${this.#uid}_reveal)"`;
		}

		let center = "";
		const font_size = parseFloat(getComputedStyle(this.#plot).fontSize) || 12;
		const show_center = inner >= font_size * 2 && this.#options?.center?.visible !== false;
		if (show_center) {
			center += `<text class="center_title" x="${round(cx)}" y="${round(cy - font_size * 0.95)}" text-anchor="middle" dominant-baseline="middle"></text>`;
			center += `<text class="center_value" x="${round(cx)}" y="${round(cy + font_size * 0.55)}" text-anchor="middle" dominant-baseline="middle"></text>`;
		}

		this.#svg.innerHTML = `<defs>${defs}</defs><g class="slices"${mask}>${markup}</g>${center}`;
		this.#layout = { cx, cy, outer, inner, slices };
		if (show_center) {
			this.#center_title = this.#svg.querySelector(".center_title");
			this.#center_value = this.#svg.querySelector(".center_value");
		}
		this.#update_center();
	}

	#svg_class() {
		if (this.#animation_state === "waiting") return "chart pending";
		if (this.#animation_state === "playing") return "chart animate";
		return "chart";
	}

	// The hole shows the total, or the active slice's share while one is highlighted.
	#update_center() {
		if (!this.#center_title || !this.#layout) return;
		const max_width = this.#layout.inner * 1.6;
		const item = this.#active_index >= 0 ? this.#items[this.#active_index] : null;
		const title = item ? this.#name_text(item) : String(this.#options?.center?.title ?? x.Lang.use("total"));
		const value = item ? this.#share_text(item) : this.#format_value(this.#total);
		this.#center_title.textContent = this.#fit_text(title, max_width);
		this.#center_value.textContent = this.#fit_text(value, max_width, "center_value");
	}

	#show_tooltip(index, pointer_x, pointer_y) {
		const appearing = this.#hover_index === -1;

		if (index !== this.#hover_index) {
			const item = this.#items[index];
			this.#hover_index = index;
			this.#tooltip_title.textContent = this.#tooltip_name_text(item);
			this.#tooltip_value.textContent = this.#tooltip_value_text(item);
			this.#tooltip_share.textContent = this.#share_text(item);
			this.#tooltip_swatch.style.background = item.color;
			this.#set_active(index);

			// Reading a size right after changing the DOM forces a layout, so measure once here
			// and reuse the numbers on every mouse move and frame.
			this.#tooltip_width = this.#tooltip.offsetWidth;
			this.#tooltip_height = this.#tooltip.offsetHeight;
		}
		this.#aim_hover(pointer_x, pointer_y);

		if (!appearing) {
			this.#request_frame();
			return;
		}

		// A new hover appears in place instead of gliding in from where the last one ended.
		this.#hover_now = { left: this.#hover_goal.left, top: this.#hover_goal.top };
		this.#apply_hover();
		this.#tooltip.classList.add("visible");
	}

	// Sets where the tooltip should end up: beside the pointer, centred on it vertically, inside the plot.
	#aim_hover(pointer_x, pointer_y) {
		const gap = Pie.#tooltip_gap;
		const flip_back_room = 40;
		const width = this.#tooltip_width;
		const height = this.#tooltip_height;

		// Right of the pointer, or left when it doesn't fit. Once on the left it comes back only
		// with room to spare, so it doesn't jump sides while the pointer wobbles near the edge.
		const right_room = this.#width - (pointer_x + gap + width);
		const left_room = pointer_x - gap - width;
		const needed_room = this.#tooltip_on_left ? flip_back_room : 0;
		this.#tooltip_on_left = right_room < needed_room && (right_room < 0 || left_room >= 0);

		const left = this.#tooltip_on_left ? pointer_x - gap - width : pointer_x + gap;
		this.#hover_goal = {
			left: Pie.#clamp(left, 0, Math.max(0, this.#width - width)),
			top: Pie.#clamp(pointer_y - height / 2, 0, Math.max(0, this.#height - height))
		};
	}

	// Puts the tooltip where #hover_now says, snapped to whole device pixels so its text stays sharp while it moves.
	#apply_hover() {
		const ratio = window.devicePixelRatio || 1;
		const now = this.#hover_now;
		this.#tooltip.style.transform = `translate(${Math.round(now.left * ratio) / ratio}px, ${Math.round(now.top * ratio) / ratio}px)`;
	}

	#request_frame() {
		if (this.#frame === null) this.#frame = requestAnimationFrame(this.#on_frame);
	}

	#cancel_frame() {
		if (this.#frame !== null) cancelAnimationFrame(this.#frame);
		this.#frame = null;
		this.#frame_time = null;
	}

	// One step of the tooltip glide. Requests the next frame until it has arrived.
	#on_frame = (time) => {
		// Real time since the last frame keeps the speed the same at 60, 120 or 144 Hz.
		const elapsed = this.#frame_time === null ? 1000 / 60 : Math.min(time - this.#frame_time, 100);
		this.#frame_time = time;

		// Exponential ease-out: each millisecond covers the same share of the remaining distance.
		// If the goal moves mid-glide, the motion just bends toward it; nothing restarts.
		const share = Pie.#reduced_motion.matches ? 1 : 1 - Math.exp(-5 * elapsed / Pie.#hover_duration);
		const now = this.#hover_now;
		const goal = this.#hover_goal;
		let moving = false;
		const ease = (from, to) => {
			const next = from + (to - from) * share;
			if (Math.abs(to - next) < 0.1) return to;
			moving = true;
			return next;
		};

		now.left = ease(now.left, goal.left);
		now.top = ease(now.top, goal.top);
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
		this.#set_active(-1);
	}

	#set_active(index) {
		this.#active_index = index;
		const group = this.#svg.querySelector(".slices");
		if (group) {
			group.classList.toggle("hovering", index >= 0);
			for (const slice of group.querySelectorAll(".slice")) slice.classList.toggle("active", Number(slice.dataset.index) === index);
		}
		this.#legend.classList.toggle("focused", index >= 0);
		for (const item of this.#legend.querySelectorAll(".legend_item")) item.classList.toggle("active", Number(item.dataset.index) === index);
		this.#update_center();
	}

	// The class lets the measured text pick up the same font size as the element it is measured for.
	#measure(text, class_name = "") {
		this.#measure_text.setAttribute("class", class_name);
		this.#measure_text.textContent = text;
		return this.#measure_text.getComputedTextLength();
	}

	// Shortens text with an ellipsis until it fits; returns "" if nothing fits.
	#fit_text(text, max_width, class_name = "") {
		if (this.#measure(text, class_name) <= max_width) return text;
		let low = 0;
		let high = text.length;
		while (low < high) {
			const middle = Math.ceil((low + high) / 2);
			if (this.#measure(text.slice(0, middle).trimEnd() + "…", class_name) <= max_width) low = middle;
			else high = middle - 1;
		}
		return low > 0 ? text.slice(0, low).trimEnd() + "…" : "";
	}

	#name_text(item) {
		const formatter = this.#options?.name?.formatter;
		return String(typeof formatter === "function" ? formatter(item.data) : item.name);
	}

	#format_value(value) {
		const formatter = this.#options?.value?.formatter;
		return String(typeof formatter === "function" ? formatter(value) : value.toLocaleString());
	}

	#share_text(item) {
		if (item.value === null || item.value < 0 || this.#total <= 0) return "—";
		return Pie.#percent_format.format(item.value / this.#total);
	}

	#tooltip_name_text(item) {
		const formatter = this.#options?.tooltip?.name;
		return String(typeof formatter === "function" ? formatter(item.data) : this.#name_text(item));
	}

	#tooltip_value_text(item) {
		if (item.value === null) return "—";
		const formatter = this.#options?.tooltip?.value;
		if (typeof formatter === "function") return String(formatter(item.data));
		return this.#format_value(item.value);
	}
}

window.x["Pie"] = Pie;

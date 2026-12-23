/*
	<x-snow-background>: snowy night in dark mode, pale winter day in light mode.
	The pointer stirs the air, so flakes swirl in its wake. Snow collects on top of the footer,
	where gusts blow powder off it. Pushed slowly it rolls into a snowball, swept fast it sprays.

	Usage:
		import Snow_Background from "/JavaScript/libs/XE/Snow_Background.js";

		document.querySelector("container.page_index").prepend(Snow_Background.build());
		document.querySelector("container.page_index").prepend(Snow_Background.build({ "footer_element": "div#root > footer" }));

	It fills its parent element and sits behind the parent's content. For that it puts an inline
	position: relative and isolation: isolate on the parent and keeps them there, see #set_up_parent().

	Options:
		footer_element: an element (or selector) whose top edge collects the snow. Off by default.
		It's only measured, never changed. If it isn't on the page, the scene runs without the pile.
		While the pointer is near the snow, the parent's cursor is an open hand.

	Lifecycle: it starts when added to the DOM and cleans up when removed (loop, observers, listeners),
	so there's nothing to destroy. Moving it to another parent is fine.

	Color mode: read from window.x.Color_Mode when it's added, then follows the
	"x.event.Color_Mode" window event. The night palette follows Core.css's --color-brand-hue.

	How the air works:
		It's a coarse grid of wind speeds covering the scene, a small version of how games simulate smoke.
		Every frame, #move_air() does three things:
		- Carry: moving air takes its own motion along, so a wake travels instead of staying where it was made.
		- Even out: air can't pile up, so what is pushed forward flows back around the sides. That makes the swirls.
		- Fade: the wind calms down.
		The pointer only adds wind around itself. Flakes never look at the pointer, just at the wind where they are.

	How the pile works:
		It's a height map: one snow depth for every few pixels of the footer's top edge.
		- A landing flake adds a small bump to #settled. The deeper the snow, the smaller the bump.
		- #slide_snow() moves snow downhill where the slope is too steep.
		- #heights is what gets drawn. It eases toward #settled, so bumps grow instead of popping in.
		- The pointer is a circle that carves both. Part of what it removes flies off: clumps, which fall and
			add a little snow back where they land, and powder, which floats on the wind and fades.

	How a snowball works:
		- Slow sideways pushes collect loose snow at the pointer. Once there's enough, it becomes a ball.
		- Close to the pointer the ball takes over its speed. Without the pointer it rolls out by itself.
		- It's a circle lying on the height map. #find_footing() finds how low it can lie and where it touches:
			touching the snow with its left side means that the ground rises there, so it rolls to the right.
		- It takes a thin layer of the snow it rolls over along. That adds to its area, not to its radius,
			so a large ball grows slower than a small one.
		- Two balls that meet merge, or burst into clumps if they were fast. Past the footer's end a ball
			falls, and one that nobody touches for a while melts back into the pile.
*/

export default class Snow_Background extends HTMLElement {
	/////////////////////////// Static

	/////////// Variables

	static #template = document.createElement("template");

	// Flakes
	static #pixels_per_flake = 7500; // lower = heavier snowfall
	static #max_flakes = 500; // keeps very tall pages cheap
	static #flake_radius_min = 1;
	static #flake_radius_max = 2;
	static #fall_speed_min = 15; // pixels per second, small far flakes
	static #fall_speed_max = 35; // large near flakes
	static #sway_max = 8; // pixels per second, the most a flake wanders sideways in calm air
	static #flake_layer_alphas = [0.45, 0.7, 0.95]; // far to near

	// Air
	static #air_cell = 32; // pixels between the grid's points
	static #stir_reach = 80; // pixels around the pointer
	static #stir_strength = 1.3; // wind speed gained for every pixel the pointer moves
	static #air_fade = 1.2; // seconds until the wind drops to about a third
	static #air_rounds = 12; // how precisely the air evens out, more = rounder swirls
	static #air_lag = 0.3; // seconds flakes and powder take to follow the wind

	// Pile
	static #column_width = 4; // pixels between height map entries
	static #pile_depth = 38; // pixels, the deepest the snow gets
	static #start_fill = 0.35; // how full the pile is at the start (0–1)
	static #still_fill = 0.8; // how full it is with reduced motion, where it can't grow
	static #flake_deposit = 4; // height of the bump one flake adds to bare ground
	static #flake_deposit_reach = 28; // pixels to each side
	static #max_slope = 0.55; // height difference per pixel before the snow slides
	static #settle_ease = 3; // how quickly the drawn pile catches up
	static #pile_overhang = 3; // pixels past the footer's sides
	static #pile_corner = 20; // corner radius of the pile's ends
	static #pile_lip = 9; // room for the snow hanging over the footer's edge
	static #pile_headroom = 130; // room above the footer for the pile, the snowballs and the flying clumps

	// Powder
	static #max_powder = 140;
	static #powder_life_min = 0.7; // seconds
	static #powder_life_max = 1.6;
	static #powder_gravity = 14; // pixels per second squared, it nearly floats
	static #powder_lift_wind = 45; // pixels per second, wind that picks powder up from the pile
	static #gust_gap_min = 1.5; // seconds between gusts
	static #gust_gap_max = 4;
	static #gust_seconds = 1.2;
	static #gust_speed = 40; // pixels per second
	static #gust_powder = 8; // grains per second

	// Pointer
	static #pointer_rest_ms = 60; // without an event for this long, it counts as standing still
	static #pointer_gap_ms = 100; // after this long, the next event starts a new movement
	static #hand_reach = 40; // pixels above the snow where the cursor becomes a hand
	static #sweep_radius = 18; // pixels around the pointer
	static #sweep_leftover = 1; // pixels of snow that stick to the footer
	static #spray_speed = 900; // pixels per second, slower pushes roll snowballs
	static #spray_min = 0.25; // share of the full spray that slow pushes still throw (0–1)

	// Clumps
	static #max_clumps = 140;
	static #area_per_clump = 200; // swept pixels that become one falling clump
	static #area_per_puff = 260; // swept pixels that become one puff of powder
	static #puff_size = 5; // most grains in a puff

	// Snowballs
	static #max_balls = 6;
	static #ball_radius_min = 5;
	static #ball_radius_max = 28;
	static #ball_layer = 2.8; // pixels, however deep the snow is, a ball only takes this much of it along
	static #ball_gain = 1.6; // how much it grows for every pixel it takes, above 1 so thin snow is worth rolling too
	static #ball_reach = 90; // pixels from the pointer where a ball stops feeling it
	static #ball_lag = 0.1; // seconds a ball takes to follow the pointer
	static #ball_roll_seconds = 0.7; // how long a ball keeps rolling without the pointer
	static #ball_slope_pull = 500; // pixels per second squared, downhill
	static #ball_burst_speed = 350; // pixels per second, balls that meet slower than this merge
	static #ball_burst_area = 60; // pixels of a bursting ball that become one clump
	static #ball_rest_seconds = 20; // how long a ball lies still before it melts
	static #ball_melt_speed = 3; // pixels of its radius per second

	static #mode_transition_seconds = 1.6;
	static #max_pixel_ratio = 2; // caps canvas resolution on very dense screens
	static #resize_debounce_ms = 150;
	static #fallback_brand_hue = 225; // used if --color-brand-hue is missing

	// Far to near. rise and amplitude are fractions of the scene's height, up from its bottom.
	static #hills = [
		{ rise: 0.2, amplitude: 0.045, wave_length: 620, phase: 0.6, color: "hill_far" },
		{ rise: 0.11, amplitude: 0.035, wave_length: 430, phase: 2.4, color: "hill_near" }
	];
	static #hill_scene_height = 900; // hills stop growing past this on taller pages
	static #pixels_per_pine = 34; // average gap between trees

	// Night takes its hue from Core.css, so it's stored as [saturation %, lightness %, alpha]
	static #night_theme_hsl = {
		sky_top: [20, 7.5, 1],
		sky_bottom: [22, 17, 1],
		hill_far: [20, 21, 1],
		hill_near: [20, 26, 1],
		pine: [24, 8, 1],
		flake: [35, 92, 1],
		snow: [30, 91, 1],
		snow_shade: [24, 74, 1]
	};

	// Day is independent of the brand. The sky stays blue enough for white flakes to show.
	static #day_theme = {
		sky_top: [150, 183, 219, 1],
		sky_bottom: [214, 227, 241, 1],
		hill_far: [180, 201, 224, 1],
		hill_near: [194, 212, 232, 1],
		pine: [116, 144, 174, 1],
		flake: [255, 255, 255, 1],
		snow: [255, 255, 255, 1],
		snow_shade: [216, 228, 243, 1]
	};


	//// Static initialization blocks

	static {
		// !important: page CSS aimed at the parent's children would otherwise win over :host
		Snow_Background.#template.innerHTML = `
			<style>
				:host { display: contents !important; }

				canvas {
					position: absolute;
					display: block;
					pointer-events: none;

					&.scene, &.flakes {
						inset: 0;
						z-index: -1;
						width: 100%;
						height: 100%;
					}

					&.pile { z-index: 1; }
				}
			</style>

			<canvas class="scene"></canvas>
			<canvas class="flakes"></canvas>
			<canvas class="pile"></canvas>
		`;
	}


	/////////// APIs

	static build(options = null) {
		const element = document.createElement("x-snow-background");
		if (options) element.options = options;
		return element;
	}


	/////////// Helpers

	static #resolve_element(element_or_selector) {
		return typeof element_or_selector === "string" ? document.querySelector(element_or_selector) : element_or_selector;
	}

	static #random_between(min_value, max_value) {
		return min_value + Math.random() * (max_value - min_value);
	}

	static #clamp(value, min_value, max_value) {
		return Math.max(min_value, Math.min(max_value, value));
	}

	// Starts and ends softly
	static #ease_in_out(value) {
		return value * value * (3 - 2 * value);
	}

	static #mix_color(from_color, to_color, amount) {
		const mixed = [];
		for (const [index, from_channel] of from_color.entries())
			mixed.push(from_channel + (to_color[index] - from_channel) * amount);
		return mixed;
	}

	static #to_css(color) {
		return `rgba(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(color[2])}, ${color[3]})`;
	}

	// hue in degrees, saturation and lightness in percent
	static #hsl_to_rgb(hue, saturation, lightness, alpha) {
		const lightness_unit = lightness / 100;
		const chroma_half = saturation / 100 * Math.min(lightness_unit, 1 - lightness_unit);
		const color = [];
		for (const offset of [0, 8, 4]) {
			const position = (offset + hue / 30) % 12;
			color.push(255 * (lightness_unit - chroma_half * Math.max(-1, Math.min(position - 3, 9 - position, 1))));
		}
		color.push(alpha);
		return color;
	}

	static #build_night_theme() {
		const css_hue = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--color-brand-hue"));
		const hue = Number.isNaN(css_hue) ? Snow_Background.#fallback_brand_hue : css_hue;
		const theme = {};
		for (const [name, entry] of Object.entries(Snow_Background.#night_theme_hsl))
			theme[name] = Snow_Background.#hsl_to_rgb(hue, entry[0], entry[1], entry[2]);
		return theme;
	}

	// 1 = day, 0 = night. Night when the app's color mode isn't available.
	static #read_day_target() {
		const color_mode = window.x?.Color_Mode;
		if (!color_mode) return 0;
		return color_mode.current_color_mode === color_mode.color_modes.LIGHT ? 1 : 0;
	}

	// Matches the canvas's pixels to its CSS size, with 1 drawing unit = 1 CSS pixel
	static #size_canvas(context, width, height, pixel_ratio) {
		context.canvas.width = Math.round(width * pixel_ratio);
		context.canvas.height = Math.round(height * pixel_ratio);
		context.setTransform(pixel_ratio, 0, 0, pixel_ratio, 0, 0);
	}

	// Pixels per second squared. The air slows small pieces down more than large ones.
	static #fall_gravity(radius) {
		return Math.min(1600, 200 + radius * 90);
	}

	// Of the snow in the way, only a thin layer sticks to a ball. distance is how far the snow was pushed.
	static #sticking_area(taken_area, distance) {
		return Math.min(taken_area, Math.abs(distance) * Snow_Background.#ball_layer) * Snow_Background.#ball_gain;
	}

	// What every flake, clump and grain looks like: two lobes of different size
	static #create_chip(radius) {
		return {
			radius: radius,
			angle: Math.random() * Math.PI * 2,
			spin: Snow_Background.#random_between(-1.5, 1.5),
			lobe_angle: Snow_Background.#random_between(0.4, 1.4),
			lobe_radius: radius * Snow_Background.#random_between(0.5, 0.75)
		};
	}

	static #add_chip(context, chip, x, y) {
		const lobe_angle = chip.angle + chip.lobe_angle;
		const lobe_x = x + Math.cos(lobe_angle) * chip.radius * 0.6;
		const lobe_y = y + Math.sin(lobe_angle) * chip.radius * 0.6;
		// Without moveTo, a line would connect each shape to the previous one
		context.moveTo(x + Math.cos(chip.angle) * chip.radius, y + Math.sin(chip.angle) * chip.radius);
		context.ellipse(x, y, chip.radius, chip.radius * 0.65, chip.angle, 0, Math.PI * 2);
		context.moveTo(lobe_x + chip.lobe_radius, lobe_y);
		context.arc(lobe_x, lobe_y, chip.lobe_radius, 0, Math.PI * 2);
	}


	/////////////////////////// Object

	/////////// Variables

	#options = {};
	#parent_element = null;
	#footer_element = null;
	#scene_context = null;
	#flakes_context = null;
	#pile_context = null;
	#reduce_motion = false;

	// day_amount: 0 = full night, 1 = full day. It glides toward day_target.
	#day_target = 0;
	#day_amount = 0;
	#night_theme = null;
	#palette = null;
	#palette_day_amount = null;

	#view_width = 0;
	#view_height = 0;
	#pixel_ratio = 0;
	#parent_left = 0;
	#parent_top = 0;

	#flakes = [];
	#pines = [];
	#clumps = [];
	#powder = [];
	#balls = [];
	// Snow the pointer has pushed together but that isn't enough for a ball yet, as an area in pixels
	#loose_snow = 0;

	// Wind speed at every grid point, row after row. The scratch arrays are only used inside #move_air().
	#air_columns = 0;
	#air_rows = 0;
	#air_x = null;
	#air_y = null;
	#air_scratch_x = null;
	#air_scratch_y = null;
	#air_pressure = null;
	#air_moving = false;

	/*
		The footer's top edge. x and y are relative to the parent. Things on the ledge have their own coordinates:
		x from its left end, y upward from the footer. page_left and page_right are the page's sides in those.
		{ x, y, width, depth, round_left, round_right, page_left, page_right }
	*/
	#ledge = null;
	#settled = [];
	#heights = [];
	#depth_limits = [];
	#edge_scales = [];
	#pile_phases = [];

	// Seconds until the next gust. Below zero while one is blowing.
	#gust_countdown = 1;
	#gust_x = null;

	// { x, y, time, speed_x }, relative to the parent. null while there's none, e.g. outside the window.
	#pointer = null;
	// { client_x, client_y, time } of the latest event, until the loop gets to it
	#next_pointer = null;
	#hand_shown = false;
	#parent_cursor = '';

	#time = 0;
	#last_time = 0;
	#frame_id = null;
	#resize_timer = null;
	#resize_observer = null;
	#intersection_observer = null;
	#parent_observer = null;
	#abort_controller = null;


	/////////// APIs

	constructor() {
		super();

		const shadow = this.attachShadow({mode: "closed"});
		shadow.append(Snow_Background.#template.content.cloneNode(true));
		this.#scene_context = shadow.querySelector("canvas.scene").getContext("2d");
		this.#flakes_context = shadow.querySelector("canvas.flakes").getContext("2d");
		this.#pile_context = shadow.querySelector("canvas.pile").getContext("2d");

		this.#reduce_motion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		for (let i = 0; i < 4; i++) this.#pile_phases.push(Math.random() * Math.PI * 2);

		// The parent may change size without the window resizing, so observe the parent itself
		this.#resize_observer = new ResizeObserver(this.#handle_resize);
		// A class or inline style change on the parent can change its position, so re-check then
		this.#parent_observer = new MutationObserver(() => this.#set_up_parent());
		// Reduced motion has no loop to pause
		if (!this.#reduce_motion) this.#intersection_observer = new IntersectionObserver(this.#handle_intersection);
	}

	get options() {
		return this.#options;
	}

	set options(value) {
		this.#options = value && typeof value === "object" ? value : {};
		if (this.#parent_element) this.#set_up_footer();
	}

	// Also runs when the element is moved, so everything here is undone in disconnectedCallback
	connectedCallback() {
		this.#parent_element = this.parentElement;
		if (!this.#parent_element) return;

		this.setAttribute("aria-hidden", "true");
		this.#abort_controller = new AbortController();

		// Read on every connect: Core.css and the app's color mode are ready by now
		this.#night_theme = Snow_Background.#build_night_theme();
		this.#day_target = Snow_Background.#read_day_target();
		this.#day_amount = this.#day_target;
		this.#palette_day_amount = null;

		this.#set_up_parent();
		this.#resize_scene();
		this.#set_up_footer();
		this.#start_listening();

		if (!this.#reduce_motion) this.#start_loop();
	}

	disconnectedCallback() {
		if (!this.#parent_element) return;

		this.#stop_loop();
		clearTimeout(this.#resize_timer);
		this.#abort_controller.abort();
		this.#resize_observer.disconnect();
		this.#parent_observer.disconnect();
		this.#intersection_observer?.disconnect();

		// Without a pointer this gives the parent its own cursor back
		this.#handle_pointer_leave();
		this.#update_cursor();

		// The parent's positioning stays on purpose, see #set_up_parent()
		this.#parent_element = null;
		this.#footer_element = null;
		this.#ledge = null;
		this.#clumps = [];
		this.#powder = [];
		this.#balls = [];
	}


	/////////// Helpers

	//// Setup

	/*
		The parent needs to be a positioning context so the canvases can fill it, and an isolated
		stacking context so z-index -1 puts them behind every child but still inside the parent.
		Never undone: during an SPA rebuild another background may still be using the parent.
		It only writes when a value differs, so its own writes don't re-trigger the observer forever.
	*/
	#set_up_parent() {
		if (!this.#parent_element) return;
		const parent_style = this.#parent_element.style;
		const position = getComputedStyle(this.#parent_element).position;
		if ((position === "static" || position === "relative") && parent_style.position !== "relative")
			parent_style.position = "relative";
		if (parent_style.isolation !== "isolate") parent_style.isolation = "isolate";
	}

	#set_up_footer() {
		if (this.#footer_element) this.#resize_observer.unobserve(this.#footer_element);
		this.#footer_element = Snow_Background.#resolve_element(this.#options["footer_element"]) ?? null;
		if (this.#footer_element) this.#resize_observer.observe(this.#footer_element);

		if (this.#reduce_motion) this.#draw_still();
	}

	#start_listening() {
		const signal = this.#abort_controller.signal;

		this.#resize_observer.observe(this.#parent_element);
		this.#parent_observer.observe(this.#parent_element, { attributes: true, attributeFilter: ["class", "style"] });
		// Observe a canvas: an element with display: contents has no box to intersect
		this.#intersection_observer?.observe(this.#flakes_context.canvas);

		window.addEventListener("x.event.Color_Mode", this.#handle_color_mode, {signal});
		// Also fires when devicePixelRatio changes, e.g. on zoom
		window.addEventListener("resize", this.#handle_resize, {signal});
		// Reduced motion has nothing to play with
		if (this.#reduce_motion) return;
		window.addEventListener("pointermove", this.#handle_pointer_move, {signal});
		document.documentElement.addEventListener("pointerleave", this.#handle_pointer_leave, {signal});
		// A finger's pointer events stop as soon as the browser takes it for scrolling. Its touch events go on.
		window.addEventListener("touchmove", this.#handle_pointer_move, {signal, passive: true});
		window.addEventListener("touchend", this.#handle_pointer_leave, {signal});
		window.addEventListener("touchcancel", this.#handle_pointer_leave, {signal});
	}

	//// Sizing

	// Canvases are sized to the parent, not the window
	#resize_scene() {
		const pixel_ratio = Math.min(window.devicePixelRatio || 1, Snow_Background.#max_pixel_ratio);
		const view_width = this.#parent_element.clientWidth;
		const view_height = this.#parent_element.clientHeight;
		if (view_width === this.#view_width && view_height === this.#view_height && pixel_ratio === this.#pixel_ratio) return;

		// Spread the current flakes over the new size, otherwise a grown scene starts out half empty
		for (const flake of this.#flakes) {
			flake.x *= view_width / (this.#view_width || 1);
			flake.y *= view_height / (this.#view_height || 1);
		}

		this.#view_width = view_width;
		this.#view_height = view_height;
		this.#pixel_ratio = pixel_ratio;
		Snow_Background.#size_canvas(this.#scene_context, view_width, view_height, pixel_ratio);
		Snow_Background.#size_canvas(this.#flakes_context, view_width, view_height, pixel_ratio);
		// Makes the next #update_ledge() size the pile's canvas again
		this.#ledge = null;
		// Setting a canvas's size clears it
		this.#palette_day_amount = null;

		const flake_count = Math.min(Snow_Background.#max_flakes, Math.round(view_width * view_height / Snow_Background.#pixels_per_flake));
		this.#flakes.length = Math.min(this.#flakes.length, flake_count);
		while (this.#flakes.length < flake_count) this.#flakes.push(this.#create_flake());

		this.#build_air();
		this.#plant_pines();
	}

	/*
		Runs every frame, because the footer moves whenever anything between it and the parent changes height.
		Reading positions is cheap here: nothing in the loop changes the layout unless the footer moved.
	*/
	#update_ledge() {
		const parent_rect = this.#parent_element.getBoundingClientRect();
		this.#parent_left = parent_rect.left;
		this.#parent_top = parent_rect.top;

		const footer_rect = this.#footer_element?.getBoundingClientRect();
		// No footer, or it's hidden
		if (!footer_rect || footer_rect.width === 0) {
			this.#ledge = null;
			this.#pile_context.canvas.style.display = "none";
			return;
		}

		// Where the footer touches the page's edge the snow runs off it. Elsewhere it ends in a rounded corner.
		// Staying inside the page also means the pile never causes a horizontal scrollbar.
		const page_width = document.documentElement.clientWidth;
		const overhang = Snow_Background.#pile_overhang;
		const round_left = footer_rect.left >= overhang;
		const round_right = footer_rect.right <= page_width - overhang;
		const left = round_left ? footer_rect.left - overhang : Math.max(0, footer_rect.left);
		const right = round_right ? footer_rect.right + overhang : Math.min(page_width, footer_rect.right);
		const ledge = {
			x: left - parent_rect.left,
			y: footer_rect.top - parent_rect.top,
			width: Math.max(0, right - left),
			depth: Math.max(Snow_Background.#pile_lip, Math.floor(footer_rect.height)),
			round_left: round_left,
			round_right: round_right,
			page_left: -left,
			page_right: page_width - left
		};

		const previous = this.#ledge;
		this.#ledge = ledge;
		const same_ends = previous?.width === ledge.width && previous.round_left === round_left && previous.round_right === round_right;
		const same_canvas = same_ends && previous.depth === ledge.depth && previous.page_left === ledge.page_left && previous.page_right === ledge.page_right;
		if (same_canvas && previous.x === ledge.x && previous.y === ledge.y) return;

		// As wide as the page and down to the footer's bottom, so a ball can fall past the footer's end
		const headroom = Snow_Background.#pile_headroom;
		const pile_style = this.#pile_context.canvas.style;
		pile_style.display = '';
		pile_style.left = `${ledge.x + ledge.page_left}px`;
		pile_style.top = `${ledge.y - headroom}px`;
		if (same_canvas) return;

		pile_style.width = `${page_width}px`;
		pile_style.height = `${headroom + ledge.depth}px`;
		Snow_Background.#size_canvas(this.#pile_context, page_width, headroom + ledge.depth, this.#pixel_ratio);
		// Puts 0, 0 at the left end of the footer's top edge
		this.#pile_context.translate(-ledge.page_left, headroom);
		if (!same_ends) this.#build_height_map();
	}

	// Keeps the snow that's already there, stretched to the new width
	#build_height_map() {
		// At least two, because #surface_height() blends neighbours
		const column_count = Math.max(2, Math.ceil(this.#ledge.width / Snow_Background.#column_width) + 1);
		const start_fill = this.#reduce_motion ? Snow_Background.#still_fill : Snow_Background.#start_fill;
		const phases = this.#pile_phases;
		const previous = this.#settled;
		const corner = Snow_Background.#pile_corner;

		this.#settled = [];
		this.#depth_limits = [];
		this.#edge_scales = [];

		for (let i = 0; i < column_count; i++) {
			const x = Math.min(i * Snow_Background.#column_width, this.#ledge.width);

			// Slow waves, so a full pile still rolls like a drift
			const wave = 0.74 + 0.17 * Math.sin(x / 150 + phases[0]) + 0.09 * Math.sin(x / 53 + phases[1]);
			const depth_limit = Snow_Background.#pile_depth * wave;
			this.#depth_limits.push(depth_limit);

			if (previous.length > 0) this.#settled.push(previous[Math.round(i / (column_count - 1 || 1) * (previous.length - 1))]);
			else this.#settled.push(depth_limit * start_fill);

			// Quarter circle at each rounded end
			let edge_distance = corner;
			if (this.#ledge.round_left) edge_distance = Math.min(edge_distance, x);
			if (this.#ledge.round_right) edge_distance = Math.min(edge_distance, this.#ledge.width - x);
			this.#edge_scales.push(Math.sqrt(1 - (1 - edge_distance / corner) ** 2));
		}

		this.#heights = this.#settled.slice();
	}

	//// Loop

	#start_loop() {
		if (this.#frame_id !== null || !this.#parent_element) return;
		// The first frame after a pause shouldn't see the paused time as a jump
		this.#last_time = 0;
		this.#frame_id = requestAnimationFrame(this.#render_frame);
	}

	#stop_loop() {
		if (this.#frame_id === null) return;
		cancelAnimationFrame(this.#frame_id);
		this.#frame_id = null;
	}

	#render_frame = (time_ms) => {
		const time_s = time_ms / 1000;
		const delta_s = this.#last_time ? Math.min(time_s - this.#last_time, 0.05) : 0;
		this.#last_time = time_s;
		this.#time += delta_s;

		// Move day_amount toward the target at a constant rate
		const day_step = delta_s / Snow_Background.#mode_transition_seconds;
		this.#day_amount += Snow_Background.#clamp(this.#day_target - this.#day_amount, -day_step, day_step);

		this.#update_ledge();
		this.#follow_pointer(time_ms);
		this.#move_air(delta_s);
		this.#move_flakes(delta_s);
		if (this.#ledge) {
			this.#blow_powder(delta_s);
			this.#move_powder(delta_s);
			this.#move_clumps(delta_s);
			this.#move_balls(delta_s);
			this.#slide_snow();
			this.#settle_snow(delta_s);
		}

		this.#update_cursor();
		this.#draw();
		this.#frame_id = requestAnimationFrame(this.#render_frame);
	};

	// Reduced motion: one finished picture instead of a loop
	#draw_still() {
		this.#update_ledge();
		this.#draw();
	}

	//// Event handlers

	#handle_resize = () => {
		clearTimeout(this.#resize_timer);
		this.#resize_timer = setTimeout(() => {
			this.#set_up_parent();
			this.#resize_scene();
			if (this.#reduce_motion) this.#draw_still();
		}, Snow_Background.#resize_debounce_ms);
	};

	// Pauses the loop while the scene is scrolled out of view
	#handle_intersection = (entries) => {
		if (entries[entries.length - 1].isIntersecting) this.#start_loop();
		else this.#stop_loop();
	};

	// The app switched color mode: set the target, the loop animates toward it
	#handle_color_mode = () => {
		this.#day_target = Snow_Background.#read_day_target();
		if (!this.#reduce_motion) return;
		this.#day_amount = this.#day_target;
		this.#draw_still();
	};

	// Only takes note, #follow_pointer() does the work once per frame. With several fingers, the first one counts.
	#handle_pointer_move = (event) => {
		// Fingers are followed by their touch events, see #start_listening()
		if (event.pointerType === "touch") return;
		const { clientX, clientY } = event.touches?.[0] ?? event;
		this.#next_pointer = { client_x: clientX, client_y: clientY, time: event.timeStamp };
	};

	// The mouse left the window, or the finger left the screen
	#handle_pointer_leave = () => {
		this.#next_pointer = null;
		this.#pointer = null;
	};

	//// Pointer

	// Walks along the whole line since the last frame, because a fast pointer skips pixels
	#follow_pointer(time_ms) {
		const next_pointer = this.#next_pointer;
		this.#next_pointer = null;
		if (!next_pointer) {
			// While it moves, some frames can still come without an event
			if (this.#pointer && time_ms - this.#pointer.time > Snow_Background.#pointer_rest_ms) this.#pointer.speed_x = 0;
			return;
		}

		const from = this.#pointer;
		const pointer = {
			x: next_pointer.client_x - this.#parent_left,
			y: next_pointer.client_y - this.#parent_top,
			time: next_pointer.time,
			speed_x: 0
		};
		this.#pointer = pointer;
		if (!from || pointer.time - from.time > Snow_Background.#pointer_gap_ms) {
			this.#loose_snow = 0;
			return;
		}

		const distance_x = pointer.x - from.x;
		const distance_y = pointer.y - from.y;
		const distance = Math.hypot(distance_x, distance_y);
		// Some browsers round the times, so two events can seem to happen at once
		const elapsed_s = Math.max(4, pointer.time - from.time) / 1000;
		const speed = distance / elapsed_s;
		pointer.speed_x = distance_x / elapsed_s;

		// Sideways and not too fast, the snow rolls together. Otherwise it just sprays.
		const is_push = speed < Snow_Background.#spray_speed && Math.abs(distance_x) >= Math.abs(distance_y);
		const spray = is_push ? Math.max(Snow_Background.#spray_min, speed / Snow_Background.#spray_speed) : 1;
		const step_count = Math.ceil(distance / (Snow_Background.#sweep_radius / 2)) || 1;
		let swept_area = 0;
		for (let i = 1; i <= step_count; i++) {
			const x = from.x + distance_x * i / step_count;
			const y = from.y + distance_y * i / step_count;
			this.#stir_air(x, y, distance_x / step_count, distance_y / step_count);
			if (this.#ledge) swept_area += this.#sweep_snow(x - this.#ledge.x, this.#ledge.y - y, Snow_Background.#sweep_radius, pointer.speed_x, spray);
		}
		if (is_push && swept_area > 0) this.#gather_snow(Snow_Background.#sticking_area(swept_area, distance_x));
	}

	// An open hand hints that the snow can be played with
	#update_cursor() {
		const show_hand = this.#pointer_near_snow();
		if (show_hand === this.#hand_shown) return;
		this.#hand_shown = show_hand;

		const parent_style = this.#parent_element.style;
		if (show_hand) this.#parent_cursor = parent_style.cursor;
		parent_style.cursor = show_hand ? "grab" : this.#parent_cursor;
	}

	#pointer_near_snow() {
		if (!this.#pointer || !this.#ledge) return false;
		const ledge_x = this.#pointer.x - this.#ledge.x;
		const height = this.#ledge.y - this.#pointer.y;
		// On the footer itself the cursor stays as it is
		if (height < 0) return false;
		if (this.#find_held_ball()) return true;
		return ledge_x >= 0 && ledge_x <= this.#ledge.width && height < this.#surface_height(ledge_x) + Snow_Background.#hand_reach;
	}

	//// Air

	#build_air() {
		this.#air_columns = Math.ceil(this.#view_width / Snow_Background.#air_cell) + 1;
		this.#air_rows = Math.ceil(this.#view_height / Snow_Background.#air_cell) + 1;
		const point_count = this.#air_columns * this.#air_rows;
		this.#air_x = new Float32Array(point_count);
		this.#air_y = new Float32Array(point_count);
		this.#air_scratch_x = new Float32Array(point_count);
		this.#air_scratch_y = new Float32Array(point_count);
		this.#air_pressure = new Float32Array(point_count);
		this.#air_moving = false;
	}

	// The pointer drags the air around it along, less the farther away it is
	#stir_air(x, y, moved_x, moved_y) {
		if (moved_x === 0 && moved_y === 0) return;
		const cell = Snow_Background.#air_cell;
		const reach = Snow_Background.#stir_reach;
		// Twice the reach away there's only 2% left
		const first_column = Math.max(0, Math.ceil((x - reach * 2) / cell));
		const last_column = Math.min(this.#air_columns - 1, Math.floor((x + reach * 2) / cell));
		const first_row = Math.max(0, Math.ceil((y - reach * 2) / cell));
		const last_row = Math.min(this.#air_rows - 1, Math.floor((y + reach * 2) / cell));

		for (let row = first_row; row <= last_row; row++)
			for (let column = first_column; column <= last_column; column++) {
				const distance_squared = (column * cell - x) ** 2 + (row * cell - y) ** 2;
				const share = Snow_Background.#stir_strength * Math.exp(-distance_squared / reach ** 2);
				const point = row * this.#air_columns + column;
				this.#air_x[point] += moved_x * share;
				this.#air_y[point] += moved_y * share;
			}
		this.#air_moving = true;
	}

	// Costs nothing while the pointer rests: once the wind has died down there's nothing to compute
	#move_air(delta_s) {
		if (!this.#air_moving) return;
		this.#carry_air(delta_s);
		this.#even_out_air();

		let strongest = 0;
		for (let point = 0; point < this.#air_x.length; point++)
			strongest = Math.max(strongest, Math.abs(this.#air_x[point]), Math.abs(this.#air_y[point]));
		this.#air_moving = strongest > 0.5;
	}

	// Each point takes over the wind from where its air was a moment ago
	#carry_air(delta_s) {
		const cell = Snow_Background.#air_cell;
		const kept = Math.exp(-delta_s / Snow_Background.#air_fade);
		const next_x = this.#air_scratch_x;
		const next_y = this.#air_scratch_y;

		for (let row = 0; row < this.#air_rows; row++)
			for (let column = 0; column < this.#air_columns; column++) {
				const point = row * this.#air_columns + column;
				const from_x = column * cell - this.#air_x[point] * delta_s;
				const from_y = row * cell - this.#air_y[point] * delta_s;
				next_x[point] = this.#sample_air(this.#air_x, from_x, from_y) * kept;
				next_y[point] = this.#sample_air(this.#air_y, from_x, from_y) * kept;
			}

		this.#air_scratch_x = this.#air_x;
		this.#air_scratch_y = this.#air_y;
		this.#air_x = next_x;
		this.#air_y = next_y;
	}

	/*
		Finds the pressure that builds up where more air flows in than out, then lets it push the air away.
		A point's pressure depends on its neighbours', so it's solved in rounds that each get closer.
		The outermost points keep a pressure of 0, which lets the wind leave the scene.
	*/
	#even_out_air() {
		const columns = this.#air_columns;
		const last_row = this.#air_rows - 1;
		const air_x = this.#air_x;
		const air_y = this.#air_y;
		const pressure = this.#air_pressure.fill(0);

		for (let round = 0; round < Snow_Background.#air_rounds; round++)
			for (let row = 1; row < last_row; row++)
				for (let point = row * columns + 1; point < (row + 1) * columns - 1; point++) {
					const outflow = (air_x[point + 1] - air_x[point - 1] + air_y[point + columns] - air_y[point - columns]) / 2;
					pressure[point] = (pressure[point - 1] + pressure[point + 1] + pressure[point - columns] + pressure[point + columns] - outflow) / 4;
				}

		for (let row = 1; row < last_row; row++)
			for (let point = row * columns + 1; point < (row + 1) * columns - 1; point++) {
				air_x[point] -= (pressure[point + 1] - pressure[point - 1]) / 2;
				air_y[point] -= (pressure[point + columns] - pressure[point - columns]) / 2;
			}
	}

	// Blends the four grid points around a position
	#sample_air(values, x, y) {
		const columns = this.#air_columns;
		// Just short of the last point, so there's always a next one to blend with
		const grid_x = Snow_Background.#clamp(x / Snow_Background.#air_cell, 0, columns - 1.001);
		const grid_y = Snow_Background.#clamp(y / Snow_Background.#air_cell, 0, this.#air_rows - 1.001);
		const column = Math.floor(grid_x);
		const row = Math.floor(grid_y);
		const right_share = grid_x - column;
		const lower_share = grid_y - row;
		const point = row * columns + column;
		const upper = values[point] * (1 - right_share) + values[point + 1] * right_share;
		const lower = values[point + columns] * (1 - right_share) + values[point + columns + 1] * right_share;
		return upper * (1 - lower_share) + lower * lower_share;
	}

	// Light things don't match the wind at once, their push_x and push_y ease toward it
	#feel_air(particle, x, y, delta_s) {
		const ease = Math.min(1, delta_s / Snow_Background.#air_lag);
		const wind_x = this.#air_moving ? this.#sample_air(this.#air_x, x, y) : 0;
		const wind_y = this.#air_moving ? this.#sample_air(this.#air_y, x, y) : 0;
		particle.push_x += (wind_x - particle.push_x) * ease;
		particle.push_y += (wind_y - particle.push_y) * ease;
	}

	//// Flakes

	#create_flake() {
		const random_between = Snow_Background.#random_between;
		// 0 = far: small, slow and faint. 1 = near.
		const depth = Math.random();
		const layer_count = Snow_Background.#flake_layer_alphas.length;
		return {
			...Snow_Background.#create_chip(Snow_Background.#flake_radius_min + depth * (Snow_Background.#flake_radius_max - Snow_Background.#flake_radius_min)),
			x: Math.random() * this.#view_width,
			y: Math.random() * this.#view_height,
			speed: Snow_Background.#fall_speed_min + depth * (Snow_Background.#fall_speed_max - Snow_Background.#fall_speed_min),
			layer: Math.min(layer_count - 1, Math.floor(depth * layer_count)),
			// Slow, so at any moment a flake seems to fall along its own slightly tilted line
			sway: random_between(0, Snow_Background.#sway_max),
			sway_rate: random_between(0.3, 0.9),
			sway_phase: random_between(0, Math.PI * 2),
			push_x: 0,
			push_y: 0
		};
	}

	#move_flakes(delta_s) {
		for (const flake of this.#flakes) {
			this.#feel_air(flake, flake.x, flake.y, delta_s);
			flake.x += (flake.sway * Math.sin(this.#time * flake.sway_rate + flake.sway_phase) + flake.push_x) * delta_s;
			flake.y += (flake.speed + flake.push_y) * delta_s;
			// Tumbles faster in the wind
			flake.angle += (flake.spin + flake.push_x / 20) * delta_s;

			// Leaving on one side brings it back on the other
			if (flake.x < -5) flake.x = this.#view_width + 5;
			else if (flake.x > this.#view_width + 5) flake.x = -5;

			const landed = this.#flake_landed(flake);
			if (landed) this.#deposit_snow(flake.x - this.#ledge.x, Snow_Background.#flake_deposit, Snow_Background.#flake_deposit_reach);
			if (landed || flake.y > this.#view_height + 5) {
				flake.x = Math.random() * this.#view_width;
				flake.y = -5;
				flake.push_x = 0;
				flake.push_y = 0;
			}
		}
	}

	// The scene ends at the parent's bottom, so a footer a little below it counts as reached there
	#flake_landed(flake) {
		if (!this.#ledge) return false;
		const ledge_x = flake.x - this.#ledge.x;
		if (ledge_x < 0 || ledge_x > this.#ledge.width) return false;
		const surface_y = Math.min(this.#ledge.y - this.#surface_height(ledge_x), this.#view_height);
		// The upper limit is for flakes already below a footer that sits inside the parent
		return flake.y >= surface_y && flake.y <= surface_y + Snow_Background.#pile_depth;
	}

	//// Pile

	#column_at(ledge_x) {
		return Snow_Background.#clamp(Math.round(ledge_x / Snow_Background.#column_width), 0, this.#heights.length - 1);
	}

	#column_height(column) {
		return this.#heights[column] * this.#edge_scales[column];
	}

	// Blends the two columns around a position
	#surface_height(ledge_x) {
		const last_column = this.#heights.length - 1;
		const position = Snow_Background.#clamp(ledge_x / Snow_Background.#column_width, 0, last_column);
		const column = Math.min(Math.floor(position), last_column - 1);
		const share = position - column;
		return this.#column_height(column) * (1 - share) + this.#column_height(column + 1) * share;
	}

	// What a falling thing meets below it: nothing past a rounded end. At the page's side the snow just goes on.
	#ground_height(ledge_x) {
		if (ledge_x < 0 && this.#ledge.round_left) return -Infinity;
		if (ledge_x > this.#ledge.width && this.#ledge.round_right) return -Infinity;
		return this.#surface_height(ledge_x);
	}

	// Adds a smooth bump. It shrinks as the column nears its limit, so the pile levels off by itself.
	#deposit_snow(ledge_x, height, reach) {
		const last_column = this.#column_at(ledge_x + reach);
		for (let i = this.#column_at(ledge_x - reach); i <= last_column; i++) {
			const distance = Math.abs(i * Snow_Background.#column_width - ledge_x) / reach;
			if (distance >= 1) continue;
			const room = Math.max(0, 1 - this.#settled[i] / this.#depth_limits[i]);
			this.#settled[i] += height * room * Math.cos(distance * Math.PI / 2) ** 2;
		}
	}

	// Where neighbours differ too much, part of the excess moves to the lower one. The total stays the same.
	#slide_snow() {
		const max_difference = Snow_Background.#max_slope * Snow_Background.#column_width;
		for (let i = 0; i < this.#settled.length - 1; i++) {
			const difference = this.#settled[i] - this.#settled[i + 1];
			const excess = Math.abs(difference) - max_difference;
			if (excess <= 0) continue;
			const moved = Math.sign(difference) * excess * 0.25;
			this.#settled[i] -= moved;
			this.#settled[i + 1] += moved;
		}
	}

	#settle_snow(delta_s) {
		const ease = Math.min(1, delta_s * Snow_Background.#settle_ease);
		for (let i = 0; i < this.#heights.length; i++)
			this.#heights[i] += (this.#settled[i] - this.#heights[i]) * ease;
	}

	/*
		Lowers the snow to the underside of a circle, which is the pointer or a ball it pushes.
		spray says how much of the removed snow flies off (0–1). Returns the removed area.
	*/
	#sweep_snow(ledge_x, height, radius, speed_x, spray) {
		if (ledge_x < -radius || ledge_x > this.#ledge.width + radius) return 0;

		const random_between = Snow_Background.#random_between;
		const last_column = this.#column_at(ledge_x + radius);
		let swept_area = 0;
		for (let i = this.#column_at(ledge_x - radius); i <= last_column; i++) {
			const x = i * Snow_Background.#column_width;
			const distance = Math.abs(x - ledge_x);
			if (distance >= radius) continue;

			const half_height = Math.sqrt(radius ** 2 - distance ** 2);
			// The circle is entirely below the snow, e.g. the pointer is over the footer's text
			if (height + half_height <= 0) continue;

			const old_height = this.#heights[i];
			const remaining = Math.max(Snow_Background.#sweep_leftover, height - half_height);
			if (remaining >= old_height) continue;
			this.#heights[i] = remaining;
			this.#settled[i] = Math.min(this.#settled[i], remaining);

			// The larger the piece cut from this column, the likelier it throws something
			const area = (old_height - remaining) * Snow_Background.#column_width;
			swept_area += area;
			if (Math.random() < spray * area / Snow_Background.#area_per_clump) {
				// Squared: more small ones than large ones
				const clump_radius = 1.4 + Math.random() ** 2 * 2.2;
				const clump_speed_x = Snow_Background.#clamp(speed_x * 0.03, -70, 70) + random_between(-25, 25);
				this.#throw_clump(x, random_between(remaining, old_height), clump_radius, clump_speed_x, random_between(0, 60));
			}
			if (Math.random() < spray * area / Snow_Background.#area_per_puff)
				this.#throw_puff(x, random_between(remaining, old_height));
		}
		return swept_area;
	}

	//// Clumps

	#throw_clump(ledge_x, height, radius, speed_x, speed_y) {
		if (this.#clumps.length >= Snow_Background.#max_clumps) return;
		this.#clumps.push({
			...Snow_Background.#create_chip(radius),
			x: ledge_x,
			y: height,
			speed_x: speed_x,
			speed_y: speed_y
		});
	}

	#move_clumps(delta_s) {
		const flying = [];
		for (const clump of this.#clumps) {
			clump.speed_y -= Snow_Background.#fall_gravity(clump.radius) * delta_s;
			clump.x += clump.speed_x * delta_s;
			clump.y += clump.speed_y * delta_s;
			clump.angle += clump.spin * delta_s;

			if (clump.speed_y <= 0 && clump.y <= this.#ground_height(clump.x)) this.#deposit_snow(clump.x, clump.radius * 0.6, clump.radius * 7);
			// Past the footer's end it's gone once it has fallen by the footer's height
			else if (clump.y > -this.#ledge.depth) flying.push(clump);
		}
		this.#clumps = flying;
	}

	//// Snowballs

	// Pushed snow sticks to the ball at the pointer. Without one it collects until it's enough for a new ball.
	#gather_snow(area) {
		const held_ball = this.#find_held_ball();
		if (held_ball) {
			this.#grow_ball(held_ball, area);
			return;
		}

		this.#loose_snow += area;
		const is_enough = this.#loose_snow >= Math.PI * Snow_Background.#ball_radius_min ** 2;
		if (!is_enough || this.#balls.length >= Snow_Background.#max_balls) return;
		this.#loose_snow = 0;
		this.#balls.push(this.#create_ball(this.#pointer.x - this.#ledge.x, this.#pointer.speed_x));
	}

	#create_ball(ledge_x, speed_x) {
		const radius = Snow_Background.#ball_radius_min;
		// How far each of the outline's points is from the center, 1 = one radius. See #trace_ball()
		const outline = [];
		for (let i = 0; i < 8; i++) outline.push(Snow_Background.#random_between(1, 1.18));
		return {
			x: ledge_x,
			y: this.#surface_height(ledge_x) + radius,
			radius: radius,
			speed_x: speed_x,
			speed_y: 0,
			angle: 0,
			outline: outline,
			rest_seconds: 0
		};
	}

	#grow_ball(ball, area) {
		ball.radius = Math.min(Snow_Background.#ball_radius_max, Math.sqrt(ball.radius ** 2 + area / Math.PI));
	}

	#pointer_distance(ball) {
		return Math.hypot(this.#pointer.x - this.#ledge.x - ball.x, this.#ledge.y - this.#pointer.y - ball.y);
	}

	// The pointer moves one ball at a time, the nearest within reach
	#find_held_ball() {
		if (!this.#pointer) return null;
		let held_ball = null;
		let shortest = Snow_Background.#ball_reach;
		for (const ball of this.#balls) {
			const distance = this.#pointer_distance(ball);
			if (distance >= shortest) continue;
			held_ball = ball;
			shortest = distance;
		}
		return held_ball;
	}

	#move_balls(delta_s) {
		const held_ball = this.#find_held_ball();
		const reach = Snow_Background.#ball_reach;
		const ledge = this.#ledge;
		const kept = [];
		for (const ball of this.#balls) {
			// 1 = follows the pointer fully. Fades to 0 over the outer part of the reach.
			const grip = ball === held_ball ? Math.min(1, (reach - this.#pointer_distance(ball)) / (reach * 0.4)) : 0;
			this.#roll_ball(ball, grip, delta_s);
			this.#melt_ball(ball, delta_s);

			// Gone once it has rolled off the page, fallen by the footer's height or melted
			const is_on_page = ball.x > ledge.page_left - ball.radius && ball.x < ledge.page_right + ball.radius && ball.y > -ledge.depth - ball.radius;
			if (is_on_page && ball.radius > 1) kept.push(ball);
		}
		this.#balls = kept;
		this.#collide_balls();
	}

	#roll_ball(ball, grip, delta_s) {
		const from_x = ball.x;
		const pointer_speed_x = grip > 0 ? this.#pointer.speed_x : 0;
		ball.speed_x += (pointer_speed_x - ball.speed_x) * grip * Math.min(1, delta_s / Snow_Background.#ball_lag);
		ball.x += ball.speed_x * delta_s;
		ball.angle += (ball.x - from_x) / ball.radius;

		// Close to the pointer it cuts through the snow in its way. By itself it rolls over it.
		if (grip === 1 && ball.x !== from_x) {
			const swept_area = this.#sweep_snow(ball.x, ball.y, ball.radius, ball.speed_x, Snow_Background.#spray_min);
			this.#grow_ball(ball, Snow_Background.#sticking_area(swept_area, ball.x - from_x));
		}

		const footing = this.#find_footing(ball);
		if (ball.y > footing.height) {
			ball.speed_y -= Snow_Background.#fall_gravity(ball.radius) * delta_s;
			ball.y = Math.max(footing.height, ball.y + ball.speed_y * delta_s);
			return;
		}

		// Eases up, so a steep bank doesn't make it jump
		ball.y += (footing.height - ball.y) * Math.min(1, delta_s * 20);
		ball.speed_y = 0;
		ball.speed_x -= footing.tilt * Snow_Background.#ball_slope_pull * delta_s;
		ball.speed_x *= Math.exp(-(1 - grip) * delta_s / Snow_Background.#ball_roll_seconds);
		// Slow and on nearly level snow it stays put
		if (pointer_speed_x === 0 && Math.abs(ball.speed_x) < 8 && Math.abs(footing.tilt) < 0.5) ball.speed_x = 0;
		this.#pick_up_snow(ball, from_x);
	}

	/*
		How low the ball can lie at its x: its circle rests on whatever part of the snow it touches first.
		tilt says where that is, from -1 (the ball's left side) over 0 (right below) to 1 (its right side).
	*/
	#find_footing(ball) {
		const column_width = Snow_Background.#column_width;
		const reach = Math.floor(ball.radius / column_width);
		const footing = { height: -Infinity, tilt: 0 };
		for (let i = -reach; i <= reach; i++) {
			const offset = i * column_width;
			const height = this.#ground_height(ball.x + offset) + Math.sqrt(ball.radius ** 2 - offset ** 2);
			if (height <= footing.height) continue;
			footing.height = height;
			footing.tilt = offset / ball.radius;
		}
		return footing;
	}

	// Every column the ball has passed since the last frame loses a thin layer to it
	#pick_up_snow(ball, from_x) {
		const last_column = this.#column_at(Math.max(from_x, ball.x));
		let area = 0;
		for (let i = this.#column_at(Math.min(from_x, ball.x)); i < last_column; i++) {
			const layer = Snow_Background.#clamp(this.#heights[i] - Snow_Background.#sweep_leftover, 0, Snow_Background.#ball_layer);
			this.#heights[i] -= layer;
			this.#settled[i] = Math.min(this.#settled[i], this.#heights[i]);
			area += layer * Snow_Background.#column_width;
		}
		this.#grow_ball(ball, area * Snow_Background.#ball_gain);
	}

	#melt_ball(ball, delta_s) {
		ball.rest_seconds = ball.speed_x === 0 ? ball.rest_seconds + delta_s : 0;
		if (ball.rest_seconds < Snow_Background.#ball_rest_seconds) return;

		const radius = Math.max(0, ball.radius - Snow_Background.#ball_melt_speed * delta_s);
		const lost_area = Math.PI * (ball.radius ** 2 - radius ** 2);
		// The area under #deposit_snow()'s bump is its height times its reach
		const reach = ball.radius + 10;
		this.#deposit_snow(ball.x, lost_area / reach, reach);
		ball.radius = radius;
	}

	// Handles one pair per frame, that's plenty for a few balls
	#collide_balls() {
		for (const first of this.#balls)
			for (const second of this.#balls) {
				if (first === second || first.radius < second.radius) continue;
				if (Math.hypot(first.x - second.x, first.y - second.y) > first.radius + second.radius) continue;

				// Together they keep their momentum. The first one is the larger, so it takes in the other.
				const first_area = Math.PI * first.radius ** 2;
				const second_area = Math.PI * second.radius ** 2;
				const speed_x = (first.speed_x * first_area + second.speed_x * second_area) / (first_area + second_area);
				const is_burst = Math.abs(first.speed_x - second.speed_x) > Snow_Background.#ball_burst_speed;
				this.#balls.splice(this.#balls.indexOf(second), 1);
				if (is_burst) {
					this.#balls.splice(this.#balls.indexOf(first), 1);
					this.#burst_ball(first, speed_x);
					this.#burst_ball(second, speed_x);
				} else {
					first.speed_x = speed_x;
					this.#grow_ball(first, second_area);
				}
				return;
			}
	}

	#burst_ball(ball, speed_x) {
		const random_between = Snow_Background.#random_between;
		const clump_count = Math.ceil(Math.PI * ball.radius ** 2 / Snow_Background.#ball_burst_area);
		for (let i = 0; i < clump_count; i++) {
			// From a random spot inside the ball, away from its center
			const angle = Math.random() * Math.PI * 2;
			const distance = Math.random() * ball.radius;
			const out_speed = random_between(20, 90);
			const x = ball.x + Math.cos(angle) * distance;
			const y = ball.y + Math.sin(angle) * distance;
			this.#throw_clump(x, y, random_between(1.5, 5.5), speed_x * 0.2 + Math.cos(angle) * out_speed, 40 + Math.sin(angle) * out_speed);
		}
		this.#throw_puff(ball.x, ball.y);
	}

	//// Powder

	#throw_powder(ledge_x, height, drift_x, speed_y) {
		if (this.#powder.length >= Snow_Background.#max_powder) return;
		const random_between = Snow_Background.#random_between;
		this.#powder.push({
			...Snow_Background.#create_chip(random_between(0.7, 1.7)),
			x: ledge_x,
			y: height + random_between(0, 3),
			drift_x: drift_x * random_between(0.6, 1.4),
			speed_y: speed_y,
			push_x: 0,
			push_y: 0,
			age: 0,
			life: random_between(Snow_Background.#powder_life_min, Snow_Background.#powder_life_max)
		});
	}

	// Swept powder comes off in small groups, with gaps between them
	#throw_puff(ledge_x, height) {
		const random_between = Snow_Background.#random_between;
		const speed_y = random_between(5, 35);
		const grain_count = Math.ceil(Math.random() * Snow_Background.#puff_size);
		for (let i = 0; i < grain_count; i++)
			this.#throw_powder(ledge_x + random_between(-9, 9), height + random_between(0, 8), random_between(-10, 10), speed_y + random_between(-5, 5));
	}

	#blow_powder(delta_s) {
		// Gusts: every few seconds one high spot of the pile gives off a trail of powder
		this.#gust_countdown -= delta_s;
		if (this.#gust_countdown < -Snow_Background.#gust_seconds) {
			this.#gust_countdown = Snow_Background.#random_between(Snow_Background.#gust_gap_min, Snow_Background.#gust_gap_max);
			this.#gust_x = null;
		} else if (this.#gust_countdown < 0) {
			this.#gust_x ??= this.#find_high_spot();
			if (Math.random() < Snow_Background.#gust_powder * delta_s) {
				const x = this.#gust_x + Snow_Background.#random_between(-12, 12);
				this.#throw_powder(x, this.#surface_height(x), Snow_Background.#gust_speed, Snow_Background.#random_between(0, 12));
			}
		}

		// The pointer's wind: test one random spot per frame, and lift some powder if it's windy there
		if (!this.#air_moving) return;
		const x = Math.random() * this.#ledge.width;
		const height = this.#surface_height(x);
		const wind = this.#sample_air(this.#air_x, this.#ledge.x + x, this.#ledge.y - height);
		if (Math.abs(wind) > Snow_Background.#powder_lift_wind) this.#throw_powder(x, height, 0, Snow_Background.#random_between(5, 25));
	}

	// The highest of a few random spots, so it varies between gusts
	#find_high_spot() {
		let best_x = 0;
		for (let i = 0; i < 6; i++) {
			const x = Math.random() * this.#ledge.width;
			if (this.#surface_height(x) > this.#surface_height(best_x)) best_x = x;
		}
		return best_x;
	}

	#move_powder(delta_s) {
		const floating = [];
		for (const grain of this.#powder) {
			grain.age += delta_s;
			if (grain.age >= grain.life) continue;

			this.#feel_air(grain, this.#ledge.x + grain.x, this.#ledge.y - grain.y, delta_s);
			grain.speed_y -= Snow_Background.#powder_gravity * delta_s;
			grain.x += (grain.drift_x + grain.push_x) * delta_s;
			// Minus, because the air's y points down and the pile's points up
			grain.y += (grain.speed_y - grain.push_y) * delta_s;
			grain.angle += grain.spin * delta_s;
			floating.push(grain);
		}
		this.#powder = floating;
	}

	//// Scene

	#hill_top_y(hill, x) {
		const scene_height = Math.min(this.#view_height, Snow_Background.#hill_scene_height);
		const wave = 0.7 * Math.sin(x / hill.wave_length * Math.PI + hill.phase) + 0.3 * Math.sin(x / hill.wave_length * Math.PI * 2.7 + hill.phase * 2);
		return this.#view_height - scene_height * (hill.rise + hill.amplitude * wave);
	}

	// Trees on the far hill, in groves: a slow wave decides where they stand close and where there are none
	#plant_pines() {
		const random_between = Snow_Background.#random_between;
		this.#pines = [];
		const pine_count = Math.round(this.#view_width / Snow_Background.#pixels_per_pine * 2);
		for (let i = 0; i < pine_count; i++) {
			const x = Math.random() * this.#view_width;
			if (Math.random() > 0.5 + 0.5 * Math.sin(x / 130 + this.#pile_phases[2])) continue;
			this.#pines.push({ x: x, height: random_between(14, 34) });
		}
	}

	//// Drawing

	#draw() {
		if (this.#view_width === 0 || this.#view_height === 0) return;
		// The scene is a still picture, so it's only redrawn while the colors change or after a resize
		if (this.#palette_day_amount !== this.#day_amount) {
			this.#blend_palette();
			this.#draw_scene();
		}
		this.#draw_flakes();
		if (this.#ledge) this.#draw_pile();
	}

	#blend_palette() {
		const amount = Snow_Background.#ease_in_out(this.#day_amount);
		this.#palette = {};
		for (const [name, night_color] of Object.entries(this.#night_theme))
			this.#palette[name] = Snow_Background.#to_css(Snow_Background.#mix_color(night_color, Snow_Background.#day_theme[name], amount));
		this.#palette_day_amount = this.#day_amount;
	}

	#draw_scene() {
		const context = this.#scene_context;
		const sky = context.createLinearGradient(0, 0, 0, this.#view_height);
		sky.addColorStop(0, this.#palette.sky_top);
		sky.addColorStop(1, this.#palette.sky_bottom);
		context.fillStyle = sky;
		context.fillRect(0, 0, this.#view_width, this.#view_height);

		for (const [index, hill] of Snow_Background.#hills.entries()) {
			// The trees go before the far hill, so it hides the foot of their trunks
			if (index === 0) this.#draw_pines(hill);

			context.beginPath();
			context.moveTo(0, this.#view_height);
			for (let x = 0; x <= this.#view_width + 8; x += 8) context.lineTo(x, this.#hill_top_y(hill, x));
			context.lineTo(this.#view_width + 8, this.#view_height);
			context.closePath();
			context.fillStyle = this.#palette[hill.color];
			context.fill();
		}
	}

	// Three stacked triangles per tree, narrower toward the top
	#draw_pines(hill) {
		const context = this.#scene_context;
		context.beginPath();
		for (const pine of this.#pines) {
			const foot_y = this.#hill_top_y(hill, pine.x) + 3;
			for (let tier = 0; tier < 3; tier++) {
				const tier_y = foot_y - pine.height * tier * 0.26;
				const half_width = pine.height * (0.24 - tier * 0.055);
				context.moveTo(pine.x - half_width, tier_y);
				context.lineTo(pine.x, tier_y - pine.height * 0.48);
				context.lineTo(pine.x + half_width, tier_y);
				context.closePath();
			}
		}
		context.fillStyle = this.#palette.pine;
		context.fill();
	}

	#draw_flakes() {
		const context = this.#flakes_context;
		context.clearRect(0, 0, this.#view_width, this.#view_height);
		context.fillStyle = this.#palette.flake;

		// One path per layer: far fewer fill() calls than one per flake
		for (const [layer, alpha] of Snow_Background.#flake_layer_alphas.entries()) {
			context.globalAlpha = alpha;
			context.beginPath();
			for (const flake of this.#flakes)
				if (flake.layer === layer) Snow_Background.#add_chip(context, flake, flake.x, flake.y);
			context.fill();
		}
	}

	#draw_pile() {
		const context = this.#pile_context;
		const ledge = this.#ledge;
		const headroom = Snow_Background.#pile_headroom;
		context.clearRect(ledge.page_left, -headroom, ledge.page_right - ledge.page_left, headroom + ledge.depth);

		// Faint shadow of the lip on the footer
		context.save();
		context.translate(0, 2);
		this.#trace_pile();
		context.fillStyle = "rgba(20, 30, 60, 0.14)";
		context.fill();
		context.restore();

		const shading = context.createLinearGradient(0, -Snow_Background.#pile_depth, 0, Snow_Background.#pile_lip);
		shading.addColorStop(0.6, this.#palette.snow);
		shading.addColorStop(1, this.#palette.snow_shade);
		this.#trace_pile();
		context.fillStyle = shading;
		context.fill();

		for (const ball of this.#balls) this.#draw_ball(ball);

		context.fillStyle = this.#palette.snow;
		context.beginPath();
		for (const clump of this.#clumps) Snow_Background.#add_chip(context, clump, clump.x, -clump.y);
		context.fill();

		// Each grain fades on its own, so each needs its own fill
		for (const grain of this.#powder) {
			context.globalAlpha = 1 - grain.age / grain.life;
			context.beginPath();
			Snow_Background.#add_chip(context, grain, grain.x, -grain.y);
			context.fill();
		}
		context.globalAlpha = 1;
	}

	// Left to right along the surface, then back along the wavy lip
	#trace_pile() {
		const context = this.#pile_context;
		const column_width = Snow_Background.#column_width;
		const last_column = this.#heights.length - 1;

		context.beginPath();
		context.moveTo(0, this.#lip_depth(0));
		context.lineTo(0, -this.#column_height(0));
		// Curving through the midpoints rounds off the corners between columns
		for (let i = 1; i < last_column; i++) {
			const x = i * column_width;
			const middle_height = (this.#column_height(i) + this.#column_height(i + 1)) / 2;
			context.quadraticCurveTo(x, -this.#column_height(i), x + column_width / 2, -middle_height);
		}
		context.lineTo(this.#ledge.width, -this.#column_height(last_column));
		for (let i = last_column; i >= 0; i--) {
			const x = Math.min(i * column_width, this.#ledge.width);
			context.lineTo(x, this.#lip_depth(x));
		}
		context.closePath();
	}

	// How far the snow hangs over the footer. Thin snow barely hangs.
	#lip_depth(ledge_x) {
		const phases = this.#pile_phases;
		const wave = 3.6 + 1.7 * Math.sin(ledge_x / 47 + phases[2]) + 1.2 * Math.sin(ledge_x / 21 + phases[3]);
		return wave * Math.min(1, this.#heights[this.#column_at(ledge_x)] / 10);
	}

	#draw_ball(ball) {
		const context = this.#pile_context;
		// A little lower than it is, so in deep snow it looks pressed in instead of balancing on top
		const center_y = Math.min(ball.radius, this.#surface_height(ball.x)) * 0.2 - ball.y;
		// Lit from above, so the shading doesn't turn with the ball
		const shading = context.createLinearGradient(0, center_y - ball.radius, 0, center_y + ball.radius);
		shading.addColorStop(0.5, this.#palette.snow);
		shading.addColorStop(1, this.#palette.snow_shade);
		this.#trace_ball(ball, center_y);
		context.fillStyle = shading;
		context.fill();
	}

	// Not quite round, so you can see it turn. Curves through the midpoints like the pile's surface.
	#trace_ball(ball, center_y) {
		const context = this.#pile_context;
		const points = [];
		for (const [index, distance] of ball.outline.entries()) {
			const angle = ball.angle + index / ball.outline.length * Math.PI * 2;
			points.push({
				x: ball.x + Math.cos(angle) * distance * ball.radius,
				y: center_y + Math.sin(angle) * distance * ball.radius
			});
		}

		const last = points[points.length - 1];
		context.beginPath();
		context.moveTo((last.x + points[0].x) / 2, (last.y + points[0].y) / 2);
		for (const [index, point] of points.entries()) {
			const next = points[(index + 1) % points.length];
			context.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
		}
		context.closePath();
	}
}

customElements.define("x-snow-background", Snow_Background);

window.x["Snow_Background"] = Snow_Background;

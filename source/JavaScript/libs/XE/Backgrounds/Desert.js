/*
	<x-background-desert>: starry night in dark mode, sunny day in light mode.

	Usage:
		import Desert from "/JavaScript/libs/XE/Backgrounds/Desert.js";

		Desert.build({
			"parent_element": "container.page_home",
			"footer_element": "div#root > footer"
		});

	build() puts the element at the start of parent_element and returns it.

	It fills its parent element and sits behind the parent's content. For that it puts an inline
	position: relative and isolation: isolate on the parent and keeps them there, see #set_up_parent().

	Options:
		parent_element: the element (or selector) to put the scene in. Required.
		footer_element: an element (or selector) that should continue the scene below it;
		its background follows the nearest dune's color. Off by default.
		If it isn't on the page, the scene runs without it.

	Lifecycle: it starts when added to the DOM and cleans up when removed (loop, observers,
	listeners, footer color), so there's nothing to destroy. Moving it to another parent is fine.

	Color mode: read from window.x.Color_Mode when it's added, then follows the
	"x.event.Color_Mode" window event. Switching animates a sunset / sunrise.
	The night palette follows Core.css's --color-brand-hue.

	Phone tilt works by itself on Android. iPhones and iPads only pass it on after the user has
	allowed it, and only ask right after a tap, so there the first tap on the page brings up the
	question. Safari and Chrome only have it on https pages.
*/

export default class Desert extends HTMLElement {
	/////////////////////////// Static

	/////////// Variables

	static #template = document.createElement("template");

	/*
		Footers in use: footer → {count, original_background}. Counted because an SPA rebuild can
		add a new background before removing the old one; only the last one to leave restores.
	*/
	static #footer_users = new WeakMap();

	// Tuning knobs
	static #pixels_per_star = 3500; // Lower = denser sky
	static #center_calm = 0.3; // Star brightness at the very center (0–1)
	static #first_shooting_delay = 3; // Seconds after start
	static #shooting_gap_min = 5; // Seconds
	static #shooting_gap_max = 12; // Seconds
	static #glow_parallax = 5; // Pixels at full pointer offset
	static #sun_parallax = 4;
	static #sun_visible = 0.6; // Fraction of the sun's disk showing above the dune (0.5 = half)
	static #star_parallax_min = 3;
	static #star_parallax_max = 12;
	static #cloud_parallax_min = 4;
	static #cloud_parallax_max = 14;
	static #vertical_ratio = 0.4; // Vertical shift relative to horizontal
	static #parallax_ease = 2.5; // How quickly layers catch up to the pointer
	static #tilt_range = 20; // Degrees of tilt for full parallax
	static #mode_transition_seconds = 1.6; // Length of the sunset / sunrise
	static #max_pixel_ratio = 2; // Caps canvas resolution on very dense screens
	static #resize_debounce_ms = 150;
	static #dune_step = 8; // Pixels between dune outline points
	static #fallback_brand_hue = 225; // Used if --color-brand-hue is missing

	// Colors are [r, g, b, alpha] so they can be blended smoothly
	static #sun_day_color = [247, 241, 230, 1]; // Resting in the sky: soft peach
	static #sun_set_color = [235, 105, 80, 1]; // Sinking behind the dunes: deep red
	static #cloud_color = [252, 246, 236, 1];
	static #meteor_color = [255, 255, 255, 1];

	// Dune shapes, far to near. base and amplitude are fractions of the parent's height.
	static #dune_layers = [
		{base: 0.85, amplitude: 0.035, frequency_1: 2.1, frequency_2: 5.3, phase_1: 0.4, phase_2: 1.7, parallax: 8},
		{base: 0.905, amplitude: 0.028, frequency_1: 1.6, frequency_2: 4.1, phase_1: 2.2, phase_2: 0.3, parallax: 18},
		{base: 0.96, amplitude: 0.02, frequency_1: 2.7, frequency_2: 6.2, phase_1: 1.1, phase_2: 2.9, parallax: 32}
	];

	// Night takes its hue from Core.css, so it's stored as [saturation %, lightness %, alpha]
	static #night_theme_hsl = {
		sky_top: [18, 8.6, 1],
		sky_middle: [16, 12.5, 1],
		sky_bottom: [21, 18.8, 1],
		glow: [79, 61.6, 0.2],
		dunes: [
			{color: [23, 11.2, 1], rim: [79, 61.6, 0.3]},
			{color: [23, 8.6, 1], rim: [79, 61.6, 0.14]},
			{color: [23, 6.1, 1], rim: [79, 61.6, 0]}
		]
	};

	// Day is sky and sand, independent of the brand
	static #day_theme = {
		sky_top: [120, 170, 235, 1],
		sky_middle: [200, 223, 248, 1],
		sky_bottom: [246, 232, 210, 1],
		glow: [255, 210, 150, 0.35],
		dunes: [
			{color: [232, 203, 158, 1], rim: [255, 248, 232, 0.7]},
			{color: [218, 176, 118, 1], rim: [255, 240, 215, 0.4]},
			{color: [200, 149, 90, 1], rim: [255, 240, 215, 0]}
		]
	};


	//// Static initialization blocks

	static {
		Desert.#template.innerHTML = `
			<style>
				canvas {
					position: absolute;
					inset: 0;
					z-index: -1;

					display: block;
					width: 100%;
					height: 100%;

					pointer-events: none;

					/* As the scroll anchor, the canvas would let the text jump when something above the viewport grows */
					overflow-anchor: none;
				}
			</style>

			<canvas aria-hidden="true"></canvas>
		`;
	}


	/////////// APIs

	static build({
		parent_element,
		footer_element = null
	}) {
		const parent = Desert.#resolve_element(parent_element);

		if (!parent)
			throw new Error(`Desert: parent_element "${parent_element}" matches no element.`);

		const element = document.createElement("x-background-desert");

		element.options = {footer_element: footer_element};
		parent.prepend(element);

		return element;
	}


	/////////// Helpers

	static #resolve_element(element_or_selector) {
		return typeof element_or_selector === "string" ? document.querySelector(element_or_selector) : element_or_selector;
	}

	static #random_between(min_value, max_value) {
		return min_value + Math.random() * (max_value - min_value);
	}

	static #clamp_unit(value) {
		return Math.max(-1, Math.min(1, value));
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

	static #to_css(color, alpha = color[3]) {
		return `rgba(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(color[2])}, ${alpha})`;
	}

	// Hue in degrees, saturation and lightness in percent
	static #hsl_to_rgb(hue, saturation, lightness, alpha) {
		const saturation_unit = saturation / 100;
		const lightness_unit = lightness / 100;
		const chroma_half = saturation_unit * Math.min(lightness_unit, 1 - lightness_unit);
		const color = [];

		for (const offset of [0, 8, 4]) {
			const position = (offset + hue / 30) % 12;

			color.push(255 * (lightness_unit - chroma_half * Math.max(-1, Math.min(position - 3, 9 - position, 1))));
		}

		color.push(alpha);

		return color;
	}

	static #read_brand_hue() {
		const hue = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--color-brand-hue"));

		return Number.isNaN(hue) ? Desert.#fallback_brand_hue : hue;
	}

	static #build_night_theme(hue) {
		const source = Desert.#night_theme_hsl;
		const to_rgb = (entry) => Desert.#hsl_to_rgb(hue, entry[0], entry[1], entry[2]);
		const dunes = [];

		for (const dune of source.dunes) dunes.push({color: to_rgb(dune.color), rim: to_rgb(dune.rim)});

		return {
			sky_top: to_rgb(source.sky_top),
			sky_middle: to_rgb(source.sky_middle),
			sky_bottom: to_rgb(source.sky_bottom),
			glow: to_rgb(source.glow),
			dunes: dunes
		};
	}

	// 1 = day, 0 = night. Night when the app's color mode isn't available.
	static #read_day_target() {
		const color_mode = window.x?.Color_Mode;

		if (!color_mode) return 0;

		return color_mode.current_color_mode === color_mode.color_modes.LIGHT ? 1 : 0;
	}


	/////////////////////////// Object

	/////////// Variables

	#options = {};
	#parent_element = null;
	#footer_element = null;
	#sky_canvas = null;
	#sky_context = null;
	#reduce_motion = false;
	#night_theme = null;

	// day_amount: 0 = full night, 1 = full day. It glides toward day_target.
	#day_target = 0;
	#day_amount = 0;

	// Rebuilt only when day_amount or the size changes
	#palette = null;
	#palette_day_amount = null;
	#sky_gradient = null;
	#glow_gradient = null;

	#stars = [];
	#clouds = [];
	#shooting_stars = [];
	#view_width = 0;
	#view_height = 0;
	#pixel_ratio = 0;

	#last_time = 0;
	#next_shooting_time = null;
	#pointer_target_x = 0;
	#pointer_target_y = 0;
	#pointer_x = 0;
	#pointer_y = 0;
	#tilt_baseline = null;
	#tilt_x = 0;
	#tilt_y = 0;

	#frame_id = null;
	#resize_timer = null;
	#resize_observer = null;
	#intersection_observer = null;
	#parent_observer = null;
	#pixel_ratio_query = null;


	/////////// APIs

	// A custom element can't get attributes in its constructor, so those wait for connectedCallback
	constructor() {
		super();

		this.#reduce_motion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

		// Only the elements: the host has no box, so the line breaks between them would join the parent's text
		const shadow = this.attachShadow({mode: "closed"});
		shadow.append(...Desert.#template.content.cloneNode(true).children);

		this.#sky_canvas = shadow.querySelector("canvas");
		this.#sky_context = this.#sky_canvas.getContext("2d");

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

		if (!this.#parent_element) return;

		// Swap the footer element while running
		this.#release_footer_element();
		this.#attach_footer_element();

		if (this.#reduce_motion) this.#draw_scene(0, 0);
	}

	// Also runs when the element is moved, so everything here is undone in disconnectedCallback
	connectedCallback() {
		this.#parent_element = this.parentElement;

		if (!this.#parent_element) return;

		this.#set_up_host();
		this.#set_up_parent();
		this.#attach_footer_element();

		// Read on every connect: Core.css and the app's color mode are ready by now
		this.#night_theme = Desert.#build_night_theme(Desert.#read_brand_hue());
		this.#day_target = Desert.#read_day_target();
		this.#day_amount = this.#day_target;
		this.#palette_day_amount = null;
		this.#next_shooting_time = null;

		this.#resize_canvas();
		this.#start_observers();
		this.#start_input();

		if (this.#reduce_motion) this.#draw_scene(0, 0);
		else this.#start_loop();
	}

	disconnectedCallback() {
		if (!this.#parent_element) return;

		this.#stop_loop();
		clearTimeout(this.#resize_timer);
		this.#resize_observer.disconnect();
		this.#parent_observer.disconnect();
		this.#intersection_observer?.disconnect();
		this.#pixel_ratio_query.removeEventListener("change", this.#handle_pixel_ratio_change);
		this.#pixel_ratio_query = null;

		window.removeEventListener("x.event.Color_Mode", this.#handle_color_mode);
		window.removeEventListener("pointermove", this.#handle_pointer_move);
		document.documentElement.removeEventListener("mouseleave", this.#handle_mouse_leave);
		window.removeEventListener("deviceorientation", this.#handle_orientation);
		document.removeEventListener("click", this.#handle_tap, {capture: true});

		// The parent's positioning stays on purpose, see #set_up_parent()
		this.#release_footer_element();
		this.#parent_element = null;
	}


	/////////// Helpers

	//// Setup

	/*
		The element itself generates no box (display: contents), so the canvas is positioned
		against the parent. This keeps page CSS aimed at the parent's children (margin, padding,
		max-height, :last-child rules, ...) from changing the canvas's size: those rules land on
		a box that doesn't exist. Set inline, so page CSS can only override it with !important.
		The canvas is in the shadow root, where page CSS can't reach it at all.
	*/
	#set_up_host() {
		this.setAttribute("aria-hidden", "true");
		this.style.display = "contents";
	}

	/*
		The parent needs to be a positioning context so the canvas can fill it,
		and an isolated stacking context so z-index -1 puts the canvas behind
		every child but still inside (not behind) the parent.

		- Inline, so page CSS can't override it.
		- A parent that's relative only through a class (e.g. a loading state) gets it inline too,
			so it stays positioned when that class is removed. Absolute, fixed and sticky parents
			are already positioned and left alone.
		- Never undone: removing it while another background still uses the parent (an SPA
			rebuild can overlap them) would push that canvas out to the page.
		- Re-checked on connect, on resize and when the parent's class or style changes.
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

	// The footer's original inline background is restored when the last background using it is removed
	#attach_footer_element() {
		this.#footer_element = Desert.#resolve_element(this.#options["footer_element"]) ?? null;

		if (!this.#footer_element) return;

		const footer_users = Desert.#footer_users;
		let usage = footer_users.get(this.#footer_element);

		if (!usage) {
			usage = {count: 0, original_background: this.#footer_element.style.backgroundColor};
			footer_users.set(this.#footer_element, usage);
		}

		usage.count++;
	}

	#release_footer_element() {
		if (!this.#footer_element) return;

		const footer_users = Desert.#footer_users;
		const usage = footer_users.get(this.#footer_element);

		usage.count--;

		if (usage.count === 0) {
			this.#footer_element.style.backgroundColor = usage.original_background;
			footer_users.delete(this.#footer_element);
		}

		this.#footer_element = null;
	}

	#start_observers() {
		// Its first callback fires right away; #resize_canvas() sees nothing changed and skips it
		this.#resize_observer.observe(this.#parent_element);
		this.#parent_observer.observe(this.#parent_element, {attributes: true, attributeFilter: ["class", "style"]});

		// Observe the canvas: an element with display: contents has no box to intersect
		this.#intersection_observer?.observe(this.#sky_canvas);
		window.addEventListener("x.event.Color_Mode", this.#handle_color_mode);
		this.#watch_pixel_ratio();
	}

	#start_input() {
		if (this.#reduce_motion) return;

		window.addEventListener("pointermove", this.#handle_pointer_move);
		document.documentElement.addEventListener("mouseleave", this.#handle_mouse_leave);

		// Stays silent on iPhones and iPads until the user has allowed it, see #handle_tap()
		window.addEventListener("deviceorientation", this.#handle_orientation);

		/*
			Touch screens only. On the document, because iPhones don't tell the window about taps on an
			empty part of the page. In the capture phase, because x-link and others stop their clicks on
			the way up.
		*/
		if (window.matchMedia("(pointer: coarse)").matches)
			document.addEventListener("click", this.#handle_tap, {capture: true});
	}

	// devicePixelRatio changes (e.g. moving the window to another screen) don't resize the parent
	#watch_pixel_ratio() {
		this.#pixel_ratio_query?.removeEventListener("change", this.#handle_pixel_ratio_change);
		this.#pixel_ratio_query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
		this.#pixel_ratio_query.addEventListener("change", this.#handle_pixel_ratio_change);
	}


	//// Sizing

	// Canvas is sized to the parent, not the window. Returns false when nothing changed.
	#resize_canvas() {
		const pixel_ratio = Math.min(window.devicePixelRatio || 1, Desert.#max_pixel_ratio);
		const view_width = this.#parent_element.clientWidth;
		const view_height = this.#parent_element.clientHeight;
		const size_changed = view_width !== this.#view_width || view_height !== this.#view_height;

		if (!size_changed && pixel_ratio === this.#pixel_ratio) return false;

		this.#view_width = view_width;
		this.#view_height = view_height;
		this.#pixel_ratio = pixel_ratio;
		this.#sky_canvas.width = Math.round(view_width * pixel_ratio);
		this.#sky_canvas.height = Math.round(view_height * pixel_ratio);
		this.#sky_context.setTransform(pixel_ratio, 0, 0, pixel_ratio, 0, 0);
		this.#sky_gradient = null;
		this.#glow_gradient = null;

		// A pixel ratio change alone keeps the current stars and clouds
		if (!size_changed) return true;

		this.#stars = [];
		const star_count = Math.round((view_width * view_height) / Desert.#pixels_per_star);

		for (let i = 0; i < star_count; i++) this.#stars.push(this.#create_star());

		this.#clouds = [];
		const cloud_count = Math.round(view_width / 500) + 1;

		for (let i = 0; i < cloud_count; i++) this.#clouds.push(this.#create_cloud());

		return true;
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
		this.#frame_id = null;

		const time_s = time_ms / 1000;
		const delta_s = this.#last_time ? Math.min(time_s - this.#last_time, 0.05) : 0;
		this.#last_time = time_s;

		// Timed from the start, not from page load
		this.#next_shooting_time ??= time_s + Desert.#first_shooting_delay;

		// The mouse and the tilt add up. A sensor never stops sending, so it would overwrite the mouse.
		const target_x = Desert.#clamp_unit(this.#pointer_target_x + this.#tilt_x);
		const target_y = Desert.#clamp_unit(this.#pointer_target_y + this.#tilt_y);

		// Ease toward the target so layers glide instead of snapping
		const ease = Math.min(1, delta_s * Desert.#parallax_ease);
		this.#pointer_x += (target_x - this.#pointer_x) * ease;
		this.#pointer_y += (target_y - this.#pointer_y) * ease;

		// Move day_amount toward the target at a constant rate
		const day_step = delta_s / Desert.#mode_transition_seconds;

		if (this.#day_amount < this.#day_target)
			this.#day_amount = Math.min(this.#day_target, this.#day_amount + day_step);
		else if (this.#day_amount > this.#day_target)
			this.#day_amount = Math.max(this.#day_target, this.#day_amount - day_step);

		this.#draw_scene(time_s, delta_s);
		this.#frame_id = requestAnimationFrame(this.#render_frame);
	};


	//// Event handlers

	#handle_resize = () => {
		clearTimeout(this.#resize_timer);

		this.#resize_timer = setTimeout(() => {
			this.#set_up_parent();

			if (this.#resize_canvas() && this.#reduce_motion) this.#draw_scene(0, 0);
		}, Desert.#resize_debounce_ms);
	};

	#handle_pixel_ratio_change = () => {
		this.#watch_pixel_ratio();

		if (this.#resize_canvas() && this.#reduce_motion) this.#draw_scene(0, 0);
	};

	// Pauses the loop while the canvas is scrolled out of view
	#handle_intersection = (entries) => {
		if (entries[entries.length - 1].isIntersecting) this.#start_loop();
		else this.#stop_loop();
	};

	// The app switched color mode: set the target, the render loop animates toward it
	#handle_color_mode = () => {
		this.#day_target = Desert.#read_day_target();

		if (!this.#reduce_motion) return;

		this.#day_amount = this.#day_target;
		this.#draw_scene(0, 0);
	};

	// Mouse position relative to the parent, -1 to 1 on each axis
	#handle_pointer_move = (event) => {
		if (event.pointerType !== "mouse") return;

		const rect = this.#parent_element.getBoundingClientRect();

		if (rect.width === 0 || rect.height === 0) return;

		this.#pointer_target_x = Desert.#clamp_unit(((event.clientX - rect.left) / rect.width - 0.5) * 2);
		this.#pointer_target_y = Desert.#clamp_unit(((event.clientY - rect.top) / rect.height - 0.5) * 2);
	};

	#handle_mouse_leave = () => {
		this.#pointer_target_x = 0;
		this.#pointer_target_y = 0;
	};

	/*
		Phones: tilt drives the parallax. The first reading is treated as neutral.
		gamma is the phone's tilt to the side and beta its tilt up and down, but they don't turn with
		the page. In landscape they'd trade places, so both are worked out again for the page.
	*/
	#handle_orientation = (event) => {
		if (event.gamma === null || event.beta === null) return;

		const beta = event.beta * Math.PI / 180;
		const gamma = event.gamma * Math.PI / 180;

		// How much gravity pulls toward the phone's right side, its lower end and its back
		const pull_right = Math.cos(beta) * Math.sin(gamma);
		const pull_down = Math.sin(beta);
		const pull_back = Math.cos(beta) * Math.cos(gamma);

		/*
			How far the page is turned. An iPad counts screen.orientation from landscape, but its sensor
			from portrait, like the older window.orientation. Computers don't have that one.
		*/
		const turn = (window.orientation ?? screen.orientation.angle) * Math.PI / 180;

		// The same pull toward the page's right side and its lower end
		const page_right = pull_right * Math.cos(turn) + pull_down * Math.sin(turn);
		const page_down = pull_down * Math.cos(turn) - pull_right * Math.sin(turn);

		// The page's own gamma and beta. In portrait they're the phone's.
		const page_gamma = Math.atan(page_right / pull_back);
		const page_beta = Math.atan2(page_down, pull_back / Math.cos(page_gamma));

		this.#tilt_baseline ??= {gamma: page_gamma, beta: page_beta};
		const tilt_range = Desert.#tilt_range * Math.PI / 180;
		this.#tilt_x = Desert.#clamp_unit((page_gamma - this.#tilt_baseline.gamma) / tilt_range);
		this.#tilt_y = Desert.#clamp_unit((page_beta - this.#tilt_baseline.beta) / tilt_range);
	};

	/*
		iPhones and iPads only ask for the tilt right after a tap, so every tap tries it until the tilt
		arrives. The browser remembers the answer, so nobody is asked twice.
	*/
	#handle_tap = () => {
		// On Android it's there without asking
		if (this.#tilt_baseline !== null) return;

		// Rejected when the click came from a script instead of a finger
		window.DeviceOrientationEvent?.requestPermission?.().catch(() => {});
	};


	//// Drawing

	#draw_scene(time_s, delta_s) {
		if (this.#view_width === 0 || this.#view_height === 0) return;

		const palette = this.#current_palette();

		this.#draw_sky(palette);
		this.#draw_glow(palette);
		this.#draw_stars(time_s, delta_s, palette);

		if (!this.#reduce_motion) this.#update_shooting_stars(time_s, delta_s, palette);

		this.#draw_sun(palette);
		this.#draw_clouds(delta_s, palette);

		for (const [index, layer] of Desert.#dune_layers.entries())
			this.#draw_dune(layer, palette.dunes[index]);

		this.#sync_footer_element(palette);
	}

	// Blends every color of the two themes. Cached, so it's only rebuilt while a transition runs.
	#current_palette() {
		if (this.#palette_day_amount === this.#day_amount) return this.#palette;

		const mix_color = Desert.#mix_color;
		const night = this.#night_theme;
		const day = Desert.#day_theme;
		const amount = Desert.#ease_in_out(this.#day_amount);
		const dunes = [];

		for (const [index, night_dune] of night.dunes.entries()) {
			const day_dune = day.dunes[index];

			dunes.push({
				color: mix_color(night_dune.color, day_dune.color, amount),
				rim: mix_color(night_dune.rim, day_dune.rim, amount)
			});
		}

		this.#palette = {
			amount: amount,
			sky_top: mix_color(night.sky_top, day.sky_top, amount),
			sky_middle: mix_color(night.sky_middle, day.sky_middle, amount),
			sky_bottom: mix_color(night.sky_bottom, day.sky_bottom, amount),
			glow: mix_color(night.glow, day.glow, amount),
			dunes: dunes
		};

		this.#palette_day_amount = this.#day_amount;
		this.#sky_gradient = null;
		this.#glow_gradient = null;

		return this.#palette;
	}

	#draw_sky(palette) {
		const context = this.#sky_context;
		const to_css = Desert.#to_css;

		if (!this.#sky_gradient) {
			this.#sky_gradient = context.createLinearGradient(0, 0, 0, this.#view_height);
			this.#sky_gradient.addColorStop(0, to_css(palette.sky_top));
			this.#sky_gradient.addColorStop(0.5, to_css(palette.sky_middle));
			this.#sky_gradient.addColorStop(1, to_css(palette.sky_bottom));
		}

		context.fillStyle = this.#sky_gradient;
		context.fillRect(0, 0, this.#view_width, this.#view_height);
	}

	#draw_glow(palette) {
		const context = this.#sky_context;
		const to_css = Desert.#to_css;
		const glow_parallax = Desert.#glow_parallax;
		const radius_x = this.#view_width * 0.9;
		const radius_y = this.#view_height * 0.4;
		const center_x = this.#view_width / 2 - this.#pointer_x * glow_parallax;
		const center_y = this.#view_height * 0.88 - this.#pointer_y * glow_parallax * Desert.#vertical_ratio;

		// Built around the origin, so it can be reused wherever the glow moves
		if (!this.#glow_gradient) {
			this.#glow_gradient = context.createRadialGradient(0, 0, 0, 0, 0, radius_x);
			this.#glow_gradient.addColorStop(0, to_css(palette.glow));
			this.#glow_gradient.addColorStop(0.7, to_css(palette.glow, 0));
		}

		context.save();
		context.translate(center_x, center_y);

		// Squash a circular gradient into an ellipse
		context.scale(1, radius_y / radius_x);
		context.fillStyle = this.#glow_gradient;
		context.fillRect(-radius_x, -radius_x, radius_x * 2, radius_x * 2);
		context.restore();
	}

	/*
		Sun: a flat disk (no halo) resting on the far dune, partly hidden behind it.
		It's drawn before the dunes, so the dune simply covers its lower part.
		Switching to dark mode sinks it the rest of the way, which reads as a sunset.
	*/
	#draw_sun(palette) {
		if (palette.amount <= 0) return;

		const context = this.#sky_context;
		const sun_parallax = Desert.#sun_parallax;
		const radius = Math.min(120, Math.max(40, Math.min(this.#view_width, this.#view_height) * 0.15));
		const center_x = this.#view_width * 0.78 - this.#pointer_x * sun_parallax;
		const crest_y = this.#dune_crest_y(Desert.#dune_layers[0], center_x);

		// E.g. 65% visible means the center sits 0.3 radius above the crest
		const resting_y = crest_y - radius * (2 * Desert.#sun_visible - 1);

		// Fully below the crest (plus a margin for parallax)
		const hidden_y = crest_y + radius * 1.2;
		const parallax_y = this.#pointer_y * sun_parallax * Desert.#vertical_ratio;
		const center_y = hidden_y + (resting_y - hidden_y) * palette.amount - parallax_y;

		// Same blend value as the rest of the scene: peach when up, red as it sets
		const color = Desert.#mix_color(Desert.#sun_set_color, Desert.#sun_day_color, palette.amount);

		context.fillStyle = Desert.#to_css(color);
		context.beginPath();
		context.arc(center_x, center_y, radius, 0, Math.PI * 2);
		context.fill();
	}


	//// Stars

	#create_star() {
		const random_between = Desert.#random_between;
		const parallax_min = Desert.#star_parallax_min;
		const parallax_max = Desert.#star_parallax_max;

		let radius = random_between(0.3, 0.9);

		if (Math.random() > 0.9) radius = random_between(0.9, 1.6);

		const tint_roll = Math.random();
		let color = [255, 255, 255, 1];

		if (tint_roll > 0.8) color = [190, 210, 255, 1];
		else if (tint_roll > 0.72) color = [255, 236, 210, 1];

		return {
			x: Math.random() * this.#view_width,
			y: Math.pow(Math.random(), 1.4) * this.#view_height * 0.9,
			radius: radius,
			base_alpha: random_between(0.35, 0.9),
			twinkle_speed: random_between(0.4, 1.6),
			phase: Math.random() * Math.PI * 2,
			color: color,

			// Bigger stars read as closer, so they shift more
			parallax: parallax_min + ((radius - 0.3) / 1.3) * (parallax_max - parallax_min)
		};
	}

	// Dims the middle of the sky so text on top stays readable
	#center_fade(x_position, y_position) {
		const dx = (x_position - this.#view_width / 2) / (this.#view_width / 2);
		const dy = (y_position - this.#view_height / 2) / (this.#view_height / 2);
		const distance = Math.sqrt(dx * dx + dy * dy);

		return Math.min(1, Desert.#center_calm + distance * 0.9);
	}

	#draw_stars(time_s, delta_s, palette) {
		const context = this.#sky_context;
		const to_css = Desert.#to_css;
		const vertical_ratio = Desert.#vertical_ratio;
		const night_visibility = 1 - palette.amount;

		for (const star of this.#stars) {
			star.x += delta_s * star.radius * 4;

			if (star.x > this.#view_width + 2) star.x = -2;
			if (night_visibility <= 0) continue;

			const draw_x = star.x - this.#pointer_x * star.parallax;
			const draw_y = star.y - this.#pointer_y * star.parallax * vertical_ratio;
			const twinkle = 0.65 + 0.35 * Math.sin(time_s * star.twinkle_speed + star.phase);
			const alpha = star.base_alpha * twinkle * this.#center_fade(draw_x, draw_y) * night_visibility;

			context.beginPath();
			context.fillStyle = to_css(star.color, alpha);
			context.arc(draw_x, draw_y, star.radius, 0, Math.PI * 2);
			context.fill();

			if (star.radius > 1) {
				context.beginPath();
				context.fillStyle = to_css(star.color, alpha * 0.15);
				context.arc(draw_x, draw_y, star.radius * 3.5, 0, Math.PI * 2);
				context.fill();
			}
		}
	}

	#spawn_shooting_star() {
		const random_between = Desert.#random_between;
		const angle = random_between(0.25, 0.5);
		const speed = random_between(600, 900);
		const direction = Math.random() > 0.5 ? 1 : -1;

		this.#shooting_stars.push({
			x: random_between(this.#view_width * 0.1, this.#view_width * 0.9),
			y: random_between(0, this.#view_height * 0.35),
			vx: Math.cos(angle) * speed * direction,
			vy: Math.sin(angle) * speed,
			life: 0,
			max_life: random_between(0.6, 1.1)
		});
	}

	#update_shooting_stars(time_s, delta_s, palette) {
		const context = this.#sky_context;
		const to_css = Desert.#to_css;
		const meteor_color = Desert.#meteor_color;
		const night_visibility = 1 - palette.amount;

		// Only launch new ones while it's mostly night
		if (time_s > this.#next_shooting_time) {
			if (night_visibility > 0.5) this.#spawn_shooting_star();

			this.#next_shooting_time = time_s + Desert.#random_between(Desert.#shooting_gap_min, Desert.#shooting_gap_max);
		}

		const alive = [];

		for (const meteor of this.#shooting_stars) {
			meteor.life += delta_s;

			if (meteor.life >= meteor.max_life) continue;

			meteor.x += meteor.vx * delta_s;
			meteor.y += meteor.vy * delta_s;
			const alpha = Math.sin(Math.PI * (meteor.life / meteor.max_life)) * 0.85 * night_visibility;
			const tail_x = meteor.x - meteor.vx * 0.09;
			const tail_y = meteor.y - meteor.vy * 0.09;

			const trail = context.createLinearGradient(meteor.x, meteor.y, tail_x, tail_y);
			trail.addColorStop(0, to_css(meteor_color, alpha));
			trail.addColorStop(1, to_css(meteor_color, 0));

			context.beginPath();
			context.strokeStyle = trail;
			context.lineWidth = 1.4;
			context.lineCap = "round";
			context.moveTo(meteor.x, meteor.y);
			context.lineTo(tail_x, tail_y);
			context.stroke();

			alive.push(meteor);
		}

		this.#shooting_stars = alive;
	}


	//// Clouds

	/*
		Clouds (day only): flat, stylized clouds. A long thin base with a flat bottom
		and pointed ends, plus a few rounded bumps on top. Everything below the
		baseline is clipped off, which gives them the clean flat underside.
	*/
	#create_cloud() {
		const random_between = Desert.#random_between;
		const width = random_between(180, 380);
		const bumps = [];
		const bump_count = Math.round(random_between(3, 6));

		// One main bump, a little off-center, with smaller ones around it
		const main_offset = random_between(-0.1, 0.2) * width;
		bumps.push({dx: main_offset, radius: random_between(14, 22)});

		for (let i = 1; i < bump_count; i++)
			bumps.push({dx: main_offset + random_between(-0.3, 0.3) * width, radius: random_between(5, 12)});

		return {
			x: Math.random() * (this.#view_width + width) - width / 2,
			y: random_between(0.12, 0.4) * this.#view_height,
			width: width,
			base_height: random_between(3, 5),
			speed: random_between(3, 7),
			parallax: random_between(Desert.#cloud_parallax_min, Desert.#cloud_parallax_max),
			bumps: bumps
		};
	}

	#draw_cloud(cloud, draw_x, draw_y, alpha) {
		const context = this.#sky_context;
		const left_tip = draw_x - cloud.width / 2;
		const right_tip = draw_x + cloud.width / 2;

		context.save();

		// Keep only what's above the baseline (the margins cover the tallest bumps)
		context.beginPath();
		context.rect(left_tip - 40, draw_y - 200, cloud.width + 80, 200);
		context.clip();
		context.beginPath();

		// Thin lens: flat bottom, gently curved top, pointed ends
		context.moveTo(left_tip, draw_y);
		context.quadraticCurveTo(draw_x, draw_y - cloud.base_height * 2, right_tip, draw_y);
		context.closePath();

		for (const bump of cloud.bumps) {
			const bump_x = draw_x + bump.dx;
			const bump_y = draw_y - bump.radius * 0.35;

			context.moveTo(bump_x + bump.radius, bump_y);
			context.arc(bump_x, bump_y, bump.radius, 0, Math.PI * 2);
		}

		context.fillStyle = Desert.#to_css(Desert.#cloud_color, alpha);
		context.fill();
		context.restore();
	}

	#draw_clouds(delta_s, palette) {
		const vertical_ratio = Desert.#vertical_ratio;

		for (const cloud of this.#clouds) {
			cloud.x += cloud.speed * delta_s;

			if (cloud.x > this.#view_width + cloud.width / 2) {
				cloud.x = -cloud.width / 2;
				cloud.y = Desert.#random_between(0.12, 0.4) * this.#view_height;
			}

			if (palette.amount <= 0) continue;

			const draw_x = cloud.x - this.#pointer_x * cloud.parallax;
			const draw_y = cloud.y - this.#pointer_y * cloud.parallax * vertical_ratio;

			// Solid clouds, only softened a little behind the text
			const alpha = palette.amount * Math.max(0.55, this.#center_fade(draw_x, draw_y));

			this.#draw_cloud(cloud, draw_x, draw_y, alpha);
		}
	}


	//// Dunes

	// Crest height of a layer at a screen x (two blended sine waves), including the layer's parallax shift
	#dune_crest_y(layer, screen_x) {
		const world_x = screen_x + this.#pointer_x * layer.parallax;
		const u = world_x / 1000;
		const wave = 0.65 * Math.sin(u * layer.frequency_1 * Math.PI + layer.phase_1) + 0.35 * Math.sin(u * layer.frequency_2 * Math.PI + layer.phase_2);
		const offset_y = -this.#pointer_y * layer.parallax * Desert.#vertical_ratio;

		return this.#view_height * (layer.base - layer.amplitude * wave) + offset_y;
	}

	#draw_dune(layer, colors) {
		const context = this.#sky_context;
		const step = Desert.#dune_step;

		context.beginPath();
		context.moveTo(0, this.#dune_crest_y(layer, 0));

		for (let x_position = step; x_position <= this.#view_width + step; x_position += step)
			context.lineTo(x_position, this.#dune_crest_y(layer, x_position));

		if (colors.rim[3] > 0) {
			context.strokeStyle = Desert.#to_css(colors.rim);
			context.lineWidth = 1;
			context.stroke();
		}

		context.lineTo(this.#view_width + step, this.#view_height);
		context.lineTo(0, this.#view_height);
		context.closePath();
		context.fillStyle = Desert.#to_css(colors.color);
		context.fill();
	}


	//// Footer element

	// Its background tracks the nearest dune's color, including mid-transition
	#sync_footer_element(palette) {
		if (!this.#footer_element) return;

		const nearest = palette.dunes[palette.dunes.length - 1].color;
		const css_color = `rgb(${Math.round(nearest[0])}, ${Math.round(nearest[1])}, ${Math.round(nearest[2])})`;

		/*
			Compared with the live value, so it re-applies if something else changed it
			(e.g. an older background restoring the footer as it's removed)
		*/
		if (this.#footer_element.style.backgroundColor === css_color) return;

		this.#footer_element.style.backgroundColor = css_color;
	}
}

customElements.define("x-background-desert", Desert);

window.x["Desert"] = Desert;

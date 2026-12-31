/*
	<x-background-desert-snow>: snowy night in dark mode, pale winter day in light mode.
	The pointer stirs the air, so flakes swirl in its wake. Snow piles up on the elements you choose, like
	the footer or a row of buttons, where gusts blow powder off it. Below them it doesn't snow. Pushed slowly
	the snow rolls into a snowball, swept fast it sprays. When a phone is tilted to the side the snowfall leans,
	and a little further the snow slides off.

	Usage:
		import Desert_Snow from "/JavaScript/libs/XE/Backgrounds/Desert_Snow.js";

		Desert_Snow.build({
			"parent_element": "container.page_home",
			"pile_elements": ["div#root > footer", "nav#main_nav > button"]
		});

	build() puts the element at the start of parent_element and returns it.

	It fills its parent element and sits behind the parent's content. For that it puts an inline
	position: relative and isolation: isolate on the parent and keeps them there, see #set_up_parent().

	Options:
		parent_element: the element (or selector) to put the scene in. Required.
		pile_elements: an array of selectors (or elements). Every element they match gets a pile of snow on its
		top edge, so "nav#main_nav > button" puts one on each button. None by default.
		The elements are only measured, never changed, and stay clickable. They can join or leave the page later.
		No flakes fall below them, so an element as wide as the page keeps the snow off everything below it.
		The snow starts as a thin layer and grows with every flake that lands, up to #pile_depth on a wide
		element. It covers what's right above the element.
		The snow is drawn right above the parent's content. Elements inside the fixed header or the menu
		are above that, so they don't show any.
		While the pointer is near the snow, the parent's cursor is an open hand.

	Lifecycle: it starts when added to the DOM and cleans up when removed (loop, observers, listeners),
	so there's nothing to destroy. Moving it to another parent is fine.

	Color mode: read from window.x.Color_Mode when it's added, then follows the
	"x.event.Color_Mode" window event. The night palette follows Core.css's --color-brand-hue.

	Phone tilt works by itself on Android. iPhones only pass it on after the user has allowed it, and only ask
	right after a tap, so there the first tap on the page brings up the question. Safari and Chrome only have
	it on https pages.

	How the air works:
		It's a coarse grid of wind speeds covering the scene, a small version of how games simulate smoke.
		Every frame, #move_air() does three things:
		- Carry: moving air takes its own motion along, so a wake travels instead of staying where it was made.
		- Even out: air can't pile up, so what is pushed forward flows back around the sides. That makes the swirls.
		- Fade: the wind calms down.
		The pointer only adds wind around itself. Flakes never look at the pointer, just at the wind where they are.

	How the tilt works:
		- #handle_tilt() works out how far the phone's right side is lower than its left one. #follow_tilt() takes off
			what's just the way somebody holds their phone.
		- The snowfall leans twice as far as the phone, so it shows from a few degrees on.
		- Snowballs roll from #ball_tilt on.
		- A pile sticks to its element up to #slip_angle. Then all of it slides to the lower side, faster and faster,
			see #slip_pile(). What gets past the end of the element breaks off and falls. Tilted that far, the
			element stays bare. Once the phone is level again, the flakes build a new pile.

	How a pile works:
		It's a height map: one snow depth for every few pixels of the element's top edge.
		- A flake ends at the first element it lands on and adds a small bump to settled there. The deeper the snow,
			the smaller the bump. What's below that element still gets a part of it, as if the wind blew some in.
		- The snow on an element below another one only gets as high as fits in between, see #headroom().
		- #slide_snow() moves snow downhill where the slope is too steep.
		- heights is what gets drawn. It eases toward settled, so bumps grow instead of popping in.
		- The pointer is a circle that carves both. In deep snow what's above the circle breaks off in a slope.
			Part of what it removes flies off: clumps, which fall and add a little snow back where they land, and
			powder, which floats on the wind and fades.
		- A narrow element, like a button, gets a smaller pile: scale says how small. The pointer's circle is
			the same everywhere.

	How a snowball works:
		- Slow sideways pushes collect loose snow at the pointer. Once there's enough, it becomes a ball.
		- The pointer pushes a ball as soon as it touches it, and only then. #push_ball() takes the ball to its
			place right in front of the pointer. When the pointer turns around, lifts off or gets too far ahead,
			the ball rolls out by itself.
		- It's a circle lying on the height map. #find_footing() finds how low it can lie and where it touches:
			touching the snow with its left side means that the ground rises there, so it rolls to the right.
		- It takes a thin layer of the snow it rolls over along. That adds to its area, not to its radius,
			so a large ball grows slower than a small one.
		- It rolls on top of the snow. #plow_snow() clears what it can't climb. If the pointer is deep in the
			snow, that's how it pushes the ball through.
		- Two balls that meet push each other. A much smaller one becomes part of the larger one.
		- One that lies still for a while breaks: clumps fly off both sides and the rest sinks into a wide pile.
			The larger it is for its pile, the sooner that happens.
		- It rolls over gaps that are smaller than itself, like those between buttons. Past the end of a pile it
			falls onto the next one below, where it bursts if it fell far, or off the page.
*/

export default class Desert_Snow extends HTMLElement {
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

	// Tilt, on phones
	static #tilt_max = 40; // degrees, turning the phone further changes nothing
	static #tilt_ease = 6; // how quickly the scene follows the phone
	static #grip_max = 10; // degrees off level that count as just how somebody holds their phone
	static #grip_seconds = 60; // how long the scene takes to get used to a new grip
	static #flake_lean = 2; // degrees the snowfall leans for every degree of tilt
	static #flake_lean_max = 50; // degrees
	static #slip_angle = 14; // degrees of tilt where a pile lets go of its element
	static #slip_stop_angle = 7; // degrees where a sliding pile gets stuck again
	static #slip_speed_max = 600; // pixels per second
	static #slip_stretch = 0.6; // how much faster the front of a sliding pile is than its back, so it gets thinner
	static #slip_area_per_clump = 90; // square pixels of snow that break off as one clump at the element's end
	static #tilt_pull = 1400; // pixels per second squared, what pulls piles and snowballs if the phone stands on its side

	// Piles
	static #column_width = 4; // pixels between height map entries, roughly
	static #pile_depth = 110; // pixels, the deepest the snow gets
	static #full_pile_width = 650; // pixels, narrower elements get smaller piles
	static #start_fill = 0.03; // how full a pile is at the start (0–1), the flakes add the rest
	static #still_fill = 0.4; // how full it is with reduced motion, where it can't grow
	static #flake_deposit = 2; // height of the bump one flake adds to bare ground
	static #flake_deposit_reach = 75; // pixels to each side
	static #sheltered_share = 0.3; // share of that bump for an element below the one the flake landed on (0–1)
	static #max_slope = 0.65; // height difference per pixel before the snow slides
	static #settle_ease = 3; // how quickly the drawn pile catches up
	static #pile_fade_seconds = 0.5; // how long the snow takes to fade in when an element shows up
	static #pile_overhang = 3; // pixels past the element's sides
	static #pile_corner = 20; // pixels, how wide the rounded ends of a pile are at least
	static #deep_corner = 0.8; // and at least this share of the depth
	static #pile_lip = 9; // room for the snow hanging over the element's edge
	static #pile_shade = 0.6; // the lower part of a pile that gets darker, as a share of its height
	static #pile_headroom = 200; // room above the highest element for its pile, snowballs and flying clumps
	static #window_margin = 128; // pixels above and below the window that are ready before they scroll into view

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
	static #pointer_gap_ms = 100; // after this long, the next event starts a new movement
	static #hand_radius = 12; // pixels around the pointer, what this circle touches gets swept or pushed
	static #hand_reach = 20; // pixels above the snow where the cursor becomes a hand
	static #sweep_leftover = 1; // pixels of snow that stick to the element
	static #break_slope = 0.8; // height per pixel, how steep snow is where it breaks off above the pointer or a ball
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
	static #ball_width_share = 0.1; // of the pile's width, the largest radius on a narrow pile
	static #ball_layer = 2.8; // pixels, however deep the snow is, a ball only takes this much of it along
	static #ball_gain = 1.6; // how much it grows for every pixel it takes, above 1 so thin snow is worth rolling too
	static #push_gap = 3; // pixels between the pointer and the ball it pushes
	static #push_lag = 0.08; // seconds a ball takes to follow the pointer
	static #push_speed = 1000; // pixels per second, the fastest the pointer gets a ball to roll
	static #push_reach = 100; // pixels the pointer can get ahead of the ball before it loses it
	static #push_turn = 4; // pixels back that count as turning around, less is just an unsteady hand
	static #ball_roll_seconds = 0.7; // how long a ball keeps rolling without the pointer
	static #ball_slope_pull = 500; // pixels per second squared, downhill
	static #ball_tilt = 4; // degrees of tilt that are enough to set a resting ball rolling
	static #ball_climb = 0.1; // pixels up for every pixel it rolls through deep snow by itself
	static #push_climb = 0.5; // pixels up or down for every pixel the pointer pushes it
	static #push_sight = 40; // pixels in front of a pushed ball where the snow says how deep the pointer is in it
	static #ball_burst_speed = 350; // pixels per second, a ball that falls faster than this bursts when it lands
	static #ball_burst_area = 60; // pixels of a bursting ball that become one clump
	static #ball_merge_ratio = 0.5; // a ball with less than this share of another one's radius becomes part of it
	static #ball_rest_seconds = 2.5; // how long the largest ball on a pile lies still before it breaks, smaller ones hold longer
	static #ball_sink_ease = 10; // how quickly a broken ball sinks into the pile
	static #ball_pile_reach = 3.5; // how far the pile it leaves reaches to each side, in radii of the ball

	static #mode_transition_seconds = 1.6;
	static #max_pixel_ratio = 2; // caps canvas resolution on very dense screens
	static #resize_debounce_ms = 150;
	static #fallback_brand_hue = 225; // used if --color-brand-hue is missing

	// Dunes, far to near, with the same shapes as in Desert.js. base and amplitude are fractions of the parent's height.
	static #dune_layers = [
		{base: 0.85, amplitude: 0.035, frequency_1: 2.1, frequency_2: 5.3, phase_1: 0.4, phase_2: 1.7, parallax: 8, color: "dune_far", rim: "rim_far"},
		{base: 0.905, amplitude: 0.028, frequency_1: 1.6, frequency_2: 4.1, phase_1: 2.2, phase_2: 0.3, parallax: 18, color: "dune_middle", rim: "rim_middle"},
		{base: 0.96, amplitude: 0.02, frequency_1: 2.7, frequency_2: 6.2, phase_1: 1.1, phase_2: 2.9, parallax: 32, color: "dune_near"}
	];
	static #dune_step = 8; // pixels between dune outline points
	static #vertical_ratio = 0.4; // how far the dunes shift vertically, relative to horizontally
	static #parallax_ease = 2.5; // how quickly they catch up to the pointer

	// Night takes its hue from Core.css, so it's stored as [saturation %, lightness %, alpha]
	static #night_theme_hsl = {
		sky_top: [20, 7.5, 1],
		sky_bottom: [22, 17, 1],
		dune_far: [22, 27, 1],
		dune_middle: [22, 22, 1],
		dune_near: [22, 17, 1],
		rim_far: [40, 80, 0.3],
		rim_middle: [40, 80, 0.14],
		flake: [35, 92, 1],
		snow: [30, 91, 1],
		snow_shade: [24, 74, 1]
	};

	// Day is independent of the brand. The sky stays blue enough for white flakes to show.
	static #day_theme = {
		sky_top: [150, 183, 219, 1],
		sky_bottom: [214, 227, 241, 1],
		dune_far: [232, 240, 249, 1],
		dune_middle: [210, 224, 240, 1],
		dune_near: [186, 206, 229, 1],
		rim_far: [255, 255, 255, 0.7],
		rim_middle: [255, 255, 255, 0.4],
		flake: [255, 255, 255, 1],
		snow: [255, 255, 255, 1],
		snow_shade: [216, 228, 243, 1]
	};


	//// Static initialization blocks

	static {
		// !important: page CSS aimed at the parent's children would otherwise win over :host
		Desert_Snow.#template.innerHTML = `
			<style>
				:host { display: contents !important; }

				canvas {
					position: absolute;
					display: block;
					pointer-events: none;
					/* Otherwise the browser holds on to a canvas instead of the text when something above the window grows */
					overflow-anchor: none;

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

	static build({
		parent_element,
		pile_elements = []
	}) {
		const parent = Desert_Snow.#resolve_element(parent_element);

		if (!parent)
			throw new Error(`Desert_Snow: parent_element "${parent_element}" matches no element.`);

		const element = document.createElement("x-background-desert-snow");

		element.options = {pile_elements: pile_elements};
		parent.prepend(element);

		return element;
	}


	/////////// Helpers

	static #resolve_element(element_or_selector) {
		return typeof element_or_selector === "string" ? document.querySelector(element_or_selector) : element_or_selector;
	}

	// Every element that the selectors match, each one once. A single one works without the array too.
	static #resolve_elements(elements_or_selectors) {
		const entries = Array.isArray(elements_or_selectors) ? elements_or_selectors : [elements_or_selectors];
		const elements = new Set();

		for (const entry of entries)
			for (const element of typeof entry === "string" ? document.querySelectorAll(entry) : [entry])
				if (element) elements.add(element);

		return elements;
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
		const hue = Number.isNaN(css_hue) ? Desert_Snow.#fallback_brand_hue : css_hue;
		const theme = {};
		for (const [name, entry] of Object.entries(Desert_Snow.#night_theme_hsl))
			theme[name] = Desert_Snow.#hsl_to_rgb(hue, entry[0], entry[1], entry[2]);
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

	/*
		How far in from its side a rounded element is almost as high as in its middle. Snow that starts farther out
		would float in the air. css_radius is a computed one, like "5px" or "50%".
	*/
	static #corner_inset(css_radius, rect) {
		const drop = 2;
		const wanted_radius = css_radius.includes('%') ? rect.width * parseFloat(css_radius) / 100 : parseFloat(css_radius);
		const radius = Math.min(wanted_radius, rect.width / 2, rect.height / 2);

		return radius > drop ? radius - Math.sqrt(drop * (2 * radius - drop)) : 0;
	}

	// Pixels per second squared. The air slows small pieces down more than large ones.
	static #fall_gravity(radius) {
		return Math.min(1600, 200 + radius * 90);
	}

	// Of the snow in the way, only a thin layer sticks to a ball. distance is how far the snow was pushed.
	static #sticking_area(taken_area, distance) {
		return Math.min(taken_area * Desert_Snow.#ball_gain, Math.abs(distance) * Desert_Snow.#ball_layer);
	}

	// What every flake, clump and grain looks like: two lobes of different size
	static #create_chip(radius) {
		return {
			radius: radius,
			angle: Math.random() * Math.PI * 2,
			spin: Desert_Snow.#random_between(-1.5, 1.5),
			lobe_angle: Desert_Snow.#random_between(0.4, 1.4),
			lobe_radius: radius * Desert_Snow.#random_between(0.5, 0.75)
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

	#is_scene_drawn = false;
	// The dunes' parallax, from -1 to 1. It eases toward the pointer's place in the scene, 0 is the middle.
	#shift_x = 0;
	#shift_y = 0;

	#view_width = 0;
	#view_height = 0;
	#pixel_ratio = 0;
	#parent_left = 0;
	#parent_top = 0;

	#flakes = [];
	#clumps = [];
	#powder = [];
	#balls = [];
	// Snow the pointer has pushed together but that isn't enough for a ball yet, as an area in pixels
	#loose_snow = 0;
	/*
		The ball that the pointer pushes: { ball, side, x, lead }, null while there's none. side is 1 for a push to the
		right and -1 for one to the left, x is how far the pointer got that way. lead is how far the ball should be in
		front of it, see #push_ball().
	*/
	#push = null;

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
		Element → its pile, see #create_pile(). #piles are the ones whose element is showing, updated every frame.
		Like everything in the scene they're placed relative to the parent, with y pointing down.
	*/
	#pile_by_element = new Map();
	#piles = [];
	// Where they were when #update_shelter() last ran
	#pile_layout = '';
	// Where the piles' canvas is: { left, top, width, height }
	#pile_area = null;
	// What falls below this has left the page
	#floor_y = 0;

	// Seconds until the next gust. Below zero while one is blowing.
	#gust_countdown = 1;
	// Where it blows: { pile, x }
	#gust_spot = null;

	// { x, y, time }, relative to the parent. null while there's none, e.g. outside the window.
	#pointer = null;
	// { client_x, client_y, time } of the latest event, until the loop gets to it
	#next_pointer = null;
	#hand_shown = false;
	#parent_cursor = '';

	// Degrees, above 0 when the phone's right side is the lower one. null until its sensor says something.
	#phone_tilt = null;
	// The part of it that's just how the phone is held
	#grip_tilt = null;
	// The rest: how far the scene is tilted
	#tilt = 0;
	// The share of gravity that pulls to the right because of that, from -1 to 1
	#side_pull = 0;
	// How far the snowfall leans to the right, in radians
	#lean = 0;

	#time = 0;
	#last_time = 0;
	#frame_id = null;
	// What the picture was last drawn for, with reduced motion
	#still_state = '';
	#resize_timer = null;
	#resize_observer = null;
	#intersection_observer = null;
	#parent_observer = null;
	#page_observer = null;
	// What the intersection observer sees on the screen
	#visible_elements = new Set();
	#abort_controller = null;


	/////////// APIs

	constructor() {
		super();

		const shadow = this.attachShadow({mode: "closed"});
		shadow.append(Desert_Snow.#template.content.cloneNode(true));
		this.#scene_context = shadow.querySelector("canvas.scene").getContext("2d");
		this.#flakes_context = shadow.querySelector("canvas.flakes").getContext("2d");
		this.#pile_context = shadow.querySelector("canvas.pile").getContext("2d");

		this.#reduce_motion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

		// The parent may change size without the window resizing, so observe the parent itself
		this.#resize_observer = new ResizeObserver(this.#handle_resize);
		// A class or inline style change on the parent can change its position, so re-check then
		this.#parent_observer = new MutationObserver(() => this.#set_up_parent());
		// Elements that match can join or leave the page at any time
		this.#page_observer = new MutationObserver(() => this.#collect_piles());
		// The margin is for the snow above an element that isn't in view itself
		this.#intersection_observer = new IntersectionObserver(this.#handle_intersection, {rootMargin: `${Desert_Snow.#window_margin}px`});
	}

	get options() {
		return this.#options;
	}

	set options(value) {
		this.#options = value && typeof value === "object" ? value : {};
		if (this.#parent_element) this.#collect_piles();
	}

	// Also runs when the element is moved, so everything here is undone in disconnectedCallback
	connectedCallback() {
		this.#parent_element = this.parentElement;
		if (!this.#parent_element) return;

		this.setAttribute("aria-hidden", "true");
		this.#abort_controller = new AbortController();

		// Read on every connect: Core.css and the app's color mode are ready by now
		this.#night_theme = Desert_Snow.#build_night_theme();
		this.#day_target = Desert_Snow.#read_day_target();
		this.#day_amount = this.#day_target;
		this.#palette_day_amount = null;
		this.#still_state = '';

		this.#set_up_parent();
		this.#resize_scene();
		this.#collect_piles();
		this.#start_listening();

		this.#start_loop();
	}

	disconnectedCallback() {
		if (!this.#parent_element) return;

		this.#stop_loop();
		clearTimeout(this.#resize_timer);
		this.#abort_controller.abort();
		this.#resize_observer.disconnect();
		this.#parent_observer.disconnect();
		this.#page_observer.disconnect();
		this.#intersection_observer.disconnect();
		this.#visible_elements.clear();

		// Without a pointer this gives the parent its own cursor back
		this.#handle_pointer_leave();
		this.#update_cursor();

		// The parent's positioning stays on purpose, see #set_up_parent()
		this.#parent_element = null;
		this.#pile_by_element.clear();
		this.#piles = [];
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

	// Runs again whenever the page changes. Elements that still match keep their snow.
	#collect_piles() {
		const elements = Desert_Snow.#resolve_elements(this.#options["pile_elements"]);

		for (const element of this.#pile_by_element.keys()) {
			if (elements.has(element)) continue;

			this.#pile_by_element.delete(element);
			this.#intersection_observer.unobserve(element);
			this.#visible_elements.delete(element);
		}

		for (const element of elements) {
			if (this.#pile_by_element.has(element)) continue;

			this.#pile_by_element.set(element, this.#create_pile(element));
			this.#intersection_observer.observe(element);
		}
	}

	#start_listening() {
		const signal = this.#abort_controller.signal;

		this.#resize_observer.observe(this.#parent_element);
		this.#parent_observer.observe(this.#parent_element, { attributes: true, attributeFilter: ["class", "style"] });
		this.#page_observer.observe(document.body, {childList: true, subtree: true});
		// Observe a canvas: an element with display: contents has no box to intersect
		this.#intersection_observer.observe(this.#flakes_context.canvas);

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
		// Stays silent on iPhones until the user has allowed it, see #handle_tap()
		window.addEventListener("deviceorientation", this.#handle_tilt, {signal});

		/*
			Touch screens only. On the document, because iPhones don't tell the window about taps on an empty part
			of the page. In the capture phase, because x-link and others stop their clicks on the way up.
		*/
		if (window.matchMedia("(pointer: coarse)").matches)
			document.addEventListener("click", this.#handle_tap, {signal, capture: true});
	}

	//// Sizing

	// Canvases are sized to the parent, not the window
	#resize_scene() {
		const pixel_ratio = Math.min(window.devicePixelRatio || 1, Desert_Snow.#max_pixel_ratio);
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
		Desert_Snow.#size_canvas(this.#scene_context, view_width, view_height, pixel_ratio);
		Desert_Snow.#size_canvas(this.#flakes_context, view_width, view_height, pixel_ratio);
		// Makes the next #place_pile_canvas() size that one again too
		this.#pile_area = null;
		// Setting a canvas's size clears it
		this.#is_scene_drawn = false;

		const flake_count = Math.min(Desert_Snow.#max_flakes, Math.round(view_width * view_height / Desert_Snow.#pixels_per_flake));
		this.#flakes.length = Math.min(this.#flakes.length, flake_count);
		while (this.#flakes.length < flake_count) this.#flakes.push(this.#create_flake());

		this.#build_air();
	}

	/*
		Runs every frame, because the elements move whenever something around them changes size.
		Reading positions is cheap here: nothing in the loop changes the layout, except where the piles' canvas is.
	*/
	#update_piles() {
		const parent_rect = this.#parent_element.getBoundingClientRect();
		// The canvases start inside the parent's border
		this.#parent_left = parent_rect.left + this.#parent_element.clientLeft;
		this.#parent_top = parent_rect.top + this.#parent_element.clientTop;

		this.#piles = [];
		for (const pile of this.#pile_by_element.values())
			if (this.#update_pile(pile)) this.#piles.push(pile);
			else pile.opacity = 0;

		this.#place_pile_canvas();

		// Rounded, because scrolling changes the last digits
		const layout = [this.#view_width, this.#view_height];
		for (const pile of this.#piles) layout.push(Math.round(pile.x), Math.round(pile.y), Math.round(pile.width));
		const pile_layout = layout.join();
		if (pile_layout === this.#pile_layout) return;

		this.#pile_layout = pile_layout;
		this.#update_shelter();
	}

	/*
		A flake ends at the first element it lands on, so it doesn't snow below that. The flakes that are already
		there when an element shows up or moves have to go too. This also works out how much room there is for the
		snow between two elements.
	*/
	#update_shelter() {
		for (const flake of this.#flakes) {
			// With reduced motion none come in from the top, so the ones that aren't below an element any more come back
			const was_gone = flake.has_landed && !this.#reduce_motion;
			flake.has_landed = was_gone || this.#is_sheltered(flake.x, flake.y);
		}

		for (const pile of this.#piles)
			for (let i = 0; i < pile.heights.length; i++)
				pile.headrooms[i] = this.#headroom(pile.x + i * pile.column_width, pile.y);
	}

	// Whether an element with a pile is in the way of a flake that falls to this point
	#is_sheltered(x, y) {
		const slope = Math.tan(this.#lean);
		for (const pile of this.#piles) {
			if (y <= pile.y) continue;

			// Where the flake was at the height of the element's top edge, and at that of its lower end
			const upper_x = x - (y - pile.y) * slope;
			const lower_x = x - Math.max(0, y - pile.bottom) * slope;

			// An element that touches the page's edge goes on beyond it
			const start_x = pile.round_left ? pile.x : -Infinity;
			const end_x = pile.round_right ? pile.x + pile.width : Infinity;
			if (Math.max(upper_x, lower_x) > start_x && Math.min(upper_x, lower_x) < end_x) return true;
		}

		return false;
	}

	// How high the snow can get before it reaches the lower end of an element with a pile that's above it
	#headroom(x, y) {
		let headroom = Infinity;
		for (const pile of this.#piles) {
			if (pile.bottom > y + 1) continue;

			// Beside that element it slopes up. Not right away, so it doesn't fill the gaps in a row of buttons.
			const distance = Math.max(0, pile.x - x - 20, x - pile.x - pile.width - 20);
			headroom = Math.min(headroom, (y - pile.bottom) * 0.8 + distance * Desert_Snow.#max_slope);
		}

		return Math.max(Desert_Snow.#sweep_leftover, headroom);
	}

	// Returns false if the element can't be seen: hidden, not faded in yet or beside the page
	#update_pile(pile) {
		if (!pile.element.checkVisibility({opacityProperty: true, visibilityProperty: true})) return false;

		const page_width = document.documentElement.clientWidth;
		const rect = pile.element.getBoundingClientRect();
		if (rect.width === 0 || rect.right <= 0 || rect.left >= page_width) return false;

		// Where the element touches the page's edge the snow runs off it. Elsewhere it ends in a rounded corner.
		const round_left = rect.left >= Desert_Snow.#pile_overhang;
		const round_right = rect.right <= page_width - Desert_Snow.#pile_overhang;
		const shape = [Math.round(rect.width), Math.round(rect.height), round_left, round_right].join();
		if (shape !== pile.shape) {
			pile.shape = shape;
			this.#shape_pile(pile, rect, round_left, round_right);
		}

		const x = rect.left - this.#parent_left + pile.start;
		const y = rect.top - this.#parent_top;

		// Snowballs move along with the element
		for (const ball of this.#balls) {
			if (ball.pile !== pile) continue;

			ball.x += x - pile.x;
			ball.y += y - pile.y;
		}

		pile.x = x;
		pile.y = y;
		pile.bottom = y + Math.max(Desert_Snow.#pile_lip, rect.height);

		return true;
	}

	#shape_pile(pile, rect, round_left, round_right) {
		const style = getComputedStyle(pile.element);
		const previous_scale = pile.scale;
		pile.round_left = round_left;
		pile.round_right = round_right;
		// The square root keeps the snow on a button from getting too thin to see
		pile.scale = Math.min(1, Math.sqrt(rect.width / Desert_Snow.#full_pile_width));

		const overhang = Desert_Snow.#pile_overhang * pile.scale;
		pile.start = round_left ? Desert_Snow.#corner_inset(style.borderTopLeftRadius, rect) - overhang : 0;
		const end = rect.width - (round_right ? Desert_Snow.#corner_inset(style.borderTopRightRadius, rect) - overhang : 0);
		pile.width = end - pile.start;
		pile.ball_radius_max = Math.min(Desert_Snow.#ball_radius_max, pile.width * Desert_Snow.#ball_width_share);

		this.#build_height_map(pile, Math.min(1, pile.scale / previous_scale));
		// Makes #update_piles() work out its headrooms again
		this.#pile_layout = '';
	}

	/*
		As wide as the page, from above the highest element down to the floor, so a snowball can roll off one
		element and fall onto another. On a long page it only covers the part around the window and follows it.
		Never lower than the parent or the lowest element, so it can't make the page longer.
	*/
	#place_pile_canvas() {
		const style = this.#pile_context.canvas.style;
		if (this.#piles.length === 0) {
			this.#pile_area = null;
			style.display = "none";
			return;
		}

		let highest_y = Infinity;
		this.#floor_y = this.#view_height;
		for (const pile of this.#piles) {
			highest_y = Math.min(highest_y, pile.y);
			this.#floor_y = Math.max(this.#floor_y, pile.bottom);
		}

		const full_top = Math.floor(highest_y - Desert_Snow.#pile_headroom);
		const full_height = Math.floor(this.#floor_y) - full_top;
		// It follows in steps of one margin, so there's always at least one ready on both sides
		const margin = Desert_Snow.#window_margin;
		const window_top = (Math.floor(-this.#parent_top / margin) - 1) * margin;
		const left = -this.#parent_left;
		const width = document.documentElement.clientWidth;
		const height = Math.min(full_height, window.innerHeight + margin * 3);
		const top = Desert_Snow.#clamp(window_top, full_top, full_top + full_height - height);

		const previous = this.#pile_area;
		this.#pile_area = {left: left, top: top, width: width, height: height};

		if (previous?.left !== left || previous.top !== top) {
			style.display = '';
			style.left = `${left}px`;
			style.top = `${top}px`;
		}

		if (previous?.width !== width || previous.height !== height) {
			style.width = `${width}px`;
			style.height = `${height}px`;
			Desert_Snow.#size_canvas(this.#pile_context, width, height, this.#pixel_ratio);
		}
	}

	/*
		Keeps the snow that's already there, stretched to the new width. Snow that's too high for an element that
		got narrower gets lower too: shrink says how much (0–1).
	*/
	#build_height_map(pile, shrink) {
		// Enough for both ends and something in between
		const column_count = Math.max(4, Math.round(pile.width / Desert_Snow.#column_width) + 1);
		const start_fill = this.#reduce_motion ? Desert_Snow.#still_fill : Desert_Snow.#start_fill;
		const phases = pile.phases;
		const previous = pile.settled;

		pile.column_width = pile.width / (column_count - 1);
		pile.settled = [];
		pile.depth_limits = [];
		pile.headrooms = [];
		pile.edge_distances = [];

		for (let i = 0; i < column_count; i++) {
			const x = i * pile.column_width;

			// Slow waves, so a full pile still rolls like a drift
			const wave = 0.74 + 0.17 * Math.sin(x / 150 + phases[0]) + 0.09 * Math.sin(x / 53 + phases[1]);
			const depth_limit = Desert_Snow.#pile_depth * pile.scale * wave;
			pile.depth_limits.push(depth_limit);
			pile.headrooms.push(Infinity);

			if (previous.length > 0) {
				const height = previous[Math.round(i / (column_count - 1) * (previous.length - 1))];
				pile.settled.push(Math.min(height, Math.max(depth_limit, height * shrink)));
			} else pile.settled.push(depth_limit * start_fill);

			let edge_distance = Infinity;
			if (pile.round_left) edge_distance = Math.min(edge_distance, x);
			if (pile.round_right) edge_distance = Math.min(edge_distance, Math.max(0, pile.width - x));
			pile.edge_distances.push(edge_distance);
		}

		pile.heights = pile.settled.slice();
	}

	//// Loop

	#start_loop() {
		if (this.#frame_id !== null || !this.#parent_element) return;
		// The first frame after a pause shouldn't see the paused time as a jump
		this.#last_time = 0;
		this.#frame_id = requestAnimationFrame(this.#reduce_motion ? this.#render_still : this.#render_frame);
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
		const day_step = delta_s / Desert_Snow.#mode_transition_seconds;
		this.#day_amount += Desert_Snow.#clamp(this.#day_target - this.#day_amount, -day_step, day_step);

		this.#follow_tilt(delta_s);
		this.#update_piles();
		this.#follow_pointer();
		this.#shift_dunes(delta_s);
		this.#move_air(delta_s);
		this.#move_flakes(delta_s);
		if (this.#piles.length > 0) {
			this.#blow_powder(delta_s);
			this.#move_powder(delta_s);
			this.#move_clumps(delta_s);
			this.#move_balls(delta_s);
			for (const pile of this.#piles) {
				pile.opacity = Math.min(1, pile.opacity + delta_s / Desert_Snow.#pile_fade_seconds);
				this.#slip_pile(pile, delta_s);
				this.#slide_snow(pile);
				this.#settle_snow(pile, delta_s);
			}
		}

		this.#update_cursor();
		this.#draw();
		this.#frame_id = requestAnimationFrame(this.#render_frame);
	};

	/*
		Reduced motion: a finished picture. The elements can still move at any time, for example when a menu
		above them opens, so it checks on every frame where they are. It only draws again if that has changed.
	*/
	#render_still = () => {
		this.#frame_id = requestAnimationFrame(this.#render_still);
		this.#update_piles();

		const state = [this.#view_width, this.#view_height, this.#pixel_ratio, this.#day_amount, this.#pile_area?.top];
		for (const pile of this.#piles) {
			pile.opacity = 1;
			state.push(pile.x, pile.y, pile.width, pile.bottom);
		}

		const still_state = state.join();
		if (still_state === this.#still_state) return;

		this.#still_state = still_state;
		// A whole second at once, so nothing is left to settle
		for (const pile of this.#piles) this.#settle_snow(pile, 1);
		this.#draw();
	};

	//// Event handlers

	#handle_resize = () => {
		clearTimeout(this.#resize_timer);
		this.#resize_timer = setTimeout(() => {
			this.#set_up_parent();
			this.#resize_scene();
		}, Desert_Snow.#resize_debounce_ms);
	};

	// Pauses the loop while the scene and all elements with a pile are scrolled out of view
	#handle_intersection = (entries) => {
		for (const entry of entries)
			if (entry.isIntersecting) this.#visible_elements.add(entry.target);
			else this.#visible_elements.delete(entry.target);

		if (this.#visible_elements.size > 0) this.#start_loop();
		else this.#stop_loop();
	};

	// The app switched color mode: set the target, the loop animates toward it
	#handle_color_mode = () => {
		this.#day_target = Desert_Snow.#read_day_target();
		if (this.#reduce_motion) this.#day_amount = this.#day_target;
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
		this.#push = null;
	};

	#handle_tilt = (event) => {
		// Computers without a sensor send one empty event
		if (event.beta === null || event.gamma === null) return;

		const beta = event.beta * Math.PI / 180;
		const gamma = event.gamma * Math.PI / 180;
		// How much gravity pulls toward the phone's right side and toward its lower end, from -1 to 1
		const pull_right = Math.cos(beta) * Math.sin(gamma);
		const pull_down = Math.sin(beta);
		/*
			The page turns when the phone is held sideways, the sensor's directions don't. An iPad counts
			screen.orientation from landscape, but its sensor from portrait, like the older window.orientation.
			Computers don't have that one.
		*/
		const turn = (window.orientation ?? screen.orientation.angle) * Math.PI / 180;
		const pull = pull_right * Math.cos(turn) + pull_down * Math.sin(turn);

		// In the hand a phone leans back by about 45 degrees. That leaves 0.7 of gravity along the screen.
		this.#phone_tilt = Math.atan(pull / 0.7) * 180 / Math.PI;
	};

	/*
		iPhones only ask for the tilt right after a tap, so every tap tries it until the tilt arrives. The browser
		remembers the answer, so nobody is asked twice.
	*/
	#handle_tap = () => {
		// On Android it's there without asking
		if (this.#phone_tilt !== null) return;

		// Rejected when the click came from a script instead of a finger
		window.DeviceOrientationEvent?.requestPermission?.().catch(() => {});
	};

	//// Tilt

	/*
		Nobody holds their phone quite level, so the way it's held at first counts as level, up to #grip_max. After
		that it only follows slowly, so nobody notices it while the phone is tilted on purpose.
	*/
	#follow_tilt(delta_s) {
		if (this.#phone_tilt === null) return;

		const clamp = Desert_Snow.#clamp;
		const grip_tilt = clamp(this.#phone_tilt, -Desert_Snow.#grip_max, Desert_Snow.#grip_max);
		this.#grip_tilt ??= grip_tilt;
		this.#grip_tilt += (grip_tilt - this.#grip_tilt) * delta_s / Desert_Snow.#grip_seconds;

		const target_tilt = clamp(this.#phone_tilt - this.#grip_tilt, -Desert_Snow.#tilt_max, Desert_Snow.#tilt_max);
		this.#tilt += (target_tilt - this.#tilt) * Math.min(1, delta_s * Desert_Snow.#tilt_ease);

		this.#side_pull = Math.sin(this.#tilt * Math.PI / 180);

		// Flakes are so light that they lean further
		const lean_max = Desert_Snow.#flake_lean_max;
		this.#lean = clamp(this.#tilt * Desert_Snow.#flake_lean, -lean_max, lean_max) * Math.PI / 180;
	}

	//// Pointer

	// Walks along the whole line since the last frame, because a fast pointer skips pixels
	#follow_pointer() {
		const next_pointer = this.#next_pointer;
		this.#next_pointer = null;
		if (!next_pointer) return;

		const from = this.#pointer;
		const pointer = {
			x: next_pointer.client_x - this.#parent_left,
			y: next_pointer.client_y - this.#parent_top,
			time: next_pointer.time
		};
		this.#pointer = pointer;
		if (!from || pointer.time - from.time > Desert_Snow.#pointer_gap_ms) {
			this.#loose_snow = 0;
			return;
		}

		const distance_x = pointer.x - from.x;
		const distance_y = pointer.y - from.y;
		const distance = Math.hypot(distance_x, distance_y);
		// Some browsers round the times, so two events can seem to happen at once
		const elapsed_s = Math.max(4, pointer.time - from.time) / 1000;
		const speed = distance / elapsed_s;
		const speed_x = distance_x / elapsed_s;

		// 1 = to the right, -1 = to the left, 0 = up or down
		const side = Math.abs(distance_x) >= Math.abs(distance_y) ? Math.sign(distance_x) : 0;

		// Sideways and not too fast, the snow rolls together. Otherwise it just sprays.
		const is_push = side !== 0 && speed < Desert_Snow.#spray_speed;
		const spray = is_push ? Math.max(Desert_Snow.#spray_min, speed / Desert_Snow.#spray_speed) : 1;
		const step_count = Math.ceil(distance / (Desert_Snow.#hand_radius / 2)) || 1;
		let swept_area = 0;
		let swept_pile = null;
		for (let i = 1; i <= step_count; i++) {
			const x = from.x + distance_x * i / step_count;
			const y = from.y + distance_y * i / step_count;
			this.#stir_air(x, y, distance_x / step_count, distance_y / step_count);

			// While the pointer pushes a ball, only the ball touches the snow
			this.#update_push(x, y, side);
			if (this.#push) continue;

			for (const pile of this.#piles) {
				if (this.#is_on_element(pile, y)) continue;

				const area = this.#sweep_snow(pile, x, y, Desert_Snow.#hand_radius, speed_x, spray);
				if (area === 0) continue;

				swept_area += area;
				swept_pile = pile;
			}
		}

		if (is_push && swept_pile && !this.#push)
			this.#gather_snow(swept_pile, Desert_Snow.#sticking_area(swept_area, distance_x), side, speed_x);
	}

	// A ball that's in the pointer's way gets pushed as soon as the pointer touches it
	#update_push(x, y, side) {
		if (this.#push && !this.#continue_push(x, y)) this.#push = null;
		if (this.#push || side === 0) return;

		for (const ball of this.#balls) {
			// How far the ball is ahead. One that the pointer is about to leave behind isn't in its way.
			const lead = (ball.x - x) * side;
			if (lead < -ball.radius / 2 || lead > ball.radius + Desert_Snow.#push_gap) continue;
			if (!this.#is_touching(ball, x, y)) continue;

			this.#push = {ball: ball, side: side, x: x, lead: lead};
			return;
		}
	}

	// Returns false if the pointer lets go of its ball at x, y: it turned around or lifted off
	#continue_push(x, y) {
		const {ball, side} = this.#push;
		const progress = (x - this.#push.x) * side;
		if (progress > 0) {
			this.#push.x = x;
			this.#push.lead += progress;
		}

		// A small ball is as easy to keep as one of the hand's size
		const reach_y = Math.max(ball.radius, Desert_Snow.#hand_radius) + Desert_Snow.#hand_radius;
		const has_turned = progress < -Desert_Snow.#push_turn;
		const has_lifted = Math.abs(y - ball.y) > reach_y;

		return !has_turned && !has_lifted;
	}

	#is_touching(ball, x, y) {
		if (!ball.pile || ball.sunk > 0 || this.#is_on_element(ball.pile, y)) return false;

		return Math.hypot(ball.x - x, ball.y - y) <= ball.radius + Desert_Snow.#hand_radius;
	}

	// Pointing at an element leaves the snow on it alone, except right at its edge
	#is_on_element(pile, y) {
		return y > pile.y + Desert_Snow.#hand_radius / 2;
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
		if (!this.#pointer || this.#piles.length === 0) return false;

		const {x, y} = this.#pointer;

		// On the element itself the cursor stays as it is
		for (const ball of this.#balls) {
			if (!ball.pile || y > ball.pile.y) continue;
			if (ball === this.#push?.ball || this.#is_touching(ball, x, y)) return true;
		}

		for (const pile of this.#piles) {
			if (x < pile.x || x > pile.x + pile.width || y > pile.y) continue;
			if (y > this.#surface_y(pile, x) - Desert_Snow.#hand_reach) return true;
		}

		return false;
	}

	//// Air

	#build_air() {
		this.#air_columns = Math.ceil(this.#view_width / Desert_Snow.#air_cell) + 1;
		this.#air_rows = Math.ceil(this.#view_height / Desert_Snow.#air_cell) + 1;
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
		const cell = Desert_Snow.#air_cell;
		const reach = Desert_Snow.#stir_reach;
		// Twice the reach away there's only 2% left
		const first_column = Math.max(0, Math.ceil((x - reach * 2) / cell));
		const last_column = Math.min(this.#air_columns - 1, Math.floor((x + reach * 2) / cell));
		const first_row = Math.max(0, Math.ceil((y - reach * 2) / cell));
		const last_row = Math.min(this.#air_rows - 1, Math.floor((y + reach * 2) / cell));

		for (let row = first_row; row <= last_row; row++)
			for (let column = first_column; column <= last_column; column++) {
				const distance_squared = (column * cell - x) ** 2 + (row * cell - y) ** 2;
				const share = Desert_Snow.#stir_strength * Math.exp(-distance_squared / reach ** 2);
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
		const cell = Desert_Snow.#air_cell;
		const kept = Math.exp(-delta_s / Desert_Snow.#air_fade);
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

		for (let round = 0; round < Desert_Snow.#air_rounds; round++)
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
		const grid_x = Desert_Snow.#clamp(x / Desert_Snow.#air_cell, 0, columns - 1.001);
		const grid_y = Desert_Snow.#clamp(y / Desert_Snow.#air_cell, 0, this.#air_rows - 1.001);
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
		const ease = Math.min(1, delta_s / Desert_Snow.#air_lag);
		const wind_x = this.#air_moving ? this.#sample_air(this.#air_x, x, y) : 0;
		const wind_y = this.#air_moving ? this.#sample_air(this.#air_y, x, y) : 0;
		particle.push_x += (wind_x - particle.push_x) * ease;
		particle.push_y += (wind_y - particle.push_y) * ease;
	}

	//// Flakes

	#create_flake() {
		const random_between = Desert_Snow.#random_between;
		// 0 = far: small, slow and faint. 1 = near.
		const depth = Math.random();
		const layer_count = Desert_Snow.#flake_layer_alphas.length;
		return {
			...Desert_Snow.#create_chip(Desert_Snow.#flake_radius_min + depth * (Desert_Snow.#flake_radius_max - Desert_Snow.#flake_radius_min)),
			x: Math.random() * this.#view_width,
			y: Math.random() * this.#view_height,
			speed: Desert_Snow.#fall_speed_min + depth * (Desert_Snow.#fall_speed_max - Desert_Snow.#fall_speed_min),
			layer: Math.min(layer_count - 1, Math.floor(depth * layer_count)),
			// Slow, so at any moment a flake seems to fall along its own slightly tilted line
			sway: random_between(0, Desert_Snow.#sway_max),
			sway_rate: random_between(0.3, 0.9),
			sway_phase: random_between(0, Math.PI * 2),
			push_x: 0,
			push_y: 0,
			// Once it has, it isn't drawn any more
			has_landed: false
		};
	}

	/*
		A flake that has landed goes on to the bottom unseen, before the next one comes in from the top.
		That way it snows just as much next to an element as it would without it.
	*/
	#move_flakes(delta_s) {
		const fall_x = Math.sin(this.#lean);
		const fall_y = Math.cos(this.#lean);
		for (const flake of this.#flakes) {
			const from_y = flake.y;
			this.#feel_air(flake, flake.x, flake.y, delta_s);
			flake.x += (flake.speed * fall_x + flake.sway * Math.sin(this.#time * flake.sway_rate + flake.sway_phase) + flake.push_x) * delta_s;
			flake.y += (flake.speed * fall_y + flake.push_y) * delta_s;
			// Tumbles faster in the wind
			flake.angle += (flake.spin + flake.push_x / 20) * delta_s;

			// Leaving on one side brings it back on the other, as one that comes in from beside the page
			if (flake.x < -5 || flake.x > this.#view_width + 5) {
				flake.x = flake.x < 0 ? this.#view_width + 5 : -5;
				flake.has_landed = this.#is_sheltered(flake.x, flake.y);
			}

			if (!flake.has_landed) this.#land_flake(flake, from_y);

			if (flake.y > this.#view_height + 5) {
				flake.x = Math.random() * this.#view_width;
				flake.y = -5;
				flake.push_x = 0;
				flake.push_y = 0;
				flake.has_landed = false;
			}
		}
	}

	/*
		Adds the flake to the pile it has reached, if there is one. That's as far as it gets, but an element below
		that one still gets a part of its snow, as if the wind had blown it in from the side.
	*/
	#land_flake(flake, from_y) {
		// The scene ends at the parent's bottom, so there a flake has reached whatever comes below, like the footer
		const y = flake.y < this.#view_height ? flake.y : Infinity;
		const landing_pile = this.#find_landing(flake.x, from_y, y);
		if (!landing_pile) {
			// When the snowfall leans it also hits elements from the side, where nothing piles up
			for (const pile of this.#piles)
				if (flake.y > pile.y && flake.y < pile.bottom && flake.x > pile.x && flake.x < pile.x + pile.width) flake.has_landed = true;

			return;
		}

		flake.has_landed = true;
		for (const pile of this.#piles) {
			if (pile.y < landing_pile.y || flake.x < pile.x || flake.x > pile.x + pile.width) continue;

			const height = Desert_Snow.#flake_deposit * (pile === landing_pile ? 1 : Desert_Snow.#sheltered_share);

			// What would lie past an end of the pile is folded back onto it, so the ends grow as fast as the middle
			for (const x of [flake.x, pile.x * 2 - flake.x, (pile.x + pile.width) * 2 - flake.x])
				this.#deposit_snow(pile, x, height, Desert_Snow.#flake_deposit_reach);
		}
	}

	//// Piles

	#create_pile(element) {
		// Random, so the piles in a row of buttons all look different
		const phases = [];
		for (let i = 0; i < 4; i++) phases.push(Math.random() * Math.PI * 2);

		return {
			element: element,
			phases: phases,
			// The left end of the snow, at the level of the element's top edge. start is its distance from the element's side.
			x: 0,
			y: 0,
			start: 0,
			width: 0,
			// The element's lower end
			bottom: 0,
			round_left: false,
			round_right: false,
			// 0–1, back to 0 while the element is hidden
			opacity: 0,
			// Pixels per second along the element while the phone is tilted, and how far it has come that way
			slip_speed: 0,
			slipped: 0,
			// Some hold on a little longer than others, so in a row of buttons they don't all let go at once
			hold: Desert_Snow.#random_between(0.9, 1.1),
			// 1 = full size, less on a narrow element
			scale: 1,
			ball_radius_max: 0,
			// What the rest was worked out for: the element's size, and which ends are rounded
			shape: '',
			// The height map, one entry per column
			column_width: 0,
			settled: [],
			heights: [],
			depth_limits: [],
			// Pixels up to an element that's right above, Infinity if there's none
			headrooms: [],
			// Pixels to the nearest rounded end, Infinity if there's none
			edge_distances: []
		};
	}

	// The wider a pile, the more often it's picked
	#pick_random_pile() {
		let total_width = 0;
		for (const pile of this.#piles) total_width += pile.width;

		let picked_pile = null;
		let distance = Math.random() * total_width;
		for (const pile of this.#piles) {
			picked_pile = pile;
			distance -= pile.width;
			if (distance <= 0) break;
		}

		return picked_pile;
	}

	/*
		The pile that something falling from from_y to y has reached, or null. Only from above:
		what is already lower than an element's top edge falls past it.
	*/
	#find_landing(x, from_y, y) {
		if (y <= from_y) return null;

		let landing_pile = null;
		let landing_y = y;
		for (const pile of this.#piles) {
			// The few pixels are for an element that moves up in the meantime
			if (x < pile.x || x > pile.x + pile.width || from_y > pile.y + 6) continue;

			const surface_y = this.#surface_y(pile, x);
			if (surface_y > landing_y) continue;

			landing_pile = pile;
			landing_y = surface_y;
		}

		return landing_pile;
	}

	#column_at(pile, x) {
		return Desert_Snow.#clamp(Math.round((x - pile.x) / pile.column_width), 0, pile.heights.length - 1);
	}

	// As high as it's drawn, so less toward a rounded end
	#column_height(pile, column) {
		return pile.heights[column] * this.#edge_scale(pile, column);
	}

	// Follows a quarter of an ellipse, from 0 right at the end to 1. The deeper the snow, the wider that is.
	#edge_scale(pile, column) {
		const corner = Math.max(Desert_Snow.#pile_corner * pile.scale, pile.heights[column] * Desert_Snow.#deep_corner);
		const distance = pile.edge_distances[column];
		if (distance >= corner) return 1;

		return Math.sqrt(1 - (1 - distance / corner) ** 2);
	}

	// Blends the two columns around a position
	#surface_y(pile, x) {
		const last_column = pile.heights.length - 1;
		const position = Desert_Snow.#clamp((x - pile.x) / pile.column_width, 0, last_column);
		const column = Math.min(Math.floor(position), last_column - 1);
		const share = position - column;
		return pile.y - this.#column_height(pile, column) * (1 - share) - this.#column_height(pile, column + 1) * share;
	}

	// The highest snow between two places
	#highest_y(pile, first_x, second_x) {
		const last_column = this.#column_at(pile, Math.max(first_x, second_x));
		let height = 0;
		for (let i = this.#column_at(pile, Math.min(first_x, second_x)); i <= last_column; i++)
			height = Math.max(height, this.#column_height(pile, i));

		return pile.y - height;
	}

	// What a snowball meets below it: nothing past a rounded end. At the page's side the snow just goes on.
	#ground_y(pile, x) {
		if (x < pile.x && pile.round_left) return Infinity;
		if (x > pile.x + pile.width && pile.round_right) return Infinity;
		return this.#surface_y(pile, x);
	}

	/*
		Adds a smooth bump. It shrinks as the column nears its limit, so the pile levels off by itself.
		A broken ball is a heap: all of its snow stays, however deep the pile is, and shows right away.
	*/
	#deposit_snow(pile, x, height, reach, is_heap = false) {
		const last_column = this.#column_at(pile, x + reach);
		for (let i = this.#column_at(pile, x - reach); i <= last_column; i++) {
			const distance = Math.abs(pile.x + i * pile.column_width - x) / reach;
			if (distance >= 1) continue;
			const limit = Math.min(pile.depth_limits[i], pile.headrooms[i]);
			const room = is_heap ? 1 : Math.max(0, 1 - pile.settled[i] / limit) ** 2;
			const depth = height * room * Math.cos(distance * Math.PI / 2) ** 2;
			pile.settled[i] += depth;
			if (is_heap) pile.heights[i] += depth;
		}
	}

	// Where neighbours differ too much, part of the excess moves to the lower one. The total stays the same.
	#slide_snow(pile) {
		const max_difference = Desert_Snow.#max_slope * pile.column_width;
		for (let i = 0; i < pile.settled.length - 1; i++) {
			const difference = pile.settled[i] - pile.settled[i + 1];
			const excess = Math.abs(difference) - max_difference;
			if (excess <= 0) continue;
			const moved = Math.sign(difference) * excess * 0.25;
			pile.settled[i] -= moved;
			pile.settled[i + 1] += moved;
		}
	}

	/*
		Tilted far enough, a pile lets go of its element and slides off in one piece, like snow on a roof. Letting go
		takes more than sliding on, so once it moves it only stops when the phone is almost level again.
	*/
	#slip_pile(pile, delta_s) {
		if (pile.slip_speed === 0 && Math.abs(this.#tilt) < Desert_Snow.#slip_angle * pile.hold) return;

		// 1 = to the right, -1 = to the left. Friction pulls the other way, but it can't push the pile back.
		const side = Math.sign(pile.slip_speed || this.#tilt);
		const friction = Math.sin(Desert_Snow.#slip_stop_angle * Math.PI / 180);
		const speed = pile.slip_speed * side + (this.#side_pull * side - friction) * Desert_Snow.#tilt_pull * delta_s;
		pile.slip_speed = Desert_Snow.#clamp(speed, 0, Desert_Snow.#slip_speed_max) * side;

		const distance = Math.abs(pile.slip_speed) * delta_s;
		pile.slipped += distance * side;
		for (const ball of this.#balls)
			if (ball.pile === pile) ball.x += distance * side;

		// Past the page's edge nobody sees it fall
		if (side > 0 ? pile.round_right : pile.round_left) this.#drop_snow(pile, side, distance);
		this.#shift_snow(pile, side, distance);
	}

	// What slides past the end of an element bends over its edge and breaks off, in larger pieces from deeper snow
	#drop_snow(pile, side, distance) {
		const random_between = Desert_Snow.#random_between;
		const end_x = side > 0 ? pile.x + pile.width : pile.x;
		const height = pile.heights[side > 0 ? pile.heights.length - 1 : 0];
		const largest_radius = Desert_Snow.#clamp(height / 5, 2.5, 7);
		const speed = Math.abs(pile.slip_speed);

		// Rarely a whole number, so the rest is the chance for one more
		const clump_count = Math.floor(height * distance / Desert_Snow.#slip_area_per_clump + Math.random());
		for (let i = 0; i < clump_count; i++) {
			const x = end_x - side * random_between(-2, height * 0.3);
			const y = pile.y - random_between(0, height * 0.6);
			this.#throw_clump(x, y, random_between(1.5, largest_radius), side * speed * random_between(0.15, 0.5), speed * random_between(0, 0.5));
			this.#throw_powder(end_x, y, side * speed * 0.3, random_between(0, 60));
		}
	}

	// Moves all of a pile's snow to one side. Its front moves faster than its back, which stretches it and makes it thinner.
	#shift_snow(pile, side, distance) {
		const last_column = pile.heights.length - 1;
		const stretch = Desert_Snow.#slip_stretch;
		const kept_height = Math.exp(-distance * stretch / pile.width);

		// From the front to the back, so every column still finds the old snow of the ones behind it
		for (const heights of [pile.settled, pile.heights])
			for (let i = 0; i <= last_column; i++) {
				const column = side > 0 ? last_column - i : i;
				const moved_columns = distance / pile.column_width * (1 + stretch * (0.5 - i / last_column));
				const whole_columns = Math.floor(moved_columns);
				const share = moved_columns - whole_columns;
				const from = column - side * whole_columns;
				heights[column] = ((heights[from] ?? 0) * (1 - share) + (heights[from - side] ?? 0) * share) * kept_height;
			}
	}

	// Right below another element the snow is only drawn as high as fits. It's back when that element moves away.
	#settle_snow(pile, delta_s) {
		const ease = Math.min(1, delta_s * Desert_Snow.#settle_ease);
		for (let i = 0; i < pile.heights.length; i++)
			pile.heights[i] += (Math.min(pile.settled[i], pile.headrooms[i]) - pile.heights[i]) * ease;
	}

	/*
		Lowers the snow to the underside of a circle, which is the pointer or a rolling ball. What's above the circle
		in deep snow breaks off too, in a curve that starts level at its lowest point and ends level at the surface.
		spray says how much of the removed snow flies off (0–1). Returns the removed area.
	*/
	#sweep_snow(pile, x, y, radius, speed_x, spray) {
		if (x < pile.x - radius || x > pile.x + pile.width + radius) return 0;

		// How far the circle's center is above the element
		const height = pile.y - y;
		// The circle is entirely below the snow, e.g. the pointer is over the element's text
		if (height <= -radius) return 0;

		const random_between = Desert_Snow.#random_between;
		const lowest = Math.max(Desert_Snow.#sweep_leftover, height - radius);
		const left_wall = this.#wall_height(pile, x, lowest, -1);
		const right_wall = this.#wall_height(pile, x, lowest, 1);
		const first_column = this.#column_at(pile, x - Math.max(radius, left_wall / Desert_Snow.#break_slope));
		const last_column = this.#column_at(pile, x + Math.max(radius, right_wall / Desert_Snow.#break_slope));
		let swept_area = 0;
		for (let i = first_column; i <= last_column; i++) {
			const column_x = pile.x + i * pile.column_width;
			const distance = Math.abs(column_x - x);
			const wall = column_x < x ? left_wall : right_wall;
			const wall_width = wall / Desert_Snow.#break_slope;
			let remaining = Infinity;
			if (distance < radius) remaining = Math.max(lowest, height - Math.sqrt(radius ** 2 - distance ** 2));
			if (distance < wall_width) remaining = Math.min(remaining, lowest + wall * Desert_Snow.#ease_in_out(distance / wall_width));

			// Not less than 0.3, so nothing is left over at the very end, where the snow is drawn with no height
			const edge_scale = Math.max(0.3, this.#edge_scale(pile, i));
			const old_height = pile.heights[i] * edge_scale;
			if (remaining >= old_height) continue;
			pile.heights[i] = remaining / edge_scale;
			pile.settled[i] = Math.min(pile.settled[i], pile.heights[i]);

			// The larger the piece cut from this column, the likelier it throws something
			const area = (old_height - remaining) * pile.column_width;
			swept_area += area;
			if (Math.random() < spray * area / Desert_Snow.#area_per_clump) {
				// Squared: more small ones than large ones
				const clump_radius = 1.4 + Math.random() ** 2 * 2.2;
				const clump_speed_x = Desert_Snow.#clamp(speed_x * 0.03, -70, 70) + random_between(-25, 25);
				this.#throw_clump(column_x, pile.y - random_between(remaining, old_height), clump_radius, clump_speed_x, random_between(-60, 0));
			}
			if (Math.random() < spray * area / Desert_Snow.#area_per_puff)
				this.#throw_puff(column_x, pile.y - random_between(remaining, old_height));
		}
		return swept_area;
	}

	/*
		How far the snow to one side of x (-1 or 1) rises above lowest, as far as it's too steep to stay there:
		that's where a line from x and lowest that goes up at #break_slope leaves the snow. 0 if it isn't too steep.
	*/
	#wall_height(pile, x, lowest, side) {
		const slope = Desert_Snow.#break_slope;
		const reach = Math.max(0, Desert_Snow.#pile_depth * pile.scale - lowest) / slope;
		const nearest_column = this.#column_at(pile, x);

		// From the outside, so a gap in between doesn't matter
		for (let i = this.#column_at(pile, x + side * reach); i !== nearest_column; i -= side) {
			const distance = (pile.x + i * pile.column_width - x) * side;
			const height = this.#column_height(pile, i) - lowest;
			if (height > distance * slope) return height;
		}

		return 0;
	}

	//// Clumps

	#throw_clump(x, y, radius, speed_x, speed_y) {
		if (this.#clumps.length >= Desert_Snow.#max_clumps) return;
		this.#clumps.push({
			...Desert_Snow.#create_chip(radius),
			x: x,
			y: y,
			speed_x: speed_x,
			speed_y: speed_y
		});
	}

	#move_clumps(delta_s) {
		const flying = [];
		for (const clump of this.#clumps) {
			const from_y = clump.y;
			const gained_speed = Desert_Snow.#fall_gravity(clump.radius) * delta_s;
			clump.speed_x += gained_speed * this.#side_pull;
			clump.speed_y += gained_speed;
			clump.x += clump.speed_x * delta_s;
			clump.y += clump.speed_y * delta_s;
			clump.angle += clump.spin * delta_s;

			const pile = this.#find_landing(clump.x, from_y, clump.y);
			if (pile) this.#deposit_snow(pile, clump.x, clump.radius * 0.6, clump.radius * 7);
			else if (clump.y < this.#floor_y) flying.push(clump);
		}
		this.#clumps = flying;
	}

	//// Snowballs

	// The snow that the pointer pushes together becomes a ball once it's enough
	#gather_snow(pile, area, side, speed_x) {
		this.#loose_snow += area;
		const is_enough = this.#loose_snow >= Math.PI * Desert_Snow.#ball_radius_min ** 2;
		if (!is_enough || this.#balls.length >= Desert_Snow.#max_balls) return;
		this.#loose_snow = 0;

		const {x} = this.#pointer;
		const ball = this.#create_ball(pile, x, speed_x);
		this.#balls.push(ball);
		this.#push = {ball: ball, side: side, x: x, lead: 0};
	}

	#create_ball(pile, x, speed_x) {
		const radius = Desert_Snow.#ball_radius_min;
		// How far each of the outline's points is from the center, 1 = one radius. See #trace_ball()
		const outline = [];
		for (let i = 0; i < 8; i++) outline.push(Desert_Snow.#random_between(1, 1.18));
		return {
			// The one below it, null while there's none
			pile: pile,
			x: x,
			y: this.#surface_y(pile, x) - radius,
			radius: radius,
			speed_x: speed_x,
			speed_y: 0,
			angle: 0,
			outline: outline,
			// How much more snow can stick to it, as an area. Every pixel it rolls adds some.
			sticky_area: 0,
			// Where it came to rest, and for how long
			rest_x: x,
			rest_seconds: 0,
			// 0 while it's whole. Once it breaks this goes up to 1, where all of its snow is in the pile.
			sunk: 0
		};
	}

	// Of the snow that it plows and picks up, only a thin layer sticks to it
	#stick_snow(ball, taken_area, largest_radius) {
		const area = Math.min(taken_area * Desert_Snow.#ball_gain, ball.sticky_area);
		ball.sticky_area -= area;
		this.#grow_ball(ball, area, largest_radius);
	}

	// Snow from a narrow pile only makes small balls, but it doesn't make a larger one shrink
	#grow_ball(ball, area, largest_radius) {
		ball.radius = Math.max(ball.radius, Math.min(largest_radius, Math.sqrt(ball.radius ** 2 + area / Math.PI)));
	}

	#move_balls(delta_s) {
		const area = this.#pile_area;
		const kept = [];
		for (const ball of this.#balls) {
			if (ball.sunk > 0) {
				this.#sink_ball(ball, delta_s);
				if (ball.sunk < 1 && this.#piles.includes(ball.pile)) kept.push(ball);
				continue;
			}

			this.#roll_ball(ball, delta_s);
			this.#rest_ball(ball, delta_s);

			// Gone once it has rolled off the page, fallen past its end or burst
			const is_on_page = ball.x > area.left - ball.radius && ball.x < area.left + area.width + ball.radius && ball.y < this.#floor_y + ball.radius;
			if (is_on_page && ball.radius > 1) kept.push(ball);
		}
		this.#balls = kept;
		this.#collide_balls(delta_s);
		if (!this.#push) return;

		// The pointer loses a ball that's still too far behind after its move, has broken or is gone
		const {ball, side, x} = this.#push;
		const is_too_far = (x - ball.x) * side > Desert_Snow.#push_reach;
		if (is_too_far || ball.sunk > 0 || !this.#balls.includes(ball)) this.#push = null;
	}

	/*
		Takes the ball to its place right in front of the pointer, like a spring with just enough friction that it
		doesn't bounce. A fast pointer gets ahead of the ball, and when it stops, the ball rolls past it to its place.
		If the pointer started inside the ball, that place moves out as the pointer moves on, so the ball doesn't jump.
		Returns false if the pointer doesn't push this ball, or if the ball is already past its place.
	*/
	#push_ball(ball, delta_s) {
		if (ball !== this.#push?.ball) return false;

		const {side, x, lead} = this.#push;
		const distance = (x - ball.x) * side + Math.min(lead, ball.radius + Desert_Snow.#push_gap);
		const pace = 2 / Desert_Snow.#push_lag;

		// From farther away the pull doesn't get any stronger
		const pull = Desert_Snow.#clamp(distance, 0, Desert_Snow.#push_speed * Desert_Snow.#push_lag);

		// Dividing by the friction, instead of taking it off, keeps this steady at low frame rates
		ball.speed_x = (ball.speed_x + pull * side * pace ** 2 * delta_s) / (1 + pace * delta_s) ** 2;

		return distance > 0;
	}

	#roll_ball(ball, delta_s) {
		const from_x = ball.x;
		const is_pushed = this.#push_ball(ball, delta_s);
		ball.x += ball.speed_x * delta_s;
		ball.angle += (ball.x - from_x) / ball.radius;

		const rolled = Math.abs(ball.x - from_x);
		const climb = rolled * (is_pushed ? Desert_Snow.#push_climb : Desert_Snow.#ball_climb);

		// It picks up snow by whole columns. What it couldn't get on longer stretches of bare ground doesn't count later.
		const two_columns_area = Desert_Snow.#column_width * 2 * Desert_Snow.#ball_layer;
		ball.sticky_area = Math.min(ball.sticky_area, two_columns_area) + rolled * Desert_Snow.#ball_layer;

		if (rolled > 0) this.#plow_snow(ball, climb, is_pushed);

		const footing = this.#find_footing(ball);
		ball.pile = footing.pile;
		if (ball.y < footing.y) {
			const gained_speed = Desert_Snow.#fall_gravity(ball.radius) * delta_s;
			ball.speed_y += gained_speed;
			ball.y = Math.min(footing.y, ball.y + ball.speed_y * delta_s);
			// On its way down a slope it's never more than a little above the snow. That counts as rolling over it.
			if (footing.y - ball.y > 2) {
				ball.speed_x += gained_speed * this.#side_pull;
				return;
			}

			// It landed. After a long fall it breaks.
			if (ball.speed_y > Desert_Snow.#ball_burst_speed) {
				this.#burst_ball(ball, ball.speed_x);
				return;
			}

			if (ball.y === footing.y) ball.speed_y = 0;
		} else {
			// Climbs, and eases up if that isn't enough, so snow that grows below it doesn't make it jump
			ball.y = Math.max(footing.y, ball.y - climb);
			ball.y += (footing.y - ball.y) * Math.min(1, delta_s * 20);
			ball.speed_y = 0;
		}

		ball.speed_x += (this.#side_pull * Desert_Snow.#tilt_pull - footing.tilt * Desert_Snow.#ball_slope_pull) * delta_s;
		if (!is_pushed) {
			ball.speed_x *= Math.exp(-delta_s / Desert_Snow.#ball_roll_seconds);
			// Slow and on nearly level snow it stays put
			const is_level = Math.abs(footing.tilt) < 0.5 && Math.abs(this.#tilt) < Desert_Snow.#ball_tilt;
			if (Math.abs(ball.speed_x) < 8 && is_level) ball.speed_x = 0;
		}

		this.#pick_up_snow(ball, from_x);
	}

	/*
		Clears the snow that the ball can't climb out of its way, climb says how far up it gets. That way it ends up
		on top of the snow. A pushed ball stays there while the pointer is above the snow or just below its surface.
		When the pointer is deeper than that the ball goes down too, at most to a little below the pointer.
	*/
	#plow_snow(ball, climb, is_pushed) {
		const bottom_y = ball.y + ball.radius;
		const hand_radius = Desert_Snow.#hand_radius;

		// A little wider than the ball, otherwise it would keep bumping into the snow right in front of it
		const radius = ball.radius + Desert_Snow.#column_width;

		for (const pile of this.#piles) {
			let lowest_y = bottom_y - climb;
			if (is_pushed) {
				const sight_x = ball.x + this.#push.side * (ball.radius + Desert_Snow.#push_sight);
				const surface_y = this.#highest_y(pile, ball.x, sight_x);
				const depth = this.#pointer.y - surface_y;
				const wanted_y = surface_y + Math.min(depth * 2 - hand_radius, depth + hand_radius / 2);
				lowest_y = Desert_Snow.#clamp(wanted_y, bottom_y - climb, bottom_y + climb);
			}

			const swept_area = this.#sweep_snow(pile, ball.x, lowest_y - radius, radius, ball.speed_x, Desert_Snow.#spray_min);
			this.#stick_snow(ball, swept_area, pile.ball_radius_max);
		}
	}

	/*
		How low the ball can lie at its x: its circle rests on whatever part of the snow it touches first.
		tilt says where that is, from -1 (the ball's left side) over 0 (right below) to 1 (its right side).
	*/
	#find_footing(ball) {
		const column_width = Desert_Snow.#column_width;
		const reach = Math.floor(ball.radius / column_width);
		const footing = {pile: null, y: Infinity, tilt: 0};
		for (const pile of this.#piles) {
			// Once its center is below an element's edge, it falls past it. Until then it can bridge a gap.
			if (ball.y > pile.y || ball.x + ball.radius < pile.x || ball.x - ball.radius > pile.x + pile.width) continue;

			for (let i = -reach; i <= reach; i++) {
				const offset = i * column_width;
				const y = this.#ground_y(pile, ball.x + offset) - Math.sqrt(ball.radius ** 2 - offset ** 2);
				if (y >= footing.y) continue;
				footing.pile = pile;
				footing.y = y;
				footing.tilt = offset / ball.radius;
			}
		}
		return footing;
	}

	// Every column the ball has passed since the last frame loses a thin layer to it
	#pick_up_snow(ball, from_x) {
		const pile = ball.pile;
		const last_column = this.#column_at(pile, Math.max(from_x, ball.x));
		let area = 0;
		for (let i = this.#column_at(pile, Math.min(from_x, ball.x)); i < last_column; i++) {
			const layer = Desert_Snow.#clamp(pile.heights[i] - Desert_Snow.#sweep_leftover, 0, Desert_Snow.#ball_layer);
			pile.heights[i] -= layer;
			pile.settled[i] = Math.min(pile.settled[i], pile.heights[i]);
			area += layer * pile.column_width;
		}
		this.#stick_snow(ball, area, pile.ball_radius_max);
	}

	// Lying still, it breaks under its own weight after a while: the larger it is for its pile, the sooner
	#rest_ball(ball, delta_s) {
		// A few pixels don't count: caught between two elements, it keeps trembling
		if (!ball.pile || ball.speed_y !== 0 || Math.abs(ball.x - ball.rest_x) > 4) {
			ball.rest_x = ball.x;
			ball.rest_seconds = 0;
			return;
		}

		ball.rest_seconds += delta_s;
		if (ball.rest_seconds * ball.radius / ball.pile.ball_radius_max < Desert_Snow.#ball_rest_seconds) return;

		// A bunch of clumps off each side
		const random_between = Desert_Snow.#random_between;
		const clump_count = Math.ceil(ball.radius / 3);
		for (const side of [-1, 1])
			for (let i = 0; i < clump_count; i++) {
				const x = ball.x + side * (ball.radius * 1.2 + random_between(-5, 5));
				const y = ball.y + random_between(-7, 7);
				this.#throw_clump(x, y, random_between(1.2, 3.8), side * random_between(40, 140), random_between(-120, -50));
			}

		this.#sink_ball(ball, delta_s);
	}

	/*
		What's left of a broken ball flattens out, see #draw_broken_ball(), while its snow becomes a bump in the
		pile below it. Fast at first, then slower.
	*/
	#sink_ball(ball, delta_s) {
		const pile = ball.pile;
		const ease = Math.min(1, delta_s * Desert_Snow.#ball_sink_ease);
		const share = (1 - ball.sunk) * ease;
		ball.sunk += share;
		if (ball.sunk > 0.98) ball.sunk = 1;

		// A ball that hangs over a rounded end slumps onto the element
		const corner = Desert_Snow.#pile_corner * pile.scale;
		const first_x = pile.round_left ? pile.x + corner : -Infinity;
		const last_x = pile.round_right ? pile.x + pile.width - corner : Infinity;
		ball.x += (Desert_Snow.#clamp(ball.x, first_x, last_x) - ball.x) * ease;

		// The area under #deposit_snow()'s bump is its height times its reach
		const reach = ball.radius * Desert_Snow.#ball_pile_reach;
		this.#deposit_snow(pile, ball.x, Math.PI * ball.radius ** 2 * share / reach, reach, true);
	}

	/*
		Balls that meet push each other. A much smaller one becomes part of the larger one, as soon as that has
		rolled halfway over it.
	*/
	#collide_balls(delta_s) {
		for (const first of this.#balls)
			for (const second of this.#balls) {
				// The first one is the larger
				if (first === second || first.radius < second.radius || first.sunk > 0 || second.sunk > 0) continue;

				const is_small = second.radius < first.radius * Desert_Snow.#ball_merge_ratio;
				const reach = is_small ? first.radius : first.radius + second.radius;
				const distance_x = second.x - first.x;
				const distance_y = second.y - first.y;
				if (Math.hypot(distance_x, distance_y) >= reach) continue;

				// Together they keep their momentum. Their area stands for their weight.
				const first_share = first.radius ** 2 / (first.radius ** 2 + second.radius ** 2);
				const speed_x = first.speed_x * first_share + second.speed_x * (1 - first_share);
				if (is_small) {
					first.speed_x = speed_x;
					this.#grow_ball(first, Math.PI * second.radius ** 2, Desert_Snow.#ball_radius_max);
					if (this.#push?.ball === second) this.#push.ball = first;
					this.#balls.splice(this.#balls.indexOf(second), 1);

					// One per frame is plenty for a few balls
					return;
				}

				const side = distance_x < 0 ? -1 : 1;
				if ((first.speed_x - second.speed_x) * side > 0) {
					first.speed_x = speed_x;
					second.speed_x = speed_x;
				}

				// Apart again, the lighter one gives way more
				const overlap = Math.sqrt(reach ** 2 - distance_y ** 2) - Math.abs(distance_x);
				const shift = overlap * side * Math.min(1, delta_s * 20);
				first.x -= shift * (1 - first_share);
				second.x += shift * first_share;
			}
	}

	#burst_ball(ball, speed_x) {
		const random_between = Desert_Snow.#random_between;
		const clump_count = Math.ceil(Math.PI * ball.radius ** 2 / Desert_Snow.#ball_burst_area);
		for (let i = 0; i < clump_count; i++) {
			// From a random spot inside the ball, away from its center
			const angle = Math.random() * Math.PI * 2;
			const distance = Math.random() * ball.radius;
			const out_speed = random_between(20, 90);
			const x = ball.x + Math.cos(angle) * distance;
			const y = ball.y + Math.sin(angle) * distance;
			this.#throw_clump(x, y, random_between(1.5, 5.5), speed_x * 0.2 + Math.cos(angle) * out_speed, Math.sin(angle) * out_speed - 40);
		}
		this.#throw_puff(ball.x, ball.y);
		// Nothing of it is left, so #move_balls() drops it
		ball.radius = 0;
	}

	//// Powder

	#throw_powder(x, y, drift_x, speed_y) {
		if (this.#powder.length >= Desert_Snow.#max_powder) return;
		const random_between = Desert_Snow.#random_between;
		this.#powder.push({
			...Desert_Snow.#create_chip(random_between(0.7, 1.7)),
			x: x,
			y: y - random_between(0, 3),
			drift_x: drift_x * random_between(0.6, 1.4),
			speed_y: speed_y,
			push_x: 0,
			push_y: 0,
			age: 0,
			life: random_between(Desert_Snow.#powder_life_min, Desert_Snow.#powder_life_max)
		});
	}

	// Swept powder comes off in small groups, with gaps between them
	#throw_puff(x, y) {
		const random_between = Desert_Snow.#random_between;
		const speed_y = random_between(-35, -5);
		const grain_count = Math.ceil(Math.random() * Desert_Snow.#puff_size);
		for (let i = 0; i < grain_count; i++)
			this.#throw_powder(x + random_between(-9, 9), y - random_between(0, 8), random_between(-10, 10), speed_y + random_between(-5, 5));
	}

	#blow_powder(delta_s) {
		// Gusts: every few seconds one high spot of a pile gives off a trail of powder
		this.#gust_countdown -= delta_s;
		if (this.#gust_countdown < -Desert_Snow.#gust_seconds) {
			this.#gust_countdown = Desert_Snow.#random_between(Desert_Snow.#gust_gap_min, Desert_Snow.#gust_gap_max);
			this.#gust_spot = null;
		} else if (this.#gust_countdown < 0) {
			// A new one for every gust, or when the element is gone
			if (!this.#piles.includes(this.#gust_spot?.pile)) this.#gust_spot = this.#find_high_spot();
			if (Math.random() < Desert_Snow.#gust_powder * delta_s) {
				const {pile} = this.#gust_spot;
				const x = this.#gust_spot.x + Desert_Snow.#random_between(-12, 12);
				const y = this.#surface_y(pile, x);
				// Blows the way the snowfall leans. There's nothing to blow off a bare element.
				const speed_x = Desert_Snow.#gust_speed * (this.#lean < 0 ? -1 : 1);
				if (y < pile.y - 1) this.#throw_powder(x, y, speed_x, Desert_Snow.#random_between(-12, 0));
			}
		}

		// The pointer's wind: test one random spot per frame, and lift some powder if it's windy there
		if (!this.#air_moving) return;
		const pile = this.#pick_random_pile();
		const x = pile.x + Math.random() * pile.width;
		const y = this.#surface_y(pile, x);
		const wind = this.#sample_air(this.#air_x, x, y);
		if (Math.abs(wind) > Desert_Snow.#powder_lift_wind) this.#throw_powder(x, y, 0, Desert_Snow.#random_between(-25, -5));
	}

	// The highest of a few random spots, so it varies between gusts
	#find_high_spot() {
		const pile = this.#pick_random_pile();
		let best_x = pile.x;
		for (let i = 0; i < 6; i++) {
			const x = pile.x + Math.random() * pile.width;
			if (this.#surface_y(pile, x) < this.#surface_y(pile, best_x)) best_x = x;
		}
		return {pile: pile, x: best_x};
	}

	#move_powder(delta_s) {
		const floating = [];
		for (const grain of this.#powder) {
			grain.age += delta_s;
			if (grain.age >= grain.life) continue;

			this.#feel_air(grain, grain.x, grain.y, delta_s);
			grain.speed_y += Desert_Snow.#powder_gravity * delta_s;
			grain.x += (grain.drift_x + grain.push_x) * delta_s;
			grain.y += (grain.speed_y + grain.push_y) * delta_s;
			grain.angle += grain.spin * delta_s;
			floating.push(grain);
		}
		this.#powder = floating;
	}

	//// Scene

	// The dunes shift a little against the pointer, the near ones the most
	#shift_dunes(delta_s) {
		if (this.#view_width === 0 || this.#view_height === 0) return;

		// On a long page they may still be below the window. None starts higher than at 80% of the parent.
		if (this.#parent_top + this.#view_height * 0.8 > window.innerHeight) return;

		const clamp = Desert_Snow.#clamp;
		const target_x = this.#pointer ? clamp(this.#pointer.x / this.#view_width * 2 - 1, -1, 1) : 0;
		const target_y = this.#pointer ? clamp(this.#pointer.y / this.#view_height * 2 - 1, -1, 1) : 0;

		// Close enough, otherwise it would go on redrawing the scene for nothing
		if (Math.abs(target_x - this.#shift_x) + Math.abs(target_y - this.#shift_y) < 0.005) return;

		const ease = Math.min(1, delta_s * Desert_Snow.#parallax_ease);
		this.#shift_x += (target_x - this.#shift_x) * ease;
		this.#shift_y += (target_y - this.#shift_y) * ease;
		this.#is_scene_drawn = false;
	}

	// Two blended sine waves
	#dune_crest_y(layer, x) {
		const u = (x + this.#shift_x * layer.parallax) / 1000;
		const wave = 0.65 * Math.sin(u * layer.frequency_1 * Math.PI + layer.phase_1) + 0.35 * Math.sin(u * layer.frequency_2 * Math.PI + layer.phase_2);
		const offset_y = -this.#shift_y * layer.parallax * Desert_Snow.#vertical_ratio;

		return this.#view_height * (layer.base - layer.amplitude * wave) + offset_y;
	}

	//// Drawing

	#draw() {
		if (this.#view_width === 0 || this.#view_height === 0) return;
		if (this.#palette_day_amount !== this.#day_amount) {
			this.#blend_palette();
			this.#is_scene_drawn = false;
		}

		// The scene is a still picture. It's only redrawn when its size, the colors or the dunes' position changed.
		if (!this.#is_scene_drawn) this.#draw_scene();
		this.#draw_flakes();
		if (this.#piles.length > 0) this.#draw_piles();
	}

	#blend_palette() {
		const amount = Desert_Snow.#ease_in_out(this.#day_amount);
		this.#palette = {};
		for (const [name, night_color] of Object.entries(this.#night_theme))
			this.#palette[name] = Desert_Snow.#to_css(Desert_Snow.#mix_color(night_color, Desert_Snow.#day_theme[name], amount));
		this.#palette_day_amount = this.#day_amount;
	}

	#draw_scene() {
		const context = this.#scene_context;
		const sky = context.createLinearGradient(0, 0, 0, this.#view_height);
		sky.addColorStop(0, this.#palette.sky_top);
		sky.addColorStop(1, this.#palette.sky_bottom);
		context.fillStyle = sky;
		context.fillRect(0, 0, this.#view_width, this.#view_height);

		for (const layer of Desert_Snow.#dune_layers) this.#draw_dune(layer);
		this.#is_scene_drawn = true;
	}

	#draw_dune(layer) {
		const context = this.#scene_context;
		const step = Desert_Snow.#dune_step;

		context.beginPath();
		context.moveTo(0, this.#dune_crest_y(layer, 0));
		for (let x = step; x <= this.#view_width + step; x += step) context.lineTo(x, this.#dune_crest_y(layer, x));

		// Light along the crest, except on the nearest one
		if (layer.rim) {
			context.strokeStyle = this.#palette[layer.rim];
			context.lineWidth = 1;
			context.stroke();
		}

		context.lineTo(this.#view_width + step, this.#view_height);
		context.lineTo(0, this.#view_height);
		context.closePath();
		context.fillStyle = this.#palette[layer.color];
		context.fill();
	}

	#draw_flakes() {
		const context = this.#flakes_context;
		context.clearRect(0, 0, this.#view_width, this.#view_height);
		context.fillStyle = this.#palette.flake;

		// One path per layer: far fewer fill() calls than one per flake
		for (const [layer, alpha] of Desert_Snow.#flake_layer_alphas.entries()) {
			context.globalAlpha = alpha;
			context.beginPath();
			for (const flake of this.#flakes)
				if (flake.layer === layer && !flake.has_landed) Desert_Snow.#add_chip(context, flake, flake.x, flake.y);
			context.fill();
		}
	}

	#draw_piles() {
		const context = this.#pile_context;
		const area = this.#pile_area;
		context.clearRect(0, 0, area.width, area.height);
		context.save();
		// Puts 0, 0 at the parent's corner
		context.translate(-area.left, -area.top);

		// The pile rises in front of a broken ball
		for (const ball of this.#balls)
			if (ball.sunk > 0) this.#draw_broken_ball(ball);

		for (const pile of this.#piles) this.#draw_pile(pile);

		for (const ball of this.#balls)
			if (ball.sunk === 0) this.#draw_ball(ball);

		context.fillStyle = this.#palette.snow;
		context.beginPath();
		for (const clump of this.#clumps) Desert_Snow.#add_chip(context, clump, clump.x, clump.y);
		context.fill();

		// Each grain fades on its own, so each needs its own fill
		for (const grain of this.#powder) {
			context.globalAlpha = 1 - grain.age / grain.life;
			context.beginPath();
			Desert_Snow.#add_chip(context, grain, grain.x, grain.y);
			context.fill();
		}
		context.restore();
	}

	#draw_pile(pile) {
		const context = this.#pile_context;
		context.save();
		context.globalAlpha = pile.opacity;
		// Puts 0, 0 at the left end of the snow, at the level of the element's top edge
		context.translate(pile.x, pile.y);

		// Faint shadow of the lip, only on the element itself
		const inset = Math.max(0, -pile.start) + 1;
		context.save();
		context.beginPath();
		context.rect(inset, 0, pile.width - inset * 2, Desert_Snow.#pile_lip * 2);
		context.clip();
		context.translate(0, 2);
		this.#trace_pile(pile);
		context.fillStyle = "rgba(20, 30, 60, 0.14)";
		context.fill();
		context.restore();

		const shading = context.createLinearGradient(0, -Math.max(...pile.heights) * Desert_Snow.#pile_shade, 0, Desert_Snow.#pile_lip);
		shading.addColorStop(0, this.#palette.snow);
		shading.addColorStop(1, this.#palette.snow_shade);
		this.#trace_pile(pile);
		context.fillStyle = shading;
		context.fill();
		context.restore();
	}

	// Left to right along the surface, then back along the wavy lip
	#trace_pile(pile) {
		const context = this.#pile_context;
		const last_column = pile.heights.length - 1;

		context.beginPath();
		context.moveTo(0, this.#lip_depth(pile, 0));
		// At the page's edge the snow is cut off. A rounded end goes straight up from the lip and curves over.
		if (!pile.round_left) context.lineTo(0, -this.#column_height(pile, 0));

		// Curving through the midpoints rounds off the corners between columns
		for (let i = 1; i < last_column - 1; i++) {
			const x = i * pile.column_width;
			const height = this.#column_height(pile, i);
			const next_height = this.#column_height(pile, i + 1);
			// At a rounded end the curve bends where the line through the next two columns meets the side
			if (i === 1 && pile.round_left) context.quadraticCurveTo(0, Math.min(0, next_height - height * 2), x + pile.column_width / 2, -(height + next_height) / 2);
			else context.quadraticCurveTo(x, -height, x + pile.column_width / 2, -(height + next_height) / 2);
		}

		const last_height = this.#column_height(pile, last_column - 1);
		const previous_height = this.#column_height(pile, last_column - 2);
		if (pile.round_right) context.quadraticCurveTo(pile.width, Math.min(0, previous_height - last_height * 2), pile.width, this.#lip_depth(pile, last_column));
		else context.quadraticCurveTo(pile.width - pile.column_width, -last_height, pile.width, -this.#column_height(pile, last_column));

		for (let i = last_column; i >= 0; i--) context.lineTo(i * pile.column_width, this.#lip_depth(pile, i));
		context.closePath();
	}

	// How far the snow hangs over the element. Thin snow barely hangs, and neither do the rounded ends.
	#lip_depth(pile, column) {
		// Moves along when the pile slides
		const x = column * pile.column_width - pile.slipped;
		const wave = 3.6 + 1.7 * Math.sin(x / 47 + pile.phases[2]) + 1.2 * Math.sin(x / 21 + pile.phases[3]);
		return wave * Math.min(1, pile.heights[column] / 10) * (0.4 + 0.6 * this.#edge_scale(pile, column));
	}

	#draw_ball(ball) {
		const context = this.#pile_context;
		// A little lower than it is, so in deep snow it looks pressed in instead of balancing on top
		const snow_height = ball.pile ? ball.pile.y - this.#surface_y(ball.pile, ball.x) : 0;
		const center_y = ball.y + Math.min(ball.radius, snow_height) * 0.2;
		// Lit from above, so the shading doesn't turn with the ball
		const shading = context.createLinearGradient(0, center_y - ball.radius, 0, center_y + ball.radius);
		shading.addColorStop(0.5, this.#palette.snow);
		shading.addColorStop(1, this.#palette.snow_shade);
		this.#trace_ball(ball, center_y);
		context.fillStyle = shading;
		context.fill();
	}

	/*
		It turns into the rounded top of a pile: its center sinks below the snow while its sides move out.
		In the end the part that still shows has the shape of the bump that #sink_ball() has added by then.
	*/
	#draw_broken_ball(ball) {
		const {pile, radius, sunk} = ball;
		const context = this.#pile_context;
		const area = this.#pile_area;
		const center_y = ball.y + radius * 2 * sunk;
		const half_height = radius * (1 + Math.PI / Desert_Snow.#ball_pile_reach * sunk);

		// Each side grows to 2.5 radii, or up to a rounded end if that's closer
		const full_width = radius * 2.5;
		const left_room = pile.round_left ? Desert_Snow.#clamp(ball.x - pile.x, 0, full_width) : full_width;
		const right_room = pile.round_right ? Desert_Snow.#clamp(pile.x + pile.width - ball.x, 0, full_width) : full_width;
		const left_width = radius + (left_room - radius) * sunk ** 2;
		const right_width = radius + (right_room - radius) * sunk ** 2;

		context.save();

		// Only above the element's edge
		context.beginPath();
		context.rect(area.left, area.top, area.width, pile.y - area.top);
		context.clip();

		context.beginPath();
		context.ellipse(ball.x, center_y, right_width, half_height, 0, -Math.PI / 2, Math.PI / 2);
		context.ellipse(ball.x, center_y, left_width, half_height, 0, Math.PI / 2, Math.PI * 1.5);
		context.fillStyle = this.#palette.snow;
		context.fill();
		context.restore();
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

customElements.define("x-background-desert-snow", Desert_Snow);

window.x["Desert_Snow"] = Desert_Snow;

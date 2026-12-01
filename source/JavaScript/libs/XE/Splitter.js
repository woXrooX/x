/*
	<column class="splitter_pane"></column>
	<x-splitter axis="x" name="left"></x-splitter>
	<column class="splitter_fill"></column>

	Dragging the splitter resizes the neighbouring .splitter_pane, the .splitter_fill pane takes the rest. Double-click resets it.
	axis="x" resizes widths (in a <row>), axis="y" resizes heights (in a <column>).
	Per pane, --splitter-default, --splitter-min and --splitter-max override the defaults below.
	A named splitter saves its size per page in localStorage under "x.XE.Splitter", as {page: {name: size}}. Names are unique per page.
*/

export default class Splitter extends HTMLElement {
	/////////////////////////// Static

	/////////// Variables

	static #AXES = {
		'x': {
			"coordinate": "clientX",
			"size": "width",
			"start": "left",
			"gap": "columnGap"
		},
		'y': {
			"coordinate": "clientY",
			"size": "height",
			"start": "top",
			"gap": "rowGap"
		}
	};

	static #STORAGE_KEY = "x.XE.Splitter";

	static #style_sheet = new CSSStyleSheet();


	//// Static initialization blocks

	static {
		/*
			Added to the page once, not to a shadow root: it styles the panes and the page too, and @property only works at the document level.
			A layer of its own, after Core.css: it wins over Core's classes where both apply, and plain page CSS still wins over it.
			The tokens have fallbacks, so it works without Core.css too.
		*/
		Splitter.#style_sheet.replaceSync(`
			/* Not inherited: a nested pane never picks up its parent pane's size */
			@property --splitter-size {
				syntax: "*";
				inherits: false;
			}

			@layer x_splitter {
				x-splitter { display: none; }

				/* Below Core's small-screen breakpoint the panes stack, so there is nothing to resize */
				@media (width > 600px) {
					.splitter_pane {
						--splitter-default: 300px;
						--splitter-min: 200px;
						--splitter-max: 100%;

						flex: 0 0 clamp(var(--splitter-min), var(--splitter-size, var(--splitter-default)), var(--splitter-max));
						box-sizing: border-box;
						min-width: 0;
						min-height: 0;
					}

					.splitter_fill {
						flex: 1 1 0;
						min-width: 0;
						min-height: 0;
					}

					x-splitter {
						display: block;
						position: relative;
						z-index: 1;
						flex: 0 0 0;
						align-self: stretch;
						touch-action: none;
					}

					/* The row's gap shows up on both sides of the splitter: these margins take one back out */
					x-splitter[axis="x"] {
						margin-inline: calc(var(--splitter-gap) / -2);
						cursor: col-resize;
					}

					x-splitter[axis="y"] {
						margin-block: calc(var(--splitter-gap) / -2);
						cursor: row-resize;
					}

					/* Grab area: wider than the line, wider still for fingers */
					x-splitter::before {
						content: "";
						position: absolute;
					}

					x-splitter[axis="x"]::before { inset: 0 -0.3rem; }
					x-splitter[axis="y"]::before { inset: -0.3rem 0; }

					@media (pointer: coarse) {
						x-splitter[axis="x"]::before { inset: 0 -0.75rem; }
						x-splitter[axis="y"]::before { inset: -0.75rem 0; }
					}

					/* The line, shown on hover and while dragging */
					x-splitter::after {
						content: "";
						position: absolute;
						background-color: var(--color-brand, Highlight);
						border-radius: var(--radius, 5px);
						opacity: 0;
						transition: opacity var(--transition-velocity, 200ms);
					}

					x-splitter[axis="x"]::after { inset: 0 -1px; }
					x-splitter[axis="y"]::after { inset: -1px 0; }

					x-splitter:hover::after,
					x-splitter.dragging::after { opacity: 1; }

					/* While dragging: no text selection, and the resize cursor everywhere */
					:root:has(x-splitter.dragging),
					:root:has(x-splitter.dragging) * {
						-webkit-user-select: none !important;
						user-select: none !important;
					}

					:root:has(x-splitter.dragging[axis="x"]),
					:root:has(x-splitter.dragging[axis="x"]) * { cursor: col-resize !important; }

					:root:has(x-splitter.dragging[axis="y"]),
					:root:has(x-splitter.dragging[axis="y"]) * { cursor: row-resize !important; }
				}
			}
		`);

		document.adoptedStyleSheets.push(Splitter.#style_sheet);
	}


	/////////// Helpers

	static #load() {
		return JSON.parse(localStorage.getItem(Splitter.#STORAGE_KEY)) ?? {};
	}


	/////////////////////////// Object

	/////////// Variables

	// Set while dragging, null otherwise.
	#drag = null;


	/////////// APIs

	constructor() {
		super();

		// Listeners live on the element itself, so swapping the page garbage-collects everything.
		this.addEventListener("pointerdown", event => this.#pointer_down(event));
		this.addEventListener("pointermove", event => this.#pointer_move(event));
		this.addEventListener("lostpointercapture", event => this.#drag_end(event));
		this.addEventListener("dblclick", () => this.#reset());
	}

	connectedCallback() {
		// Whatever gap the row uses, for the margins that take it back out
		const GAP = getComputedStyle(this.parentElement)[this.#axis()["gap"]];

		this.style.setProperty("--splitter-gap", GAP);


		// Restored on connect, so the page is painted with it right away
		const PANE = this.#pane();
		const SIZE = Splitter.#load()[window.x.Router.current_route.name]?.[this.getAttribute("name")];

		if (PANE != null && SIZE != undefined) this.#write(PANE, SIZE);
	}


	/////////// Helpers

	#pointer_down(event) {
		if (event.button != 0 || this.#drag != null) return;


		const PANE = this.#pane();

		if (PANE == null) return;


		const AXIS = this.#axis();

		this.setPointerCapture(event.pointerId);

		this.#drag = {
			"pane": PANE,
			"axis": AXIS,
			"direction": this.#direction(PANE, AXIS),
			"pointer_id": event.pointerId,
			"pointer_start": event[AXIS["coordinate"]],
			"size_start": this.#size(PANE, AXIS),
			"moved": false
		};

		this.classList.add("dragging");
	}

	#pointer_move(event) {
		if (this.#drag == null || event.pointerId != this.#drag["pointer_id"]) return;


		// Measured from the drag start, so after hitting a limit the handle waits for the cursor instead of drifting.
		const DELTA = event[this.#drag["axis"]["coordinate"]] - this.#drag["pointer_start"];

		this.#write(this.#drag["pane"], this.#drag["size_start"] + DELTA * this.#drag["direction"]);
		this.#drag["moved"] = true;
	}

	// lostpointercapture follows both pointerup and pointercancel.
	#drag_end(event) {
		if (this.#drag == null || event.pointerId != this.#drag["pointer_id"]) return;


		// A click without movement changes nothing.
		// Writing back the size as rendered keeps the stored value within the limits.
		if (this.#drag["moved"]) {
			const SIZE = Math.round(this.#size(this.#drag["pane"], this.#drag["axis"]));

			this.#write(this.#drag["pane"], SIZE);
			this.#save(SIZE);
		}

		this.#drag = null;
		this.classList.remove("dragging");
	}

	// Back to the pane's default size
	#reset() {
		this.#pane()?.style.removeProperty("--splitter-size");
		this.#save(null);
	}

	// Saves the size for the current page; null forgets it. Splitters without a name aren't saved.
	#save(size) {
		const PAGE = window.x.Router.current_route.name;
		const NAME = this.getAttribute("name");

		if (PAGE == null || NAME == null) return;


		const SIZES = Splitter.#load();

		if (size == null) delete SIZES[PAGE]?.[NAME];

		else {
			SIZES[PAGE] ??= {};
			SIZES[PAGE][NAME] = size;
		}

		localStorage.setItem(Splitter.#STORAGE_KEY, JSON.stringify(SIZES));
	}

	#write(pane, size) {
		pane.style.setProperty("--splitter-size", `${Math.round(size)}px`);
	}

	// The neighbouring .splitter_pane, the previous one first.
	#pane() {
		const PREVIOUS = this.previousElementSibling;
		const NEXT = this.nextElementSibling;

		if (PREVIOUS?.classList.contains("splitter_pane")) return PREVIOUS;
		if (NEXT?.classList.contains("splitter_pane")) return NEXT;

		return null;
	}

	#axis() {
		const AXIS = Splitter.#AXES[this.getAttribute("axis")];

		if (AXIS == undefined)
			throw new Error(`x-splitter: axis must be "x" or "y", got "${this.getAttribute("axis")}"`);

		return AXIS;
	}

	// 1 if the pane is before the splitter on screen (left/top), -1 if after.
	// Screen positions rather than DOM order, so right-to-left layouts just work.
	#direction(pane, axis) {
		const PANE_START = pane.getBoundingClientRect()[axis["start"]];
		const SPLITTER_START = this.getBoundingClientRect()[axis["start"]];

		return PANE_START < SPLITTER_START ? 1 : -1;
	}

	#size(pane, axis) {
		return pane.getBoundingClientRect()[axis["size"]];
	}
};


window.customElements.define("x-splitter", Splitter);

window.x["Splitter"] = Splitter;

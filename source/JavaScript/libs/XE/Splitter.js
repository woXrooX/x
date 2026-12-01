/*
	<column class="splitter_pane width-25"></column>
	<x-splitter axis="x" name="left"></x-splitter>
	<column class="splitter_fill min-width-50"></column>

	Dragging the splitter resizes the neighbouring .splitter_pane, the .splitter_fill pane takes the rest. Double-click resets it.
	axis="x" resizes widths (in a <row>), axis="y" resizes heights (in a <column>).
	A pane starts at its own width and stays within its min-width and max-width (heights for axis="y"), so Core's sizing classes set them.
	Without them, a pane starts at 300px and stays between 200px and 100%.
	A fill's min-width (min-height) stops a drag from pushing it smaller. A narrow window can still squeeze it, instead of the row overflowing.
	Core's sizing classes apply at every screen width: below 600px, where the panes stack, add the s- variant too, like s-width-100.
	While dragging, the splitter has .dragging and the pane it resizes has .splitter_resizing.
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
			Two layers, so Core.css needs no changes:
				The defaults join Core's own layout layer. Core.css declares it right before its sizing classes, so classes like width-25 and min-width-50 win over the defaults.
				The mechanics get a layer of their own, after Core.css: Core's classes can't break the resizing, and plain page CSS still wins over both.
			Without Core.css both layers are created here in the same order, and the tokens have fallbacks, so it works too.
		*/
		Splitter.#style_sheet.replaceSync(`
			/* Not inherited: a nested pane never picks up its parent pane's size */
			@property --splitter-size {
				syntax: "*";
				inherits: false;
			}

			@layer Core.layout {
				/* Below Core's small-screen breakpoint the panes stack, so there is nothing to resize */
				@media (width > 600px) {
					:has(> x-splitter[axis="x"]) > .splitter_pane {
						width: 300px;
						min-width: 200px;
						max-width: 100%;
					}

					:has(> x-splitter[axis="y"]) > .splitter_pane {
						height: 300px;
						min-height: 200px;
						max-height: 100%;
					}

					/* A fill's minimum while dragging, unless a class like min-width-50 sets one */
					:has(> x-splitter[axis="x"]) > .splitter_fill { min-width: 0; }
					:has(> x-splitter[axis="y"]) > .splitter_fill { min-height: 0; }
				}
			}

			@layer x_splitter {
				x-splitter { display: none; }

				@media (width > 600px) {
					/*
						Panes never shrink on their own, so the size you drag to is the size you get.
						Until a size is saved the basis is auto, so the pane starts at its own width (or height).
					*/
					.splitter_pane {
						flex: 0 0 var(--splitter-size, auto);
						box-sizing: border-box;
					}

					.splitter_fill { flex: 1 1 0; }

					/*
						A fill's minimum only holds while dragging: it stops the drag there, but a narrow window can still squeeze the fill instead of the row overflowing.
						revert-layer hands the value back to the layers below, where a class like min-width-50 sets it.
					*/
					:has(> x-splitter[axis="x"]) > .splitter_fill { min-width: 0; }
					:has(> x-splitter[axis="y"]) > .splitter_fill { min-height: 0; }
					:has(> x-splitter.dragging[axis="x"]) > .splitter_fill { min-width: revert-layer; }
					:has(> x-splitter.dragging[axis="y"]) > .splitter_fill { min-height: revert-layer; }

					/* While dragging, only the pane being resized can shrink: it stops where a fill reaches its minimum, and nothing else moves */
					:has(> x-splitter.dragging) > :not(.splitter_resizing) { flex-shrink: 0; }
					.splitter_pane.splitter_resizing { flex-shrink: 1; }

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

		// While dragging, a fill's minimum holds and only this pane can shrink, so the drag stops there.
		PANE.classList.add("splitter_resizing");
		this.classList.add("dragging");

		// Measured after the classes are on: if a narrow window had squeezed a fill below its minimum, the pane has just made room for it.
		this.#drag = {
			"pane": PANE,
			"axis": AXIS,
			"direction": this.#direction(PANE, AXIS),
			"pointer_id": event.pointerId,
			"pointer_start": event[AXIS["coordinate"]],
			"size_start": this.#size(PANE, AXIS),
			"moved": false
		};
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
		// Writing back the size as rendered keeps the stored value within the limits, a fill's minimum included, so it happens before the classes come off.
		if (this.#drag["moved"]) {
			const SIZE = Math.round(this.#size(this.#drag["pane"], this.#drag["axis"]));

			this.#write(this.#drag["pane"], SIZE);
			this.#save(SIZE);
		}

		this.#drag["pane"].classList.remove("splitter_resizing");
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

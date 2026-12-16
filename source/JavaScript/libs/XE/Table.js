/*
	<x-table>: a table built from JSON, with search, sort, pages, CSV and checkboxes.

	It's ready right away: the JSON is validated, rows included, and every method works before the table is in the DOM.
	It draws itself once appended to the DOM, with every change made until then.

	Unknown keys are ignored at every level; only the keys shown here are read.
	Switches ("searchable", "downloadable", "checkable" "enabled", a column's "sortable") are on only when true; any other value means off.


	//// Build

	// x.Table.build(JSON): the JSON is the only argument, classes included
	const table = x.Table.build({
		// Optional. Becomes the element's id, so outside code can reach its rows: x-table#users tr#row_12. Also names the CSV: users.csv
		"id": "users",

		// Optional, and so is each key. Space-separated classes, added as given to each element's own; trusted, not checked.
		"classes": {
			// On the <x-table> itself
			"host": "width-100",

			// On the <main class="table-container"> around the <table>
			"container_table": "table-column-dividers",

			// On the <table>
			"table": "table-layout-fixed"
		},

		// Optional, HTML
		"caption": "Users",

		// Optional. Adds the page size picker and the footer: a number or "all"; an invalid number becomes 10
		"page_size": 10,

		// Optional switch. Typing "title:value" searches inside the column whose head shows "title", e.g. "price:125"
		"searchable": true,

		// Optional switch. Downloads the matched rows as CSV, all pages
		"downloadable": true,

		// Optional. Adds a checkbox column
		"checkable": {
			// Switch
			"enabled": true,

			// Optional. Which rows start checked: "all" or [id, ...]; unknown ids are ignored.
			// Only for the rows the table starts with; rows added later use their own "checked".
			// Validated even while "enabled" is off, so a mistake shows up either way.
			"checked": [12, 15]
		},

		// At least one. A column holds what it does; "head" and "foot" hold what their cells show
		"columns": [
			{
				// Unique; names this column's cell in each row's "data"
				"key": "price",

				// Optional switch
				"sortable": true,

				// The title: HTML or a number
				"head": {"title": x.Lang.use("price")},

				// Optional, HTML or a number. The foot row shows while any column has a foot; the others get an empty cell
				"foot": {"content": "<b>250 000</b>"}
			}
		],

		// Optional
		"rows": [
			{
				// Unique, compared as strings: 12 and "12" are the same row
				"id": 12,

				// Optional, on the <tr>
				"classes": "new",

				// Optional, true or false: this row's starting state, which wins over "checkable" "checked"
				"checked": true,

				// One cell per column, by column "key", in any order
				"data": {
					// A cell needs "value", "formatted_value" or both
					"price": {
						// Sorted and searched: a string, number, boolean, array or null; null is empty and sorts last
						"value": 125000,

						// Optional, HTML or a number: shown instead of "value"
						"formatted_value": "<b>125 000</b>",

						// Optional, on the <td>
						"classes": "sale"
					}
				}
			}
		]
	});

	// The inline form: the JSON is its content, so its methods throw until it's appended to the DOM
	<x-table>{"columns": [...], "rows": [...]}</x-table>


	//// Rows

	// Needs a cell for every column. Throws on a duplicate id or a bad cell.
	table.add_row({
		"id": 16,
		"data": {
			"price": {"value": 99000}
		}
	});

	// Merges: "classes" and each given cell replace the current ones; the rest, and the checked state, stay as they were.
	// "data" can hold any of the columns, or be left out. Returns false when there's no such row.
	table.update_row({
		"id": 12,
		"data": {
			"price": {"value": 130000}
		}
	});

	// Returns false when there's no such row
	table.remove_row(12);

	// A copy, {"id", "classes", "data"}, or null when there's no such row
	table.get_row(12);


	//// Columns

	// Throws on a duplicate key or a bad cell, before anything changes. A "title:value" search is matched again, since the new title may fit it.
	table.add_column({
		// As in "columns"
		"key": "discount",
		"sortable": true,
		"head": {"title": x.Lang.use("discount")},

		// Optional, read only here. The column it goes in front of; at the end when left out or unknown
		"insert_before": "right_actions",

		// Optional, read only here. Its cells for the rows already there, by row id, the way a row's "data" goes by column "key".
		// Rows left out get an empty cell; unknown ids are ignored.
		"data": {
			"12": {"value": 10},
			"15": {"value": 0}
		}
	});

	// The column's cell leaves every row. A sort by it is cleared; a "title:value" search is matched again.
	// Returns false when there's no such column, and throws on the last one: a table needs at least one.
	table.remove_column("discount");


	//// Checkboxes: these throw unless "checkable" is enabled

	// [{"id", "classes", "data"}, ...] in insertion order, including rows the search hides
	table.get_checked_rows();

	// true or false. Returns false when there's no such row.
	table.set_checked(12, true);

	table.uncheck_all();

	// Fires on every change, not at the start: event.detail.count is how many rows are checked
	table.addEventListener("check_change", (event) => {});


	//// Lang keys it uses

	all, type_to_search, download_as_CSV, no_data, no_matches,
	page_of_total, total_rows, matched_rows,
	select_row, select_all, checked_rows
*/


import { download_CSV } from "/JavaScript/modules/parser/CSV.js";

export default class Table extends HTMLElement {
	/////////////////////////// Static

	/////////// Variables

	// Only ever increments, so every live table keeps a unique internal ID
	static #last_ID = 0;

	static #sort_directions = Object.freeze({ASC: "ASC", DESC: "DESC"});

	static #collator = new Intl.Collator(undefined, {numeric: true, sensitivity: "base"});


	/////////// APIs

	static build(JSON) {
		const table = document.createElement("x-table");

		table.set_JSON(JSON);

		return table;
	}


	/////////// Helpers

	// Row ids are compared as strings, so 123 and "123" are the same row
	static #normalize_id(id) {
		if (typeof(id) === "number" && Number.isFinite(id)) return String(id);
		if (typeof(id) === "string" && id !== '') return id;

		throw new TypeError(`Table: "id" must be a non-empty string or a finite number.`);
	}

	static #parse_page_size(value) {
		if (value === undefined || value === false || value === "all") return "all";

		const page_size = parseInt(value);

		if (Number.isNaN(page_size) || page_size <= 0) return 10;

		return page_size;
	}

	// "key" is the cell's column key, named in the errors
	static #validate_cell(key, cell) {
		if (cell === null || typeof(cell) !== "object" || Array.isArray(cell))
			throw new TypeError(`Table: cell "${key}" must be an object like {"value": ..., "formatted_value": ...}.`);

		if (cell["value"] === undefined && cell["formatted_value"] === undefined)
			throw new TypeError(`Table: cell "${key}" needs a "value", a "formatted_value", or both.`);

		if (cell["value"] !== null && typeof(cell["value"]) === "object" && !Array.isArray(cell["value"]))
			throw new TypeError(`Table: the "value" of cell "${key}" can't be an object; display it through "formatted_value" instead.`);

		if (cell["formatted_value"] !== undefined && typeof(cell["formatted_value"]) !== "string" && typeof(cell["formatted_value"]) !== "number")
			throw new TypeError(`Table: the "formatted_value" of cell "${key}" must be a string or a number.`);

		if ("classes" in cell && typeof(cell["classes"]) !== "string")
			throw new TypeError(`Table: the "classes" of cell "${key}" must be a string.`);
	}

	/*
		A column holds what it does; "head" and "foot" hold what their cells show, so options for those cells, like classes, go there.
		Only what's required is checked; unknown keys are ignored. The key's uniqueness is checked by the caller, which knows the other columns.
	*/
	static #validate_column(column) {
		if (column === null || typeof(column) !== "object" || Array.isArray(column))
			throw new TypeError(`Table: every column must be an object like {"key": ..., "head": {"title": ...}}.`);

		if (typeof(column["key"]) !== "string" || column["key"] === '')
			throw new TypeError(`Table: every column needs a "key", a non-empty string.`);

		const key = column["key"];
		const head = column["head"];

		if (head === null || typeof(head) !== "object" || Array.isArray(head))
			throw new TypeError(`Table: column "${key}" needs a "head" like {"title": ...}.`);

		if (typeof(head["title"]) !== "string" && typeof(head["title"]) !== "number")
			throw new TypeError(`Table: the "head" of column "${key}" needs a "title", a string or a number.`);

		if (!("foot" in column)) return;

		const foot = column["foot"];

		if (foot === null || typeof(foot) !== "object" || Array.isArray(foot))
			throw new TypeError(`Table: the "foot" of column "${key}" must be an object like {"content": ...}.`);

		if (typeof(foot["content"]) !== "string" && typeof(foot["content"]) !== "number")
			throw new TypeError(`Table: the "foot" of column "${key}" needs a "content", a string or a number.`);
	}

	// "formatted_value" always wins for display (as HTML); otherwise the raw value is shown as plain text
	static #create_cell(cell) {
		const td = document.createElement("td");

		if (cell["formatted_value"] !== undefined) td.innerHTML = cell["formatted_value"];
		else td.textContent = Table.#raw_text(cell["value"]);

		if (cell["classes"] !== undefined) td.className = cell["classes"];

		return td;
	}

	// Displayed text of a <td>, used by search and CSV
	static #cell_text(td) {
		return td.textContent.replace(/\s+/g, ' ').trim();
	}

	// A raw value as text, used by search, sort and plain display. Lists become comma-separated.
	static #raw_text(value) {
		if (value === null || value === undefined) return '';
		if (Array.isArray(value)) return value.join(", ");

		return String(value);
	}

	static #is_empty_value(value) {
		return Table.#raw_text(value).trim() === '';
	}

	static #to_number(value) {
		if (typeof(value) === "number") return Number.isFinite(value) ? value : null;
		if (typeof(value) !== "string" || value.trim() === '') return null;

		const number = Number(value);

		return Number.isNaN(number) ? null : number;
	}

	// Total order of raw values: numbers first (numerically), then text (natural, case-insensitive)
	static #compare_values(a, b) {
		const a_number = Table.#to_number(a);
		const b_number = Table.#to_number(b);

		if (a_number !== null && b_number !== null) return a_number - b_number;
		if (a_number !== null) return -1;
		if (b_number !== null) return 1;

		return Table.#collator.compare(Table.#raw_text(a), Table.#raw_text(b));
	}

	static #escape_regex(value) {
		return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	}

	/*
		Adds a range for every match of "regex" in the text nodes under "root".
		StaticRange, not Range: the document tracks every live Range and checks each one whenever a node is removed,
		so thousands of matches slowed down every row move.
		Static ranges don't follow DOM changes; #apply_search_highlights rebuilds them on every draw instead.
		A cell edited in place, outside the API, keeps its old highlight until the next draw.
	*/
	static #add_highlight_ranges(highlight, root, regex) {
		const tree_walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);

		while (tree_walker.nextNode()) {
			const node = tree_walker.currentNode;

			for (const match of node.textContent.matchAll(regex)) {
				const range = new StaticRange({
					startContainer: node,
					startOffset: match.index,
					endContainer: node,
					endOffset: match.index + match[0].length
				});

				highlight.add(range);
			}
		}
	}


	/////////////////////////// Object

	/////////// Variables

	#ID = 0;
	#highlight_name = '';

	// Data ready: the JSON is accepted and the records exist, so the methods work before the table is in the DOM
	#is_initialized = false;

	// DOM ready: built on the first connect; until then changes only touch the records
	#is_rendered = false;

	// The given JSON, read while setting up the data and the DOM. The columns live in #columns from then on.
	#JSON = false;

	/*
		The table's own columns, in display order: {key, title, sortable, has_foot, th, sort_icon, foot_cell}.
		The only place that knows the column order; everything else finds a column by its "key".
		Built from the given columns, so outside code can't change them by mutating what it passed.
	*/
	#columns = [];

	// Column "key" -> column
	#column_by_key = new Map();

	// Data <th> -> column, for the delegated sort click listener. The select-all <th> isn't in it.
	#column_by_head_cell = new WeakMap();

	/*
		Master data: normalized id -> {normalized_id, id, classes, data, tr, cells, checkbox, order}. Map keeps insertion order.
		"data" holds the cells and "cells" their <td>s, both Maps keyed by column "key".
		The Maps' own order means nothing; walk "#columns" for the display order.
		The <tr> holds the <td>s in "#columns" order, and can hold more, like the checkbox cell.
	*/
	#records = new Map();
	#next_order = 0;

	// Records matching the search, in display order (sort, then insertion order)
	#view = [];

	// {value, column_key, column_value} or null
	#search = null;

	// {column_key, direction} or null
	#sort = null;

	#is_checkable = false;

	// Normalized ids of the checked rows. This is the truth; each row's checkbox only reflects it.
	#checked_row_ids = new Set();

	// Row checkbox -> record, for the delegated change listener
	#record_by_checkbox = new WeakMap();

	#page_size = "all";
	#current_page = 1;

	#batch_size = 100;
	#drawn_count = 0;
	#lazy_draw_observer = null;
	#lazy_draw_loader_element = null;
	#empty_state_element = null;

	#header_element = null;
	#main_element = null;
	#tbody_element = null;
	#footer_element = null;
	#pagination_elements = null;
	#check_all_element = null;
	#foot_row_element = null;
	#foot_spacer_element = null;


	/////////// APIs

	constructor() {
		super();

		Table.#last_ID += 1;
		this.#ID = Table.#last_ID;
		this.#highlight_name = `x-table-${this.#ID}`;
	}

	connectedCallback() {
		if (this.#is_rendered === true) {
			// Re-attached after being moved in the DOM: resume lazy draw and highlights
			this.#sync_lazy_draw_loader();
			this.#apply_search_highlights();
			return;
		}

		// The inline form's JSON is its content, so its data is set up only now; Table.build() already did it
		if (this.#is_initialized === false) this.#init_data(this.#parse_inline_JSON());

		this.#init_DOM();
	}

	disconnectedCallback() {
		this.#lazy_draw_observer?.disconnect();
		CSS.highlights.delete(this.#highlight_name);
	}

	// The records are built from the first JSON; later calls are ignored
	set_JSON(value) {
		if (this.#is_initialized === true) return;

		this.#init_data(value);
	}

	add_row(row) {
		this.#assert_initialized();

		const record = this.#create_record(row);
		this.#records.set(record.normalized_id, record);

		this.#refresh();

		if (this.#checked_row_ids.has(record.normalized_id)) this.#dispatch_check_change();
	}

	update_row(row) {
		this.#assert_initialized();

		this.#validate_row(row, true);

		const record = this.#records.get(Table.#normalize_id(row["id"]));

		if (record === undefined) return false;

		/*
			Merges: "classes" and each given cell replace the current ones, anything left out stays as it was.
			The checked state is kept; a "checked" in the row only applies when the row is created.
		*/
		if ("classes" in row) {
			record.classes = row["classes"];
			record.tr.className = record.classes;
		}

		/*
			Each given cell gets a new <td> in place of its old one.
			The <tr>, the checkbox cell and the other cells stay, so they keep outside references and focus.
		*/
		for (const key of Object.keys(row["data"] ?? {})) {
			const cell = {...row["data"][key]};
			const td = Table.#create_cell(cell);

			record.cells.get(key).replaceWith(td);

			record.data.set(key, cell);
			record.cells.set(key, td);
		}

		this.#refresh();

		return true;
	}

	remove_row(id) {
		this.#assert_initialized();

		const record = this.#records.get(Table.#normalize_id(id));

		if (record === undefined) return false;

		this.#records.delete(record.normalized_id);

		const was_checked = this.#checked_row_ids.delete(record.normalized_id);

		this.#refresh();

		if (was_checked) this.#dispatch_check_change();

		return true;
	}

	get_row(id) {
		this.#assert_initialized();

		const record = this.#records.get(Table.#normalize_id(id));

		if (record === undefined) return null;

		return this.#export_row(record);
	}

	/*
		The column brings its cells for the rows already in the table, keyed by row id, the way a row brings its cells keyed by column.
		Everything is checked before anything changes, so a mistake leaves the table as it was.
	*/
	add_column(column) {
		this.#assert_initialized();

		Table.#validate_column(column);

		const key = column["key"];

		if (this.#column_by_key.has(key)) throw new Error(`Table: duplicate column key "${key}".`);

		const data = column["data"] ?? {};

		if (typeof(data) !== "object" || Array.isArray(data))
			throw new TypeError(`Table: the "data" of column "${key}" must be an object of cells keyed by row id.`);

		// Only the rows the table has; ids that match no row are ignored
		for (const record of this.#records.values())
			if (Object.hasOwn(data, record.normalized_id)) Table.#validate_cell(key, data[record.normalized_id]);

		// Left out or unknown: at the end
		const before_column = this.#column_by_key.get(column["insert_before"]);
		const index = before_column === undefined ? this.#columns.length : this.#columns.indexOf(before_column);

		// The table's own record for it, built from the definition part: "key", "sortable", "head" and "foot"
		const new_column = this.#create_column(column);

		this.#columns.splice(index, 0, new_column);
		this.#column_by_key.set(key, new_column);

		/*
			Every row gets its cell, in front of the "insert_before" column's cell, or last.
			Shallow copies, so outside code can't change stored cells by mutating what it passed.
		*/
		for (const record of this.#records.values()) {
			const cell = Object.hasOwn(data, record.normalized_id) ? {...data[record.normalized_id]} : {value: null};
			const td = Table.#create_cell(cell);

			record.data.set(key, cell);
			record.cells.set(key, td);

			if (before_column === undefined) record.tr.append(td);
			else record.cells.get(before_column.key).before(td);
		}

		// Not in the DOM before the first draw; after() and before() do nothing then, and the first draw places the <th>
		if (before_column === undefined) this.#columns[index - 1].th.after(new_column.th);
		else before_column.th.before(new_column.th);

		// The search is matched again, as if just typed: the new title may be the first to fit its "title:"
		if (this.#search !== null) this.#search = this.#parse_search(this.#search.value);

		if (this.#is_rendered) {
			this.#sync_colspans();

			// Adds this column's foot cell, and the whole foot row if it's the first column with a foot
			this.#sync_foot_row();
		}

		this.#refresh();
	}

	// The column's cell leaves every row; the <tr>s and the other cells stay, so they keep outside references and focus
	remove_column(key) {
		this.#assert_initialized();

		if (typeof(key) !== "string" || key === '') throw new TypeError(`Table: a column "key" must be a non-empty string.`);

		const column = this.#column_by_key.get(key);

		if (column === undefined) return false;

		if (this.#columns.length === 1) throw new Error(`Table: can't remove "${key}", the last column; a table needs at least one.`);

		this.#columns.splice(this.#columns.indexOf(column), 1);
		this.#column_by_key.delete(key);

		for (const record of this.#records.values()) {
			record.cells.get(key).remove();

			record.data.delete(key);
			record.cells.delete(key);
		}

		// Not in the DOM before the first draw; remove() does nothing then
		column.th.remove();

		// A sort by this column is gone: back to insertion order
		if (this.#sort?.column_key === key) this.#sort = null;

		// The search is matched again, as if just typed: its "title:" may now point at another column, or none
		if (this.#search !== null) this.#search = this.#parse_search(this.#search.value);

		if (this.#is_rendered) {
			this.#sync_colspans();

			// Drops this column's foot cell, and the whole foot row if no column left has a foot
			this.#sync_foot_row();
		}

		this.#refresh();

		return true;
	}

	// In insertion order, including checked rows the current search hides
	get_checked_rows() {
		this.#assert_checkable();

		const rows = [];

		for (const record of this.#records.values())
			if (this.#checked_row_ids.has(record.normalized_id)) rows.push(this.#export_row(record));

		return rows;
	}

	// Returns false when there's no such row
	set_checked(id, checked) {
		this.#assert_checkable();

		if (typeof(checked) !== "boolean") throw new TypeError("Table: \"checked\" must be a boolean.");

		const record = this.#records.get(Table.#normalize_id(id));

		if (record === undefined) return false;

		if (this.#set_record_checked(record, checked)) {
			this.#render_check_state();
			this.#dispatch_check_change();
		}

		return true;
	}

	uncheck_all() {
		this.#assert_checkable();

		if (this.#checked_row_ids.size === 0) return;

		// Walks only the checked rows, not every record
		for (const normalized_id of this.#checked_row_ids) this.#records.get(normalized_id).checkbox.checked = false;

		this.#checked_row_ids.clear();

		this.#render_check_state();
		this.#dispatch_check_change();
	}


	/////////// Helpers

	//// Init

	// Everything that doesn't need the DOM. Runs as soon as the JSON is known: in set_JSON(), or on connect for the inline form.
	#init_data = (value) => {
		this.#accept_JSON(value);

		this.#page_size = Table.#parse_page_size(this.#JSON["page_size"]);
		this.#is_checkable = this.#JSON["checkable"]?.["enabled"] === true;

		// Columns first: every row is built from them
		for (const definition of this.#JSON["columns"]) {
			const column = this.#create_column(definition);

			this.#columns.push(column);
			this.#column_by_key.set(column.key, column);
		}

		// Which rows start checked: "all", the listed ids, or none. Validated in #accept_JSON.
		const default_checked = this.#is_checkable ? this.#JSON["checkable"]["checked"] : undefined;
		const default_checked_row_ids = Array.isArray(default_checked) ? new Set(default_checked.map((id) => Table.#normalize_id(id))) : null;

		for (const row of this.#JSON["rows"] ?? []) {
			const record = this.#create_record(row);
			this.#records.set(record.normalized_id, record);

			const is_default_checked = default_checked === "all" || default_checked_row_ids?.has(record.normalized_id) === true;

			// A row's own "checked" wins over the table default
			if (this.#is_checkable && !("checked" in row) && is_default_checked) this.#set_record_checked(record, true);
		}

		this.#is_initialized = true;
	};

	// Everything that needs the DOM. Runs on the first connect and draws the records as they are by then.
	#init_DOM = () => {
		this.#build_DOM();
		this.#init_body_helpers();

		this.#listen_to_page_size_change();
		this.#listen_to_search_typing();
		this.#listen_to_CSV_download_click();
		this.#listen_to_sort_clicks();
		this.#listen_to_pagination_clicks();
		this.#listen_to_check_changes();

		this.#is_rendered = true;

		this.#refresh(1);
	};

	#parse_inline_JSON = () => {
		try { return JSON.parse(this.textContent); }
		catch (error) { throw new TypeError("Table: content is not valid JSON."); }
	};

	#accept_JSON = (value) => {
		if (value === null || typeof(value) !== "object" || Array.isArray(value))
			throw new TypeError("Table: JSON must be an object.");

		if (!Array.isArray(value["columns"]) || value["columns"].length === 0)
			throw new TypeError(`Table: "columns" must be a non-empty array.`);

		const column_keys = new Set();

		for (const column of value["columns"]) {
			Table.#validate_column(column);

			if (column_keys.has(column["key"])) throw new TypeError(`Table: duplicate column key "${column["key"]}".`);

			column_keys.add(column["key"]);
		}

		if ("rows" in value && !Array.isArray(value["rows"])) throw new TypeError(`Table: "rows" must be an array.`);

		if ("checkable" in value) this.#validate_checkable(value["checkable"]);

		// Our own id, known to outside code: x-table#users tr#row_123
		if ("id" in value) this.id = Table.#normalize_id(value["id"]);

		// Not in the template, so appended to the classes the element already has, like the inline form's class attribute
		if (value["classes"]?.["host"]) this.className += ` ${value["classes"]["host"]}`;

		this.#JSON = value;
	};

	/*
		Validated even when disabled, so a mistake in its "checked" shows up whichever way the switch is set.
		"enabled" itself is a switch: on only when true, anything else means off. Unknown keys are ignored.
	*/
	#validate_checkable = (checkable) => {
		if (checkable === null || typeof(checkable) !== "object" || Array.isArray(checkable))
			throw new TypeError("Table: \"checkable\" must be an object like {\"enabled\": true, \"checked\": \"all\"}.");

		if (!("checked" in checkable) || checkable["checked"] === "all") return;

		if (!Array.isArray(checkable["checked"]))
			throw new TypeError("Table: \"checkable\" \"checked\" must be \"all\" or an array of row ids.");

		// Throws for an id that isn't a non-empty string or a finite number
		for (const id of checkable["checked"]) Table.#normalize_id(id);
	};

	#assert_initialized = () => {
		if (this.#is_initialized === false)
			throw new Error("Table: not initialized yet, create it with Table.build(), or append the inline form to the DOM first.");
	};

	#assert_checkable = () => {
		this.#assert_initialized();

		if (this.#is_checkable === false)
			throw new Error("Table: not checkable, enable it with \"checkable\": {\"enabled\": true}.");
	};


	//// Columns

	/*
		Built once per column and kept for its whole life, like a row's <tr>.
		The title is parsed in its own element, so even broken HTML in it can't swallow the sort icon.
		The icon goes in as HTML, like before, so the <x-svg> sets itself up and draws only once the table is in the DOM.
		Every column gets a foot cell, empty without a "foot", so the cells stay under their columns whichever ones have a foot.
	*/
	#create_column = (definition) => {
		const key = definition["key"];
		// Sorting is opt-in: only true turns it on
		const sortable = definition["sortable"] === true;
		const title = definition["head"]["title"];
		const has_foot = "foot" in definition;

		const row = document.createElement("row");
		row.className = `${sortable ? "cursor-pointer " : ''}gap-0-5 flex-row align-items-center justify-content-flex-start`;
		row.innerHTML = title;

		let sort_icon = null;

		if (sortable) {
			row.insertAdjacentHTML("beforeend", `<x-svg class="text-size-1-5em" name="sort_ASC" toggle="sort_DESC"></x-svg>`);
			sort_icon = row.lastElementChild;
		}

		const th = document.createElement("th");
		th.append(row);

		const foot_cell = document.createElement("td");

		if (has_foot) foot_cell.innerHTML = definition["foot"]["content"];

		const column = {key, title, sortable, has_foot, th, sort_icon, foot_cell};

		this.#column_by_head_cell.set(th, column);

		return column;
	};


	//// Records

	#create_record = (row) => {
		this.#validate_row(row, false);

		const normalized_id = Table.#normalize_id(row["id"]);

		if (this.#records.has(normalized_id)) throw new Error(`Table: duplicate row id "${normalized_id}".`);

		const classes = row["classes"] ?? '';

		// Built once and reused for the row's whole life
		const tr = document.createElement("tr");
		tr.id = `row_${normalized_id}`;
		tr.className = classes;

		const record = {normalized_id, id: row["id"], classes, data: new Map(), tr, cells: new Map(), checkbox: null, order: this.#next_order++};

		// The checkbox cell goes first, outside "cells"
		if (this.#is_checkable) tr.append(this.#create_checkbox_cell(record));

		/*
			Then the data cells, in "#columns" order.
			Shallow copies, so outside code can't change stored cells by mutating what it passed.
		*/
		for (const column of this.#columns) {
			const cell = {...row["data"][column.key]};
			const td = Table.#create_cell(cell);

			record.data.set(column.key, cell);
			record.cells.set(column.key, td);

			tr.append(td);
		}

		// "checked" is only the initial state, like the HTML checked attribute
		if (this.#is_checkable && row["checked"] === true) this.#set_record_checked(record, true);

		return record;
	};

	/*
		"is_update" allows a partial row: "data" can hold any of the columns, or be left out.
		Otherwise "data" needs every column.
	*/
	#validate_row = (row, is_update) => {
		if (row === null || typeof(row) !== "object" || Array.isArray(row))
			throw new TypeError("Table: a row must be an object like {\"id\": ..., \"data\": {\"column key\": {\"value\": ...}}}.");

		// Validates the id's type; existence is checked by the caller
		Table.#normalize_id(row["id"]);

		if ("classes" in row && typeof(row["classes"]) !== "string") throw new TypeError(`Table: row "classes" must be a string.`);

		if ("checked" in row && typeof(row["checked"]) !== "boolean") throw new TypeError("Table: row \"checked\" must be a boolean.");

		if (is_update && !("data" in row)) return;

		const data = row["data"];

		if (data === null || typeof(data) !== "object" || Array.isArray(data))
			throw new TypeError("Table: row \"data\" must be an object of cells keyed by column \"key\".");

		for (const key of Object.keys(data)) {
			if (!this.#column_by_key.has(key))
				throw new TypeError(`Table: unknown column key "${key}" in row "data".`);

			Table.#validate_cell(key, data[key]);
		}

		if (is_update) return;

		for (const column of this.#columns)
			if (!Object.hasOwn(data, column.key))
				throw new TypeError(`Table: row "data" is missing the cell for column "${column.key}".`);
	};

	/*
		The public shape of a row, as get_row() and get_checked_rows() return it: cells keyed by column "key", in "#columns" order.
		Shallow copies, so outside code can't change stored cells by mutating what it got.
		Object.fromEntries defines each key as an own property, so even "__proto__" stays a key instead of replacing the prototype.
	*/
	#export_row = (record) => {
		const entries = [];

		for (const column of this.#columns) entries.push([column.key, {...record.data.get(column.key)}]);

		return {id: record.id, classes: record.classes, data: Object.fromEntries(entries)};
	};


	//// View (search + sort)

	#rebuild_view = () => {
		this.#view = [];

		for (const record of this.#records.values())
			if (this.#matches_search(record)) this.#view.push(record);

		this.#view.sort(this.#compare_records);
	};

	// Sorts by raw values; insertion order is the tie-breaker, so the order is always deterministic
	#compare_records = (a, b) => {
		if (this.#sort !== null) {
			const column_key = this.#sort.column_key;
			const a_value = this.#sort_value(a, column_key);
			const b_value = this.#sort_value(b, column_key);
			const a_is_empty = Table.#is_empty_value(a_value);
			const b_is_empty = Table.#is_empty_value(b_value);

			// Empty values always go last, whatever the direction
			if (a_is_empty !== b_is_empty) return a_is_empty ? 1 : -1;

			if (a_is_empty === false) {
				let result = Table.#compare_values(a_value, b_value);

				if (this.#sort.direction === Table.#sort_directions.DESC) result = -result;

				if (result !== 0) return result;
			}
		}

		return a.order - b.order;
	};

	/*
		The cell's "value" when it has one (null included: it means empty), otherwise its displayed text.
		The text is read live from the DOM, so a cell edited in place sorts by what it shows now.
	*/
	#sort_value = (record, column_key) => {
		const value = record.data.get(column_key)["value"];

		if (value !== undefined) return value;

		return Table.#cell_text(record.cells.get(column_key));
	};

	#parse_search = (input_value) => {
		const value = input_value.replace(/\s+/g, ' ').trim().toLowerCase();

		if (value === '') return null;

		const search = {value, column_key: null, column_value: ''};

		/*
			"title:value" searches inside the first column whose head text contains "title".
			The text the head shows, not the title's HTML, so tags and attributes in a title can't match.
		*/
		const title_and_value = value.match(/^(.*?):(.*)$/);

		if (title_and_value === null) return search;

		const title = title_and_value[1].trim();

		if (title === '') return search;

		for (const column of this.#columns)
			if (Table.#cell_text(column.th).toLowerCase().includes(title)) {
				search.column_key = column.key;
				search.column_value = title_and_value[2].trim();
				break;
			}

		return search;
	};

	#matches_search = (record) => {
		if (this.#search === null) return true;

		const column_key = this.#search.column_key;

		if (column_key !== null && this.#cell_matches(record, column_key, this.#search.column_value)) return true;

		for (const column of this.#columns)
			if (this.#cell_matches(record, column.key, this.#search.value)) return true;

		return false;
	};

	// A cell matches when the term is in its raw value (if any) or in what it displays, read live from the DOM
	#cell_matches = (record, column_key, term) => {
		const value = record.data.get(column_key)["value"];

		if (value !== undefined && Table.#raw_text(value).toLowerCase().includes(term)) return true;

		return Table.#cell_text(record.cells.get(column_key)).toLowerCase().includes(term);
	};


	//// Pages

	#effective_page_size = () => this.#page_size === "all" ? Math.max(this.#view.length, 1) : this.#page_size;

	#page_count = () => Math.max(Math.ceil(this.#view.length / this.#effective_page_size()), 1);

	#page_start_index = () => (this.#current_page - 1) * this.#effective_page_size();

	#page_length = () => Math.max(Math.min(this.#effective_page_size(), this.#view.length - this.#page_start_index()), 0);

	/*
		The single path for every change: master data, search, sort, page size and page.
		Derives the view from the master data and the current state, then renders it.
		"page" moves to that page; otherwise the current page is kept (clamped if it no longer exists).
		A page change draws from the first batch; any other change keeps the rows already drawn.
		Checking rows doesn't change the view, so it skips this path and only calls #render_check_state.
		Does nothing until the DOM is built: the first draw, on connect, starts from the master data as it is by then.
	*/
	#refresh = (page = this.#current_page) => {
		if (this.#is_rendered === false) return;

		const is_page_change = page !== this.#current_page;

		this.#rebuild_view();

		this.#current_page = Math.min(Math.max(page, 1), this.#page_count());

		this.#render_body(is_page_change ? this.#batch_size : Math.max(this.#drawn_count, this.#batch_size));
		this.#render_footer();
		this.#render_check_state();
	};


	//// Body

	/*
		Makes the <tbody> hold exactly the first "drawn_count" rows of the current page, touching only what differs.
		1. Removes everything that shouldn't be drawn: removed or filtered-out rows, other pages' rows, loader, empty state.
		2. Walks the wanted rows in order: rows already in place are skipped, missing ones are inserted,
		and a row that moved down is detached and re-inserted at its new place.
		So one add, remove, update or move costs one or two DOM operations.
	*/
	#render_body = (drawn_count) => {
		const start = this.#page_start_index();
		const page_length = this.#page_length();

		this.#drawn_count = Math.min(drawn_count, page_length);

		const wanted_rows = [];

		for (let index = start; index < start + this.#drawn_count; index++) wanted_rows.push(this.#view[index].tr);

		const wanted_rows_set = new Set(wanted_rows);
		const children = this.#tbody_element.children;

		// Backwards, because removing shrinks the live collection
		for (let index = children.length - 1; index >= 0; index--)
			if (!wanted_rows_set.has(children[index])) children[index].remove();

		let node = this.#tbody_element.firstElementChild;

		for (const tr of wanted_rows) {
			if (node !== null && node !== tr && node.nextElementSibling === tr) {
				const moved_node = node;
				node = tr;
				moved_node.remove();
			}

			if (node === tr) node = node.nextElementSibling;
			else this.#tbody_element.insertBefore(tr, node);
		}

		if (page_length === 0) this.#show_empty_state();

		this.#sync_lazy_draw_loader();
		this.#apply_search_highlights();
	};

	#show_empty_state = () => {
		this.#empty_state_element.firstElementChild.innerHTML = x.Lang.use(this.#search === null ? "no_data" : "no_matches");
		this.#tbody_element.appendChild(this.#empty_state_element);
	};

	#init_body_helpers = () => {
		this.#empty_state_element = document.createElement("tr");
		this.#empty_state_element.innerHTML = "<td></td>";

		this.#lazy_draw_loader_element = document.createElement("tr");
		this.#lazy_draw_loader_element.innerHTML = `<td class="width-100 height-50px padding-5 loading-on-element loading-on-element-bg-unset"></td>`;

		this.#sync_colspans();

		this.#lazy_draw_observer = new IntersectionObserver(
			(entries) => {
				if (entries.at(-1).isIntersecting === false) return;

				this.#render_body(this.#drawn_count + this.#batch_size);
			},
			{root: this.#main_element, threshold: 0.5}
		);
	};

	// The empty state and the loader span the whole row. The checkbox cell is layout, not data, so it only counts here.
	#sync_colspans = () => {
		const column_count = this.#columns.length + (this.#is_checkable ? 1 : 0);

		this.#empty_state_element.firstElementChild.colSpan = column_count;
		this.#lazy_draw_loader_element.firstElementChild.colSpan = column_count;
	};

	#sync_lazy_draw_loader = () => {
		this.#lazy_draw_observer.unobserve(this.#lazy_draw_loader_element);

		if (this.#drawn_count >= this.#page_length()) {
			this.#lazy_draw_loader_element.remove();
			return;
		}

		this.#tbody_element.appendChild(this.#lazy_draw_loader_element);

		// Re-observing reports the loader's current state, so drawing continues while it is still visible
		this.#lazy_draw_observer.observe(this.#lazy_draw_loader_element);
	};


	//// Highlight

	/*
		Mirrors #matches_search: the full term in every cell, the column term only in its column.
		Walks only the drawn rows, so the empty state and the loader are never highlighted.
	*/
	#apply_search_highlights = () => {
		CSS.highlights.delete(this.#highlight_name);

		if (this.#search === null) return;

		const column_key = this.#search.column_key;
		const full_regex = new RegExp(Table.#escape_regex(this.#search.value), "gi");
		let column_regex = null;

		if (column_key !== null && this.#search.column_value !== '')
			column_regex = new RegExp(Table.#escape_regex(this.#search.column_value), "gi");

		const highlight = new Highlight();
		const start = this.#page_start_index();

		for (let index = start; index < start + this.#drawn_count; index++) {
			const cells = this.#view[index].cells;

			for (const cell of cells.values()) Table.#add_highlight_ranges(highlight, cell, full_regex);

			if (column_regex !== null) Table.#add_highlight_ranges(highlight, cells.get(column_key), column_regex);
		}

		if (highlight.size > 0) CSS.highlights.set(this.#highlight_name, highlight);
	};


	//// DOM

	#build_DOM = () => {
		this.innerHTML = `
			<container class="height-100 gap-0-3">

				<header
					class="
						display-flex
						flex-row
						align-items-center
						justify-content-space-between
						gap-0-3
						width-100
						empty-display-none
					"
				>${
					this.#build_page_size_HTML() +
					this.#build_search_HTML() +
					this.#build_download_HTML()
				}</header>

				<main class="table-container table-thead-sticky scrollbar-x width-100 min-height-0 ${this.#JSON["classes"]?.["container_table"] ?? ''}">
					<table class="${this.#JSON["classes"]?.["table"] ?? ''}">
						<caption class="empty-display-none">${this.#JSON["caption"] ?? ''}</caption>
						<thead><tr>${this.#build_check_all_HTML()}</tr></thead>
						<tbody></tbody>
						<tfoot><tr></tr></tfoot>
					</table>
				</main>

				${this.#build_footer_HTML()}

			</container>

			<style>
				::highlight(${this.#highlight_name}) {
					background-color: var(--color-error);
					color: white;
				}
			</style>
		`;

		// Cached once, so later queries can't hit a nested table inside a cell
		this.#header_element = this.querySelector(":scope > container > header");
		this.#main_element = this.querySelector(":scope > container > main");
		this.#tbody_element = this.#main_element.querySelector(":scope > table > tbody");
		this.#footer_element = this.querySelector(":scope > container > footer");

		const head_row = this.#main_element.querySelector(":scope > table > thead > tr");

		if (this.#is_checkable) this.#check_all_element = head_row.querySelector(":scope > th > label > input");

		// The data <th>s are built with their columns; they go after the select-all <th>
		for (const column of this.#columns) head_row.append(column.th);

		this.#foot_row_element = this.#main_element.querySelector(":scope > table > tfoot > tr");

		if (this.#is_checkable) this.#foot_spacer_element = document.createElement("td");

		this.#sync_foot_row();

		if (this.#footer_element === null) return;

		const navigation = this.#footer_element.querySelector(":scope > section:nth-child(2)");

		this.#pagination_elements = {
			navigation,
			first: navigation.querySelector(":scope > x-svg[name=arrow_left_first_page]"),
			previous: navigation.querySelector(":scope > x-svg[name=arrow_back_v1]"),
			numbers: navigation.querySelector(":scope > section"),
			next: navigation.querySelector(":scope > x-svg[name=arrow_forward_v1]"),
			last: navigation.querySelector(":scope > x-svg[name=arrow_right_last_page]")
		};
	};

	#build_page_size_HTML = () => {
		if (
			!("page_size" in this.#JSON) ||
			this.#JSON["page_size"] === false
		) return '';

		const label = this.#page_size === "all" ? x.Lang.use("all") : this.#page_size;

		return `
			<select
				class="
					text-align-center
					width-auto
					min-width-75px
					box-shadow-v0
					input-v1
					text-size-0-8rem
				"
				style="outline-offset: -1px;"
			>
				<option selected disabled>${label}</option>
				<option value="10">10</option>
				<option value="15">15</option>
				<option value="20">20</option>
				<option value="25">25</option>
				<option value="50">50</option>
				<option value="100">100</option>
				<option value="all">${x.Lang.use("all")}</option>
			</select>
		`;
	};

	#build_search_HTML = () => {
		if (this.#JSON["searchable"] !== true) return '';

		return `
			<input
				class="
					width-100
					box-shadow-v0
					input-v1
					text-size-0-8rem
				"

				type="text"
				placeholder="${x.Lang.use("type_to_search")}"
				name="search"

				style="outline-offset: -1px;"
			>
		`;
	};

	#build_download_HTML = () => {
		if (this.#JSON["downloadable"] !== true) return '';

		return `
			<x-svg
				class="btn btn-primary btn-s"

				name="download_v2"
				color="white"
			></x-svg>

			<x-tooltip class="padding-1 text-size-0-6rem">${x.Lang.use("download_as_CSV")}</x-tooltip>
		`;
	};

	// Only the select-all <th>; each data <th> is built with its column, in #create_column
	#build_check_all_HTML = () => {
		if (this.#is_checkable === false) return '';

		return `
			<th class="width-1px padding-0">
				<label class="display-flex justify-content-center align-items-center padding-2 cursor-pointer">
					<input type="checkbox" aria-label="${x.Lang.use("select_all")}">
				</label>
			</th>
		`;
	};

	/*
		Unlike the head row, the foot row comes and goes: it shows only while a column has a foot.
		Rebuilt from "#columns" each time, with the same cells, so it follows the columns as they change.
	*/
	#sync_foot_row = () => {
		let has_foot = false;

		for (const column of this.#columns)
			if (column.has_foot) {
				has_foot = true;
				break;
			}

		if (has_foot === false) {
			this.#foot_row_element.replaceChildren();
			return;
		}

		const cells = [];

		// Under the checkbox column, so the foot cells stay under their columns
		if (this.#is_checkable) cells.push(this.#foot_spacer_element);

		for (const column of this.#columns) cells.push(column.foot_cell);

		this.#foot_row_element.replaceChildren(...cells);
	};

	#build_footer_HTML = () => {
		if (
			!("page_size" in this.#JSON) ||
			this.#JSON["page_size"] === false
		) return '';

		return `
			<footer class="display-flex flex-row s-flex-column justify-content-space-between gap-1 width-100">
				<section class="display-flex flex-row justify-content-flex-start align-items-center gap-0-5 text-size-0-8rem">
					<span class="page_numbers"></span>
					<span class="total_rows"></span>
					<span class="matched_rows empty-display-none"></span>
					<span class="checked_rows empty-display-none"></span>
				</section>

				<section class="display-flex flex-row justify-content-flex-end gap-0-2">
					<x-svg name="arrow_left_first_page" color="white" class="btn btn-primary btn-s"></x-svg>
					<x-svg name="arrow_back_v1" color="white" class="btn btn-primary btn-s"></x-svg>
					<section class="display-flex flex-row gap-0-2"></section>
					<x-svg name="arrow_forward_v1" color="white" class="btn btn-primary btn-s"></x-svg>
					<x-svg name="arrow_right_last_page" color="white" class="btn btn-primary btn-s"></x-svg>
				</section>
			</footer>
		`;
	};


	//// Footer

	#render_footer = () => {
		if (this.#footer_element === null) return;

		const page_count = this.#page_count();
		const current_page = this.#current_page;

		this.#footer_element.querySelector(".page_numbers").innerHTML = `
			<span class="text-color-secondary text-size-0-7rem">${
				x.Lang.use("page_of_total").x_format({
					"page": `<span class="text-color-primary text-size-0-8rem">${current_page}</span>`,
					"total": `<span class="text-color-primary text-size-0-8rem">${page_count}</span>`
				})
			}</span>
		`;

		this.#footer_element.querySelector(".total_rows").innerHTML = `
			<span class="text-color-secondary text-size-0-7rem">${x.Lang.use("total_rows")}:</span> ${this.#records.size}
		`;

		this.#footer_element.querySelector(".matched_rows").innerHTML = this.#search === null ? '' : `
			<span class="text-color-secondary text-size-0-7rem">${x.Lang.use("matched_rows")}:</span> ${this.#view.length}
		`;

		this.#set_page_target(this.#pagination_elements.first, 1);
		this.#set_page_target(this.#pagination_elements.previous, current_page - 1);
		this.#set_page_target(this.#pagination_elements.next, current_page + 1);
		this.#set_page_target(this.#pagination_elements.last, page_count);

		let buttons_HTML = '';

		for (let page = Math.max(current_page - 1, 1); page <= Math.min(current_page + 1, page_count); page++) {
			const current_classes = page === current_page ? " disabled text-decoration-underline" : '';

			buttons_HTML += `<button class="btn btn-primary btn-s${current_classes}" data-page="${page}">${page}</button>`;
		}

		this.#pagination_elements.numbers.innerHTML = buttons_HTML;
	};

	#set_page_target = (element, page) => {
		element.setAttribute("data-page", page);
		element.classList.toggle("disabled", page < 1 || page > this.#page_count() || page === this.#current_page);
	};


	//// Check

	// Its own cell, outside "cells", so data columns keep their indexes. Fills record.checkbox.
	#create_checkbox_cell = (record) => {
		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		checkbox.setAttribute("aria-label", x.Lang.use("select_row"));

		// The label takes the cell's padding, so the click area is larger than the checkbox
		const label = document.createElement("label");
		label.className = "display-flex justify-content-center align-items-center padding-2 cursor-pointer";
		label.append(checkbox);

		const td = document.createElement("td");
		td.className = "width-1px padding-0";
		td.append(label);

		record.checkbox = checkbox;
		this.#record_by_checkbox.set(checkbox, record);

		return td;
	};

	// Keeps the Set and the row's checkbox in step. Returns whether anything changed.
	#set_record_checked = (record, checked) => {
		if (this.#checked_row_ids.has(record.normalized_id) === checked) return false;

		if (checked) this.#checked_row_ids.add(record.normalized_id);
		else this.#checked_row_ids.delete(record.normalized_id);

		record.checkbox.checked = checked;

		return true;
	};

	/*
		Header checkbox: checked when every row in the view is checked, indeterminate when only some are.
		It stays unchecked while indeterminate, so clicking it checks all.
		The footer shows the total, including checked rows the view hides.
		Does nothing until the DOM is built, like #refresh. The row checkboxes already show their state.
	*/
	#render_check_state = () => {
		if (this.#is_checkable === false || this.#is_rendered === false) return;

		const view_length = this.#view.length;
		let checked_in_view = 0;

		for (const record of this.#view)
			if (this.#checked_row_ids.has(record.normalized_id)) checked_in_view++;

		this.#check_all_element.checked = view_length > 0 && checked_in_view === view_length;
		this.#check_all_element.indeterminate = checked_in_view > 0 && checked_in_view < view_length;
		this.#check_all_element.disabled = view_length === 0;

		if (this.#footer_element === null) return;

		const checked_count = this.#checked_row_ids.size;

		this.#footer_element.querySelector(".checked_rows").innerHTML = checked_count === 0 ? '' : `
			<span class="text-color-secondary text-size-0-7rem">${x.Lang.use("checked_rows")}:</span> ${checked_count}
		`;
	};

	#dispatch_check_change = () => {
		this.dispatchEvent(new CustomEvent("check_change", {detail: {count: this.#checked_row_ids.size}}));
	};


	//// Listeners

	#listen_to_page_size_change = () => {
		const element = this.#header_element.querySelector(":scope > select");

		if (element === null) return;

		element.onchange = () => {
			this.#page_size = Table.#parse_page_size(element.value);
			this.#refresh(1);
		};
	};

	#listen_to_search_typing = () => {
		const element = this.#header_element.querySelector(":scope > input[name=search]");

		if (element === null) return;

		let debounce_timeout;

		element.oninput = () => {
			clearTimeout(debounce_timeout);

			debounce_timeout = setTimeout(() => {
				this.#search = this.#parse_search(element.value);
				this.#refresh(1);
			}, 500);
		};
	};

	#listen_to_CSV_download_click = () => {
		const element = this.#header_element.querySelector(":scope > x-svg[name=download_v2]");

		if (element === null) return;

		element.onclick = () => {
			const CSV_head = [];

			// What the head shows, like the cells below: a title's HTML would land in the file as tags
			for (const column of this.#columns) CSV_head.push(Table.#cell_text(column.th));

			const CSV_data = [CSV_head];

			for (const record of this.#view) {
				const CSV_row = [];

				for (const column of this.#columns) CSV_row.push(Table.#cell_text(record.cells.get(column.key)));

				CSV_data.push(CSV_row);
			}

			// Named after the table's id, like users.csv; without one, the CSV module's default name
			download_CSV(CSV_data, this.id === '' ? undefined : `${this.id}.csv`);
		};
	};

	#listen_to_sort_clicks = () => {
		// Delegated: one listener covers every column's <th>
		this.#main_element.querySelector(":scope > table > thead").onclick = (event) => {
			const column = this.#column_by_head_cell.get(event.target.closest("th"));

			// Not a data <th>, like the select-all one, or a column that can't be sorted
			if (column === undefined || column.sortable === false) return;

			// toggled === true means this column is currently sorted ASC
			const direction = column.sort_icon.is_toggled() === true ? Table.#sort_directions.DESC : Table.#sort_directions.ASC;

			this.#sort = {column_key: column.key, direction};
			column.sort_icon.force_toggle();

			this.#refresh();
		};
	};

	#listen_to_pagination_clicks = () => {
		if (this.#pagination_elements === null) return;

		this.#pagination_elements.navigation.onclick = (event) => {
			const element = event.target.closest("[data-page]");

			if (element === null || element.classList.contains("disabled")) return;

			this.#refresh(parseInt(element.getAttribute("data-page")));
		};
	};

	#listen_to_check_changes = () => {
		if (this.#is_checkable === false) return;

		// Delegated: one listener covers every row's checkbox, drawn now or later
		this.#tbody_element.onchange = (event) => {
			const record = this.#record_by_checkbox.get(event.target);

			// Not a row checkbox, e.g. an input inside a data cell
			if (record === undefined) return;

			// The checkbox already shows the new state; this brings the Set in step with it
			if (this.#set_record_checked(record, event.target.checked) === false) return;

			this.#render_check_state();
			this.#dispatch_check_change();
		};

		// Acts on the whole view: every page, drawn or not
		this.#check_all_element.onchange = () => {
			const checked = this.#check_all_element.checked;
			let is_changed = false;

			for (const record of this.#view)
				if (this.#set_record_checked(record, checked)) is_changed = true;

			this.#render_check_state();

			if (is_changed) this.#dispatch_check_change();
		};
	};
};


window.customElements.define("x-table", Table);

window.x["Table"] = Table;

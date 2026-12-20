// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 37): the Talkgroups and Contacts tabs of the Codeplug Editor. Both show the one contact
// table as a tree of folders: Conventional and Trunked (each trunked system a folder of its own), then groups (a
// folder of talkgroups, or of radios) and single entries. Talkgroups are the group and all call contacts, Contacts
// the private ones (radios). A group gives its members its mode and its trunked system. A talkgroup has no timeslot:
// the channel's decides.
// ctx: { model, t, h, button, change, refresh }
import { LIMITS } from "../codeplug/records.js";
import { newContact, remove } from "../codeplug/model.js";
import { ID_RANGES, MODE_CHOICES, CONTACT_COLORS, colorEntries, CONTACT_COLORS_MAX } from "../codeplug/contactmodes.js";
import { LINKED } from "../codeplug/kpg.js";
import { isTalkgroup, newFolder, removeFolder, FOLDERS_MAX, FOLDER_NAME_MAX } from "../codeplug/contactfolders.js";
import { mdcView, mdcIdShow, mdcIdInput } from "./views.js";

const TRUNK_MODE = { p25t: "p25", dmrt: "dmr", capplus: "dmr" };
// What is selected in each tab: { type: "section", trunked } | { type: "system", sys } | { type: "folder", f } |
// { type: "single", c }
const sel = { tg: { type: "section", trunked: false }, unit: { type: "section", trunked: false } };
const open = new WeakSet();		// the folders and systems shown open
const closed = new Set();		// "conv" / "trunk": the sections shown closed
let multiOpen = null;		// the checkbox fold shown open (its key), kept across the redraw a tick causes
// W2WFP: what each tab has ticked for a delete in bulk, so several talkgroups or radios go as one undo step. Kept
// here, out of the tab, because a redraw (an undo, a rename) rebuilds the tree
const marked = { tg: new Set(), unit: new Set() };

// An NXDN conventional channel links to a system record too (kpg.js LINKED, type 4): it isn't trunked
const trunked = (sys) => !!sys && sys.type !== 4;

// The systems a tree shows: the Mode/Channel tab's linked systems, then any other a contact or folder names. conv: an
// NXDN conventional system, shown under Conventional; the rest under Trunked
export function treeSystems(m) {
	const out = [];
	for (const s of m.w2systems ?? []) {
		if (LINKED[s.proto] && s.trunk && (m.systems ?? []).includes(s.trunk) && !out.some((x) => x.sys === s.trunk))
			out.push({ sys: s.trunk, name: s.name, mode: TRUNK_MODE[s.proto] ?? s.proto, conv: !trunked(s.trunk) });
	}
	for (const x of [...m.contacts, ...(m.folders ?? [])]) {
		if (x.trunk && (m.systems ?? []).includes(x.trunk) && !out.some((y) => y.sys === x.trunk))
			out.push({ sys: x.trunk, name: x.trunk.name || `System ${x.trunk.number}`, mode: x.mode ?? "any", conv: !trunked(x.trunk) });
	}
	return out;
}

export function talkgroupsTab(ctx, kind) {
	const { model: m, t, h, button, change, confirmDialog } = ctx;
	m.folders ??= [];
	const tk = (k, v) => t(`editor.w2c.${k}`, v);
	const edit = (fn) => change(t("editor.undo.edit"), fn);
	const redraw = () => ctx.refresh();
	// W2WFP (mdc1200.md 2): an MDC-1200 unit is not a radio of this tree and not a talkgroup of the other: the MDC-1200
	// section below is where it lives, as a Kenwood's tree has it
	const mine = (c) => c.mode !== "mdc" && (kind === "tg") === isTalkgroup(c);

	// ── Ticking several at once ──
	// A group's own Delete takes its whole group; this is for entries spread over groups, or a long list made by an
	// import, where deleting one row at a time is no way to work. What the model no longer holds (an undo, a delete
	// from the other tab) drops out of the set
	const chosen = marked[kind];
	for (const c of [...chosen]) if (!m.contacts.includes(c)) chosen.delete(c);
	const listed = () => m.contacts.filter(mine);
	const boxes = new Map();		// contact -> its row's box, for the ones drawn
	const allCk = h("input", { type: "checkbox", id: `w2c-all-${kind}` });
	const delBtn = button(tk("delete_selected", { n: 0 }), () => askDelete(), { danger: true, disabled: true });
	const ticks = () => listed().filter((c) => chosen.has(c));
	const syncBar = () => {
		for (const [c, ck] of boxes) ck.checked = chosen.has(c);
		const all = listed();
		allCk.checked = all.length > 0 && all.every((c) => chosen.has(c));
		delBtn.textContent = tk("delete_selected", { n: ticks().length });
		delBtn.disabled = !ticks().length;
	};
	// Every entry the tab lists, a closed group's too: its rows aren't drawn, its entries are still here to go
	allCk.addEventListener("change", () => {
		for (const c of listed()) { if (allCk.checked) chosen.add(c); else chosen.delete(c); }
		syncBar();
	});
	// One undo step for the lot; the confirm names the number, since one click can take a great many
	const askDelete = () => {
		const items = ticks();
		if (!items.length) return;
		const go = () => {
			change(t("editor.undo.delete"), () => remove(m, "contacts", items));
			for (const c of items) chosen.delete(c);
		};
		if (items.length < 2) return go();
		const ask = confirmDialog || ((text, okLabel, onOk) => onOk());
		ask(t("editor.delete_confirm", { n: items.length }), tk("delete_selected", { n: items.length }), go);
	};
	const systems = treeSystems(m), trunkSys = systems.filter((x) => !x.conv), convSys = systems.filter((x) => x.conv);
	const sysName = (s) => systems.find((x) => x.sys === s)?.name ?? s?.name ?? "";
	const range = (mode) => ID_RANGES[mode ?? "any"][kind === "tg" ? "group" : "private"];

	// The selection, checked against what the model holds now (an undo can take it away)
	let at = sel[kind];
	if ((at.type === "folder" && !m.folders.includes(at.f)) || (at.type === "single" && !m.contacts.includes(at.c)) ||
	    (at.type === "system" && !systems.some((x) => x.sys === at.sys)))
		at = sel[kind] = { type: "section", trunked: false };
	const pick = (node) => { sel[kind] = node; if (node.f) open.add(node.f); if (node.sys) open.add(node.sys); redraw(); };
	const isSel = (node) => at.type === node.type && at.f === node.f && at.c === node.c && at.sys === node.sys &&
		(node.type !== "section" || at.trunked === node.trunked);

	// Where a node puts what is made in it: its trunked system (null: conventional) and its folder
	const place = (node) => node.type === "folder" ? { trunk: node.f.trunk, folder: node.f }
		: node.type === "single" ? { trunk: node.c.trunk ?? null, folder: node.c.folder ?? null }
		: { trunk: node.type === "system" ? node.sys : null, folder: null };

	// ── The tree ──
	// A group made in the Trunked section before its system exists (f.trunked) is that section's own, not Conventional's
	const folders = (trunk) => m.folders.filter((f) => f.kind === kind && (f.trunk ?? null) === trunk && (!!trunk || !f.trunked));
	const loose = () => m.folders.filter((f) => f.kind === kind && !f.trunk && f.trunked);
	const singles = (trunk) => m.contacts.filter((c) => mine(c) && !c.folder && (c.trunk ?? null) === trunk);
	const members = (f) => m.contacts.filter((c) => c.folder === f);
	const modePill = (mode) => (mode && mode !== "any" ? h("span", { class: `w2-pill w2-pill-${mode}` }, mode.toUpperCase()) : null);
	const label = (c) => `${c.type === "all" ? tk("all_call") : c.id} · ${c.name}`;
	const rows = [];
	const row = (depth, text, node, { folder = false, count = null, mode = null, toggle = null, check = null } = {}) => {
		const b = h("button", { type: "button", class: "w2-tree-row" + (isSel(node) ? " w2-sel" : ""), style: `padding-left: ${0.5 + depth * 1.1}rem`,
			"aria-expanded": toggle ? String(toggle.isOpen) : false, onclick: () => pick(node) },
			h("span", { class: "w2-twisty", onclick: toggle ? (e) => { e.stopPropagation(); toggle.flip(); redraw(); } : null }, toggle ? (toggle.isOpen ? "▾" : "▸") : ""),
			h("span", { class: folder ? "w2-ico-folder" : "w2-ico-item", "aria-hidden": "true" }),
			h("span", { class: "w2-tree-name" }, text), modePill(mode), count != null ? h("span", { class: "w2-tree-count" }, String(count)) : null);
		if (!check) return void rows.push(b);
		// An entry: its box sits beside the row, not in the button (two controls sharing a line). Ticking one redraws
		// nothing, so a tick over a long list stays quick and keeps the scroll where it was
		const ck = h("input", { type: "checkbox", class: "w2-tree-check", "aria-label": label(check) });
		ck.checked = chosen.has(check);
		ck.addEventListener("change", () => { if (ck.checked) chosen.add(check); else chosen.delete(check); syncBar(); });
		boxes.set(check, ck);
		rows.push(h("div", { class: "w2-tree-line" }, ck, b));
	};
	const folderRows = (depth, list, trunk) => {
		for (const f of list) {
			const isOpen = open.has(f);
			const ms = members(f);
			row(depth, f.name, { type: "folder", f }, { folder: true, count: ms.length, mode: trunk ? null : f.mode,
				toggle: { isOpen, flip: () => (isOpen ? open.delete(f) : open.add(f)) } });
			if (isOpen) for (const c of ms) row(depth + 1, label(c), { type: "single", c }, { check: c });
			if (isOpen && !ms.length) rows.push(h("p", { class: "small muted w2-tree-empty", style: `margin-left: ${2.6 + depth * 1.1}rem` }, tk("empty_group")));
		}
	};
	const branch = (depth, trunk) => {
		folderRows(depth, folders(trunk), trunk);
		for (const c of singles(trunk)) row(depth, label(c), { type: "single", c }, { mode: trunk ? null : c.mode, check: c });
	};
	const conv = !closed.has("conv"), trk = !closed.has("trunk");
	const sysRows = (list) => {
		for (const s of list) {
			const isOpen = open.has(s.sys);
			row(1, s.name, { type: "system", sys: s.sys }, { folder: true, mode: s.mode,
				count: m.contacts.filter((c) => mine(c) && c.trunk === s.sys).length,
				toggle: { isOpen, flip: () => (isOpen ? open.delete(s.sys) : open.add(s.sys)) } });
			if (isOpen) branch(2, s.sys);
		}
	};
	const nConv = m.contacts.filter((c) => mine(c) && !trunked(c.trunk)).length;
	row(0, tk("conventional"), { type: "section", trunked: false }, { folder: true, count: nConv,
		toggle: { isOpen: conv, flip: () => (conv ? closed.add("conv") : closed.delete("conv")) } });
	if (conv) {
		branch(1, null);
		sysRows(convSys);	// NXDN conventional systems: a folder each, after the conventional groups
	}
	// a list with no system yet is in this section too, and its talkgroups are counted with it
	const looseSet = new Set(loose());
	const nTrunk = m.contacts.filter((c) => mine(c) && (trunked(c.trunk) || (c.folder && looseSet.has(c.folder)))).length;
	row(0, tk("trunked"), { type: "section", trunked: true }, { folder: true, count: nTrunk,
		toggle: { isOpen: trk, flip: () => (trk ? closed.add("trunk") : closed.delete("trunk")) } });
	if (trk) {
		// The Trunked section's own lists: a group of talkgroups named now, tied to a system later
		folderRows(1, loose(), null);
		sysRows(trunkSys);
		if (!trunkSys.length && !loose().length) rows.push(h("p", { class: "small muted w2-tree-empty" }, tk("no_trunked")));
	}
	// W2WFP (mdc1200.md 2): MDC-1200 beside Conventional and Trunked, as a Kenwood's tree has it: the radio's own ID,
	// the sidetone and the unit IDs this codeplug names, not a mode among the digital ones
	const mdcUnits = () => m.contacts.filter((c) => c.mode === "mdc");
	row(0, tk("mdc_section"), { type: "mdc" }, { folder: true, count: mdcUnits().length, mode: "mdc" });
	syncBar();
	const tree = h("div", { class: "w2-col w2-narrow w2-tree" }, h("h3", {}, t(kind === "tg" ? "editor.tab.talkgroups" : "editor.tab.w2contacts")),
		// W2WFP: ticking several entries at once, and deleting them as one
		h("div", { class: "w2-btns w2-bulk" }, h("span", { class: "small" }, allCk, " ", h("label", { for: allCk.id }, tk("select_all"))), delBtn),
		h("div", { class: "w2-tree-rows", role: "tree" }, ...rows),
		h("p", { class: "small muted" }, tk(kind === "tg" ? "tree_help_tg" : "tree_help_unit")));

	// ── Shared pieces of the right side ──
	const field = (lbl, el) => h("div", { class: "form-row" }, h("label", {}, lbl), el);
	const err = h("p", { class: "small w2-err" });
	const textIn = (value, max, onSet) => {
		const el = h("input", { type: "text", value: value ?? "", maxlength: max });
		el.addEventListener("change", () => onSet(el.value.trim(), el));
		return el;
	};
	const select = (opts, value, onSet) => {
		const el = h("select", {}, ...opts.map(([v, txt]) => h("option", { value: String(v) }, txt)));
		el.value = String(value);
		el.addEventListener("change", () => onSet(el.value));
		return el;
	};
	// W2WFP (mdc1200.md 2): MDC 1200 is the FM channel's kind of contact, an MDC unit ID
	const modeText = (x) => (x === "any" ? tk("mode_any") : x === "mdc" ? tk("mode_mdc") : x.toUpperCase());
	const modeSel = (value, onSet) => select(MODE_CHOICES.map((x) => [x, modeText(x)]), value ?? "any", onSet);
	// A fold of checkboxes (a radio's zones, a group's systems): the summary names what is ticked
	const checkList = (key, items, chosen, label, onSet, none) => {
		const d = h("details", { class: "w2-multi" });
		d.open = multiOpen === key;
		d.addEventListener("toggle", () => {
			if (d.open) multiOpen = key;
			else if (multiOpen === key) multiOpen = null;
		});
		const names = items.filter((x) => chosen.includes(x)).map(label);
		const list = h("div", { class: "w2-multi-list" });
		for (const x of items) {
			const ck = h("input", { type: "checkbox" });
			ck.checked = chosen.includes(x);
			ck.addEventListener("change", () => onSet(ck.checked ? [...chosen, x] : chosen.filter((y) => y !== x)));
			list.append(h("label", { class: "w2-multi-row" }, ck, " ", label(x)));
		}
		d.append(h("summary", {}, names.length ? names.join(", ") : none), list);
		return d;
	};
	// W2WFP (w2wfp.md 37.5): a radio's zones, any number of them
	const zonesOf = (c) => (c.zones ?? []).filter((z) => m.zones.includes(z));
	const setZones = (c, zs) => {
		if (zs.length) c.zones = zs;
		else delete c.zones;
	};
	const zoneList = (key, c) => checkList(key, m.zones, zonesOf(c), (z) => z.name, (zs) => edit(() => setZones(c, zs)), tk("zone_none"));
	// An ID as typed: a number in the mode's range, else null (the error says why)
	const idOf = (s, mode) => {
		const n = Number(s), r = range(mode);
		if (!(Number.isInteger(n) && n >= r[0] && n <= r[1])) {
			err.textContent = tk("id_bad", { min: r[0], max: r[1], mode: (mode ?? "any") === "any" ? tk("mode_any") : mode.toUpperCase() });
			return null;
		}
		err.textContent = "";
		return n;
	};
	const usedBy = (c) => {
		const ch = m.channels.filter((x) => x.contact === c).length, lists = m.rxLists.filter((l) => l.contacts.includes(c)).length;
		return ch || lists ? [ch ? tk("used_channels", { n: ch }) : null, lists ? tk("used_lists", { n: lists }) : null].filter(Boolean).join(", ") : "—";
	};
	const crumbs = (...parts) => h("p", { class: "small muted" }, [t(kind === "tg" ? "editor.tab.talkgroups" : "editor.tab.w2contacts"), ...parts].join(" › "));
	const full = () => m.contacts.length >= LIMITS.contacts;
	const makeEntry = (where, name, id, mode, extra = {}) => {
		const c = newContact({ name, id, type: kind === "tg" ? "group" : "private", timeslot: 0, ...extra });
		const md = where.folder?.mode && where.folder.mode !== "any" ? where.folder.mode : mode;
		if (md && md !== "any") c.mode = md;
		if (where.trunk) c.trunk = where.trunk;
		if (where.folder) {
			c.folder = where.folder;
		}
		return c;
	};

	// The New box: a single entry or a group, made in the node selected
	const newBox = (where) => {
		const box = h("div", { class: "w2-box" });
		const listOnly = !!where.trunked;	// the Trunked section: a named list of talkgroups, no system yet
		const state = { group: false, mode: where.folder?.mode ?? (where.trunk ? systems.find((s) => s.sys === where.trunk)?.mode : "any") ?? "any" };
		const groupCk = h("input", { type: "checkbox", id: `w2c-new-group-${kind}` });
		const nameIn = h("input", { type: "text", maxlength: 16, placeholder: tk("name") });
		const idIn = h("input", { type: "text", maxlength: 8, inputmode: "numeric", placeholder: kind === "tg" ? tk("talkgroup") : tk("unit_id") });
		const mSel = modeSel(state.mode, (v) => { state.mode = v; });
		mSel.disabled = !!where.trunk || !!where.folder;
		mSel.disabled = mSel.disabled || listOnly;
		groupCk.disabled = listOnly || !!where.folder;
		groupCk.checked = listOnly;
		idIn.disabled = groupCk.checked;
		groupCk.addEventListener("change", () => { idIn.disabled = groupCk.checked; });
		const create = () => {
			const name = nameIn.value.trim();
			if (!name) return void (err.textContent = tk("name_needed"));
			if (groupCk.checked) {
				if (m.folders.length >= FOLDERS_MAX) return void (err.textContent = tk("folders_full", { max: FOLDERS_MAX }));
				edit(() => {
					const f = newFolder({ name: name.slice(0, FOLDER_NAME_MAX), kind, mode: where.trunk || listOnly ? "any" : state.mode, trunk: where.trunk, trunked: listOnly });
					m.folders.push(f);
					sel[kind] = { type: "folder", f };
					open.add(f);
				});
				return;
			}
			if (full()) return void (err.textContent = tk("contacts_full", { max: LIMITS.contacts }));
			const id = idOf(idIn.value.trim(), where.folder?.mode ?? state.mode);
			if (id == null) return;
			edit(() => {
				const c = makeEntry(where, name, id, state.mode);
				m.contacts.push(c);
				sel[kind] = where.folder ? { type: "folder", f: where.folder } : { type: "single", c };
			});
		};
		box.append(h("h4", {}, listOnly ? tk("new_list") : where.folder ? tk(kind === "tg" ? "add_to" : "add_unit_to", { name: where.folder.name }) : tk(kind === "tg" ? "new_tg" : "new_unit")),
			h("div", { class: "form-grid" },
				where.folder ? null : h("div", { class: "form-row" }, h("label", { for: groupCk.id }, groupCk, " ", tk(kind === "tg" ? "is_group_tg" : "is_group_unit"))),
				field(tk("name"), nameIn), field(tk("mode"), mSel), field(kind === "tg" ? tk("talkgroup") : tk("unit_id"), idIn)),
			h("div", { class: "w2-btns" }, button(tk("create"), create, { primary: true })));
		return box;
	};

	// ── MDC-1200 (mdc1200.md 2): the radio's own ID, the sidetone, and the unit IDs this codeplug decodes. One ID for the
	// whole radio; the numbers are the four hexadecimal digits a Kenwood's or a Motorola's CPS shows ──
	const mdcPane = () => {
		const g = m.general;
		const units = () => m.contacts.filter((c) => c.mode === "mdc");
		// The ID box: the four hexadecimal digits, or the decimal number, as the tick box below says
		const idIn = (value, onSet) => {
			const el = h("input", { type: "text", maxlength: mdcView.decimal ? 5 : 4, value: mdcIdShow(value) });
			el.addEventListener("change", () => onSet(el.value.trim(), el));
			return el;
		};
		// An ID in the view's own form, at least lo (the radio's may be 0: no ID at all)
		const idOk = (v, lo) => {
			const p = mdcIdInput(v);
			return !p.error && p.value >= lo;
		};
		const bad = () => tk(mdcView.decimal ? "mdc_dec_bad" : "mdc_id_bad");
		const decCk = h("input", { type: "checkbox", id: "w2-mdc-dec" });
		decCk.checked = mdcView.decimal;
		decCk.addEventListener("change", () => { mdcView.decimal = decCk.checked; redraw(); });
		const radioId = idIn(g.mdcId, (v, el) => {
			const s2 = v === "" ? "0" : v;
			if (!idOk(s2, 0)) return void ((err.textContent = bad()), (el.value = mdcIdShow(g.mdcId)));
			err.textContent = "";
			edit(() => { g.mdcId = mdcIdInput(s2).value; });
		});
		const side = h("input", { type: "checkbox", id: "w2-mdc-side" });
		side.checked = !!g.mdcSidetone;
		side.addEventListener("change", () => edit(() => { g.mdcSidetone = side.checked ? 1 : 0; }));
		const rowFor = (c, i) => {
			const idCell = idIn(c.id, (v, el) => {
				if (!idOk(v, 1)) return void ((err.textContent = bad()), (el.value = mdcIdShow(c.id)));
				err.textContent = "";
				edit(() => { c.id = mdcIdInput(v).value; });
			});
			const nm = textIn(c.name, 16, (v, el) => (v ? edit(() => { c.name = v; }) : void (el.value = c.name)));
			return h("tr", {}, h("td", {}, String(i + 1)), h("td", {}, idCell), h("td", {}, nm), h("td", {}, usedBy(c)),
				h("td", {}, button(tk("delete"), () => edit(() => remove(m, "contacts", [c])), { quiet: true })));
		};
		const table = h("table", { class: "w2-list w2-edit" },
			h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, tk(mdcView.decimal ? "mdc_id_dec" : "mdc_id")), h("th", {}, tk("name")),
				h("th", {}, tk("used_by")), h("th", {}, ""))),
			h("tbody", {}, ...units().map(rowFor)));
		// A new one: its name and its ID, typed in hexadecimal as the fields above
		const nameIn = h("input", { type: "text", maxlength: 16, placeholder: tk("name") });
		const newId = idIn("", () => {});
		const create = () => {
			const name = nameIn.value.trim();
			if (!name) return void (err.textContent = tk("name_needed"));
			const v = newId.value.trim();
			if (!idOk(v, 1)) return void (err.textContent = bad());
			if (full()) return void (err.textContent = tk("contacts_full", { max: LIMITS.contacts }));
			edit(() => { m.contacts.push(newContact({ name, id: mdcIdInput(v).value, type: "private", mode: "mdc", timeslot: 0 })); });
		};
		return h("div", { class: "w2-col" },
			crumbs(tk("mdc_section")),
			h("div", { class: "w2-box" }, h("h4", {}, tk("mdc_section")),
				h("div", { class: "form-grid" },
					field(tk(mdcView.decimal ? "mdc_radio_id_dec" : "mdc_radio_id"), radioId),
					h("div", { class: "form-row" }, h("label", { for: side.id }, side, " ", tk("mdc_sidetone"))),
					h("div", { class: "form-row" }, h("label", { for: decCk.id }, decCk, " ", tk("mdc_decimal"))),
					h("p", { class: "small muted" }, tk(mdcView.decimal ? "mdc_dec_help_dec" : "mdc_dec_help")),
					h("p", { class: "small muted" }, tk("mdc_trigger_note")))),
			h("div", { class: "w2-box" }, h("h4", {}, tk("mdc_list"), h("span", { class: "small muted" }, `  ${units().length}`)),
				h("div", { class: "w2-scroll" }, table), err,
				h("div", { class: "form-grid" }, field(tk("name"), nameIn), field(tk(mdcView.decimal ? "mdc_id_dec" : "mdc_id"), newId)),
				h("div", { class: "w2-btns" }, button(tk("create"), create, { primary: true }))));
	};

	// ── The right side for what is selected ──
	let right;
	if (at.type === "mdc") {
		right = mdcPane();
	} else if (at.type === "folder") {
		const f = at.f, ms = members(f);
		const nameIn = textIn(f.name, FOLDER_NAME_MAX, (v, el) => (v ? edit(() => { f.name = v; }) : void (el.value = f.name)));
		const settings = [field(tk("name"), nameIn)];
		if (f.trunked) {
			// The Trunked section's own list: tied to a trunked system now, or later. Its entries move with it
			const tr = systems.filter((x) => !x.conv);
			const cur = f.trunk ? String(tr.findIndex((x) => x.sys === f.trunk)) : "";
			settings.push(field(tk("system"), select([["", tk("system_none")], ...tr.map((x, i) => [i, x.name])], cur, (v) => edit(() => {
				f.trunk = v === "" ? null : tr[Number(v)].sys;
				if (f.trunk) for (const c of ms) if (!c.trunk) c.trunk = f.trunk;
			}))));
			if (!tr.length) settings.push(h("p", { class: "small muted" }, tk("system_none_help")));
		}
		if (!f.trunk && !f.trunked) {
			settings.push(field(tk("mode"), modeSel(f.mode, (v) => edit(() => {
				f.mode = v;
				for (const c of ms) if (v === "any") delete c.mode; else c.mode = v;	// the group's mode is every member's
			}))));
		}
		if (kind !== "tg") {
			// The zones every member has: ticking one adds it to all, clearing one takes it from all
			const common = m.zones.filter((z) => ms.length && ms.every((c) => zonesOf(c).includes(z)));
			settings.push(field(tk("zone_all"), checkList(`fz:${m.folders.indexOf(f)}`, m.zones, common, (z) => z.name, (zs) => edit(() => {
				const add = zs.filter((z) => !common.includes(z)), drop = common.filter((z) => !zs.includes(z));
				for (const c of ms) setZones(c, [...zonesOf(c).filter((z) => !drop.includes(z)), ...add.filter((z) => !zonesOf(c).includes(z))]);
			}), tk("zone_none"))));
		} else if (!f.trunk) {
			// W2WFP (w2wfp.md 37.4): the Mode/Channel systems this group serves: their channels' TX Contact lists offer it
			// conventional systems that carry the group's mode (Mixed carries every one; FM none)
			const fits = { dmr: ["dmr", "mixed"], nxdn: ["nxdn", "mixed"], p25: ["p25", "mixed"] };
			const sys = (m.w2systems ?? []).filter((s) => !s.trunk && s.proto !== "fm" &&
				(fits[f.mode]?.includes(s.proto) ?? true));
			settings.push(field(tk("systems"), checkList(`fs:${m.folders.indexOf(f)}`, sys, (f.systems ?? []).filter((s) => sys.includes(s)),
				(s) => s.name, (ss) => edit(() => { f.systems = ss; }), tk("systems_none"))));
		}
		const memberRow = (c, i) => {
			const idCell = textIn(c.type === "all" ? "" : c.id, 8, (v, el) => {
				const n = idOf(v, c.mode);
				if (n == null) return void (el.value = c.id);
				edit(() => { c.id = n; });
			});
			idCell.disabled = c.type === "all";
			const nm = textIn(c.name, 16, (v, el) => (v ? edit(() => { c.name = v; }) : void (el.value = c.name)));
			const last = kind === "tg" ? null : zoneList(`cz:${c.number ?? m.contacts.indexOf(c)}`, c);
			return h("tr", {}, h("td", {}, String(i + 1)), h("td", {}, idCell), h("td", {}, nm), last ? h("td", {}, last) : null,
				kind === "tg" ? h("td", {}, usedBy(c)) : null,
				h("td", {}, button(tk("delete"), () => edit(() => remove(m, "contacts", [c])), { quiet: true })));
		};
		const table = h("table", { class: "w2-list w2-edit" },
			h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, kind === "tg" ? tk("talkgroup") : tk("unit_id")), h("th", {}, tk("name")),
				kind === "tg" ? null : h("th", {}, tk("zone")), kind === "tg" ? h("th", {}, tk("used_by")) : null, h("th", {}, ""))),
			h("tbody", {}, ...ms.map(memberRow)));
		// A run of talkgroups at once: from, to, each named "<group> <n>"
		const fromIn = h("input", { type: "text", maxlength: 8, inputmode: "numeric", placeholder: tk("from"), size: 6 });
		const toIn = h("input", { type: "text", maxlength: 8, inputmode: "numeric", placeholder: tk("to"), size: 6 });
		const addRange = () => {
			const a = idOf(fromIn.value.trim(), f.mode), b = a == null ? null : idOf(toIn.value.trim(), f.mode);
			if (a == null || b == null) return;
			const lo = Math.min(a, b), hi = Math.max(a, b);
			if (hi - lo + 1 > 100) return void (err.textContent = tk("range_big"));
			if (m.contacts.length + (hi - lo + 1) > LIMITS.contacts) return void (err.textContent = tk("contacts_full", { max: LIMITS.contacts }));
			edit(() => {
				for (let n = lo; n <= hi; n++) {
					if (ms.some((c) => c.id === n)) continue;
					m.contacts.push(makeEntry({ trunk: f.trunk, folder: f }, `${f.name} ${n}`.slice(0, 16), n, f.mode));
				}
			});
		};
		right = h("div", { class: "w2-col" },
			crumbs(f.trunked || trunked(f.trunk) ? tk("trunked") : tk("conventional"), ...(f.trunk ? [sysName(f.trunk)] : []), f.name),
			h("div", { class: "w2-box" }, h("h4", {}, tk(kind === "tg" ? "group_tg" : "group_unit"), h("span", { class: "small muted" }, `  ${ms.length}`)),
				h("div", { class: "form-grid" }, ...settings),
				h("div", { class: "w2-btns" }, button(tk("delete_group"), () => edit(() => removeFolder(m, f, (cs) => remove(m, "contacts", cs))), { danger: true })),
				h("p", { class: "small muted" }, tk(kind === "tg" ? "group_help_tg" : "group_help_unit"))),
			h("div", { class: "w2-box" }, h("div", { class: "w2-scroll" }, table), err,
				kind === "tg" ? h("div", { class: "w2-btns" }, fromIn, toIn, button(tk("add_range"), addRange, { disabled: full() })) : null),
			newBox({ trunk: f.trunk, folder: f }));
	} else if (at.type === "single") {
		const c = at.c;
		const nameIn = textIn(c.name, 16, (v, el) => (v ? edit(() => { c.name = v; }) : void (el.value = c.name)));
		const idIn = textIn(c.type === "all" ? "" : c.id, 8, (v, el) => {
			const n = idOf(v, c.mode);
			if (n == null) return void (el.value = c.id);
			edit(() => { c.id = n; });
		});
		idIn.disabled = c.type === "all";
		const groups = m.folders.filter((f) => f.kind === kind && (f.trunk ?? null) === (c.trunk ?? null));
		const moveSel = select([["", tk("no_group")], ...groups.map((f, i) => [i, f.name])], c.folder ? groups.indexOf(c.folder) : "", (v) => edit(() => {
			const f = v === "" ? null : groups[Number(v)];
			if (!f) { delete c.folder; return; }
			c.folder = f;
			if (f.mode && f.mode !== "any") c.mode = f.mode;
		}));
		const fields = [field(tk("name"), nameIn), field(kind === "tg" ? tk("talkgroup") : tk("unit_id"), idIn)];
		if (!c.trunk && !c.folder) fields.push(field(tk("mode"), modeSel(c.mode, (v) => edit(() => { if (v === "any") delete c.mode; else c.mode = v; }))));
		if (kind !== "tg") fields.push(field(tk("zones"), zoneList(`sz:${m.contacts.indexOf(c)}`, c)));
		fields.push(field(tk("group"), moveSel));
		// W2WFP (w2wfp.md 38): the color Modern's RX band takes for this contact's calls
		const colored = colorEntries(m).length >= CONTACT_COLORS_MAX && !c.w2color;
		const colorSel = h("select", { disabled: colored, title: colored ? tk("color_full", { n: CONTACT_COLORS_MAX }) : null },
			h("option", { value: "" }, tk("color_none")),
			...CONTACT_COLORS.map(([name, css], i) => h("option", { value: String(i + 1), style: `background:${css};color:${name === "white" || name === "yellow" || name === "lime" ? "#000" : "#fff"}` }, tk("color_" + name))));
		colorSel.value = c.w2color ? String(c.w2color) : "";
		colorSel.addEventListener("change", () => edit(() => { if (colorSel.value) c.w2color = Number(colorSel.value); else delete c.w2color; }));
		const swatch = h("span", { class: "w2-swatch", style: `display:inline-block;width:1.2em;height:1.2em;border-radius:3px;vertical-align:middle;margin-left:6px;border:1px solid #888;background:${c.w2color ? CONTACT_COLORS[c.w2color - 1][1] : "transparent"}` });
		fields.push(h("div", { class: "form-row" }, h("label", {}, tk("color")), h("span", {}, colorSel, swatch),
			h("span", { class: "small muted" }, tk("color_help"))));
		right = h("div", { class: "w2-col" },
			crumbs(trunked(c.trunk) ? tk("trunked") : tk("conventional"), ...(c.trunk ? [sysName(c.trunk)] : []), ...(c.folder ? [c.folder.name] : []), c.name),
			h("div", { class: "w2-box" }, h("h4", {}, c.name, h("span", { class: "small muted" }, kind === "tg" ? `  ${usedBy(c)}` : "")),
				h("div", { class: "form-grid" }, ...fields), err,
				h("div", { class: "w2-btns" }, button(tk("delete"), () => edit(() => remove(m, "contacts", [c])), { danger: true }))));
	} else {
		const trunk = at.type === "system" ? at.sys : null;
		const title = at.type === "system" ? sysName(at.sys) : tk(at.trunked ? "trunked" : "conventional");
		right = h("div", { class: "w2-col" },
			crumbs(...(at.type === "system" ? [tk(trunked(at.sys) ? "trunked" : "conventional"), title] : [title])),
			at.type === "section" && at.trunked
				? h("div", {}, h("div", { class: "w2-box" }, h("p", { class: "muted" }, trunkSys.length ? tk("pick_system") : tk("no_trunked"))),
					newBox({ trunk: null, folder: null, trunked: true }))
				: newBox({ trunk, folder: null }),
			err);
	}
	return h("div", { class: "w2-kpg" }, tree, right);
}

// W2WFP (w2wfp.md 37.3): a channel's contact list and private calls, for its edit box in Mode/Channel
export function contactListEdit(ctx, c, edit) {
	const { model: m, t, h } = ctx;
	const lists = (m.folders ?? []).filter((f) => f.kind === "unit");
	const listSel = h("select", {}, h("option", { value: "" }, t("editor.w2c.clist_none")),
		...lists.map((f, i) => h("option", { value: String(i) }, f.name)));
	listSel.value = c.clist && lists.includes(c.clist) ? String(lists.indexOf(c.clist)) : "";
	listSel.addEventListener("change", () => edit(null, () => {
		c.clist = listSel.value === "" ? null : lists[Number(listSel.value)];
		if (!c.clist) c.privCalls = false;
	}));
	const priv = h("input", { type: "checkbox", id: "w2-privcalls", disabled: !c.clist });
	priv.checked = !!c.privCalls;
	priv.addEventListener("change", () => edit(null, () => { c.privCalls = priv.checked; }));
	return h("div", { class: "form-grid" },
		h("div", { class: "form-row" }, h("label", {}, t("editor.w2c.clist")), listSel),
		h("div", { class: "form-row" }, h("label", { for: "w2-privcalls" }, priv, " ", t("editor.w2c.priv_calls"))),
		h("p", { class: "small muted" }, t("editor.w2c.clist_help")));
}

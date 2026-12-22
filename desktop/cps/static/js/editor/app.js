// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The Codeplug Editor page: a codeplug from a file or a radio, edited in tables and forms, saved to a file or
// written back to the radio. Everything runs in the page; the codeplug never leaves it unless the user puts it in a
// bug report (report.js). The working codeplug is kept in this browser (IndexedDB) so a reload doesn't lose edits.

import { openRrImport } from "./rrpart.js";
import { computerZone, DST_US, DST_EU, DST_MASK } from "../codeplug/clock.js";
import { NXDN_ALIAS_MAX } from "../codeplug/nxdnalias.js";
import { IDENT_IDS, DMR_ALIAS_MAX, CALLSIGN_MAX, callsignOk, identAliasOk, emptyIdent, parseIdentId, showIdentId } from "../codeplug/ident.js";
import { h, svg, t, ROOT, HOME, button, notice, download, progressBar, num as fmtNum, date as fmtDate } from "../flasher/dom.js";
import { equal } from "../flasher/bytes.js";
import { SerialStream, serialSupported, serialApi, RFOUNDRY_USB, CABLES, browserErrorKey, noDeviceChosen, knownRadioPort } from "../flasher/link.js";
import { CodeplugImage, IDDB_HEADER, EDITOR_REGIONS } from "../codeplug/image.js";
import { decode, encode, empty, remove, validate, newChannel, newContact, numberAll, assignNumbers, followListen, duplicateChannels, listenBand, isTalkGroupChannel, zoneTalkGroups } from "../codeplug/model.js";
import { LIMITS, decodeGeneral, decodeKeys, KEY_FNS, KEY_FN_RETIRED, KEY_FN_PRESS_ONLY, KEY_FN_HOLD_ONLY } from "../codeplug/records.js";
import { personalityTab, zoneChannelTab } from "./kpg.js";
import { scanTab } from "./scan.js";
import { pagingTab } from "./paging.js";
import { securityTab } from "./security.js";
import { transferTab } from "./transfer.js";
import { talkgroupsTab } from "./talkgroups.js";
import { isTalkgroup } from "../codeplug/contactfolders.js";
import { CpsSerial, TransportError, estimate, keepIdentity, keepForTransfer, iddbRanges, idDbEnd } from "../codeplug/transport.js";
import { fitForTarget } from "../codeplug/transfer.js";
import { FastError } from "../codeplug/fastlink.js";
import { areaForWrite, KEYS, RECORD_KEYS, SIG_HZ_MAX, SIG_HZ_UNIT, SIG_MS_MAX, SIG_STEPS } from "../codeplug/kv.js";
import { toSerial, CLICK_WAIT_MS } from "../flasher/netmode.js";
import { convert as convertDb, readHeader as dbHeader } from "../codeplug/iddb.js";
import { convertIddb, fitIddb, eraseIddb, iddbEnd } from "../codeplug/sources/output.js";
import { FakeCpsRadio } from "../codeplug/fakecps.js";
import { Grid } from "./grid.js";
import { History } from "./undo.js";
import { bulkColumns, columns, channelForm, formDialog, membersDialog, refLabel, parseAreaKey } from "./views.js";
import { systemsTab, systemsShown, modeSettingsPart } from "./modesview.js";
import { syncModes, countSecrets, withoutSecrets } from "../codeplug/channelmodes.js";
import { openFile, saveBytes, tftpBytes, datedName, FileError, imageFrom, saveDraft, loadDraft, clearDraft, saveRadioImage, loadRadioImage } from "./files.js";
import { extensions } from "./extensions.js";
import "./parts.js";
import * as diag from "../diag.js";
import { initReporting, reportedLine } from "../report.js";
import { updateFor } from "../flasher/version.js";
import { reportRadioFirmware } from "../updatenotice.js";
// W2WFP audio (w2wfp.md 36): the EQ styles in the radio's order (VOICE_EQ_*)
const EQ_STYLES = ["flat", "clear", "bright", "bass", "warm", "lowcut"];

// W2WFP: no Channels tab; channels are edited in their systems (System/Channel)
// W2WFP (w2wfp.md 37): Talkgroups and Contacts are the contact table as folders; the table itself is an advanced tab
// W2WFP (w2wfp.md 17.2): the DMR ID Database is part of the Contacts tab, not a tab of its own
// W2WFP paging (paging.js, docs/spec/paging.md): the Paging tab builds the pagers a channel is given, and the radio's
// Pager menu sends a page from one. The FM audio route that hears a page is built (paging.md 2.2)
const TABS = ["radio", "w2pers", "w2zone", "w2scan", "w2pager", "w2sec", "transfer", "channels", "zones", "talkgroups", "w2contacts", "contacts", "rxLists", "dtmfContacts", "aprs", "systems", "problems"];
const TABLE_MAX = { channels: LIMITS.channels, zones: LIMITS.zones, contacts: LIMITS.contacts, rxLists: LIMITS.rxLists, dtmfContacts: LIMITS.dtmfContacts, aprs: LIMITS.aprs };

const S = {
	model: null,
	history: new History(),
	fileName: "codeplug",
	dirty: false,
	tab: "w2pers",
	grid: null,
	radios: [],
	conn: null,		// {transport, radio, image: the radio's bytes as last read or written, cable}
	lastRadioImage: null,	// the last connection's image, for a bug report after it closed
	areaSource: null,	// only a read/write on this connection establishes a settings merge baseline
	iddbChanged: false,
	sim: location.hash.startsWith("#sim"),		// #sim-foreign: a radio still holding stock data in its settings area
	filter: {},
};

const root = document.getElementById("editor");
const appbar = h("div", { class: "ed-appbar" });
const toolbar = h("div", { class: "ed-iconbar" });
const status = h("div", { class: "ed-status" });
const side = h("aside", { class: "ed-side" });
const crumb = h("nav", { class: "ed-crumb", "aria-label": t("editor.nav.path") });
const pageHead = h("header", { class: "ed-page" });
const dock = h("div", { class: "ed-dock" });
const view = h("div", { class: "ed-view" });
const messages = h("div", { class: "ed-messages", "aria-live": "polite" });

// --- Model changes ---

function load(model, name, { fromRadio = false } = {}) {
	S.model = model;
	S.areaSource = fromRadio ? S.conn : null;
	S.fileName = name;
	S.history.reset();
	S.dirty = false;
	S.iddbChanged = false;
	S.iddbSkipped = null;
	if (!fromRadio && S.conn) S.conn.dbKnown = false;
	refresh();
	draftSoon();
	// W2WFP (w2wfp.md 47): broadcast channels were dropped (decode); writing the codeplug removes them from the radio
	if (model.bcastRemoved) {
		S.dirty = true;
		say(t("editor.bcast_removed", { n: model.bcastRemoved }), "warn");
	}
}

// Run fn as one undoable change. A channel it left in a listen band (an import, a pasted RX) gets TX on RX in the same
// step, as decode gives a loaded one
function change(label, fn) {
	S.history.record(S.model, label);
	const r = fn();
	if (r === false) {
		S.history.cancel();
		return false;
	}
	for (const c of S.model.channels) followListen(c);
	// W2WFP (w2wfp.md 47): an import's broadcast stations are the radio's FM radio, not channels
	const bcast = S.model.channels.filter((c) => listenBand(c.rxHz) === "bcast");
	if (bcast.length) {
		remove(S.model, "channels", bcast);
		say(t("editor.bcast_removed", { n: bcast.length }), "warn");
	}
	S.dirty = true;
	refresh();
	draftSoon();
	return true;
}

let draftTimer = null;
function draftSoon() {
	clearTimeout(draftTimer);
	draftTimer = setTimeout(() => {
		try {
			saveDraft({ bytes: saveBytes(encode(S.model)), name: S.fileName, dirty: S.dirty, at: new Date().toISOString() });
		} catch {
			// an invalid model can't be encoded yet; the next change saves it
		}
	}, 800);
}

// report: a failure worth a bug report gets the way to make one
// report: the record of the error shown (diag.error's return): under the message, that it was sent automatically, or
// how to report it
function say(text, kind = "info", { report = null } = {}) {
	if (kind === "bad") diag.note(`shown: ${text}`);
	const n = h("div", { class: `notice ${kind}` }, h("p", {}, text));
	const line = report ? reportedLine(report) : null;
	if (line) n.append(line);
	const close = button("×", () => n.remove(), { quiet: true });
	close.setAttribute("aria-label", t("editor.dismiss"));
	n.prepend(close);
	close.classList.add("ed-dismiss");
	messages.replaceChildren(n);
}

// --- Rendering ---

function problems() {
	return validate(S.model, { bands: S.conn?.radio?.bands_hz || null, features: features() });
}

// The connected radio's firmware features (its probe), which say the channel modes it runs; null without a radio
function features() {
	return S.conn ? S.conn.probe?.features ?? "" : null;
}

function refresh() {
	const p = problems();
	const errors = p.filter((x) => x.level === "error").length;
	renderToolbar(errors);
	const counts = {
		channels: S.model.channels.length, zones: S.model.zones.length, contacts: S.model.contacts.length,
		talkgroups: S.model.contacts.filter(isTalkgroup).length, w2contacts: S.model.contacts.filter((c) => !isTalkgroup(c)).length,
		rxLists: S.model.rxLists.length, dtmfContacts: S.model.dtmfContacts.length, aprs: S.model.aprs.length,
		systems: S.model.systems?.length || 0, iddb: S.model.iddb?.count || 0, problems: p.length,
	};
	renderNav(counts, errors);
	renderPage();
	renderDock(p, errors);
	const conn = S.conn ? t("editor.status.connected", { radio: S.conn.radio.name }) : "";
	status.textContent = [S.fileName, S.dirty ? t("editor.status.unsaved") : t("editor.status.saved"), conn].filter(Boolean).join(" · ");
	renderView(p);
}

// The left side's categories: the same tabs as before, grouped the way a radio's programming software lists them
const NAV = [
	["editor.nav.configuration", ["radio", "w2pager", "w2scan", "w2sec"]],
	["editor.nav.programming", ["w2pers", "w2zone", "talkgroups", "w2contacts", "transfer"]],
	["editor.nav.advanced", ["channels", "zones", "systems", "contacts", "rxLists", "dtmfContacts", "aprs"], true],
];
// The table a tab's count comes from (W2WFP: the KPG-style screens edit the channels, zones and contacts)
const TAB_COUNT = { w2pers: "channels", w2zone: "zones", w2scan: null, w2pager: null, w2sec: null, talkgroups: "talkgroups", w2contacts: "w2contacts" };

function renderNav(counts, errors) {
	const advanced = advancedPref();
	const item = (k) => {
		const n = TAB_COUNT[k] ? counts[TAB_COUNT[k]] : counts[k];
		return h("button", { type: "button", role: "tab", "aria-selected": String(S.tab === k), class: k === "problems" && errors ? "has-errors" : "",
			onclick: () => show(k) }, h("span", {}, t(`editor.tab.${k}`)), n != null ? h("span", { class: "ed-count" }, String(n)) : null);
	};
	const groups = NAV.filter(([, , adv]) => advanced || !adv).map(([title, keys]) =>
		h("section", { class: "ed-nav-group" }, h("h3", {}, t(title)), h("div", { class: "ed-nav-items" }, ...keys.map(item))));
	const adv = h("label", { class: "ed-nav-adv small muted", title: t("editor.w2.advanced_tabs_help") },
		h("input", { type: "checkbox", checked: advanced, onchange: (e) => {
			advancedPref(e.target.checked);
			if (!e.target.checked && ADVANCED_TABS.includes(S.tab)) S.tab = "w2zone";
			refresh();
		} }), " ", t("editor.w2.advanced_tabs"));
	side.replaceChildren(h("h2", {}, t("editor.nav.title")), ...groups,
		h("section", { class: "ed-nav-group ed-nav-foot" }, h("div", { class: "ed-nav-items" }, item("problems"))), adv);
}

// Where the user is, and what the page is: the strip over the work area
const NAV_GROUP_OF = Object.fromEntries(NAV.flatMap(([title, keys]) => keys.map((k) => [k, title])));
function renderPage() {
	const group = NAV_GROUP_OF[S.tab] ? t(NAV_GROUP_OF[S.tab]) : t("editor.nav.advanced");
	crumb.replaceChildren(h("span", {}, t("editor.nav.codeplug")), h("span", { class: "ed-crumb-sep" }, "\u203a"),
		h("span", {}, group), h("span", { class: "ed-crumb-sep" }, "\u203a"),
		h("span", { class: "ed-crumb-here", "aria-current": "page" }, t(`editor.tab.${S.tab}`)));
	const sub = t(`editor.page.${S.tab}`);
	pageHead.replaceChildren(h("div", { class: "ed-page-text" }, h("h1", {}, t(`editor.tab.${S.tab}`)),
			(h("p", { class: "small muted" }, sub === `editor.page.${S.tab}` ? t("editor.page.lead") : sub))),
		h("span", { class: "ed-chip" }, t("editor.page.radio")));
}

// The two panes along the bottom: what the codeplug's checks say, and what the field under the cursor is
function renderDock(p, errors) {
	const warnings = p.length - errors;
	const line = (n, key) => h("a", { href: "#problems", onclick: (e) => { e.preventDefault(); show("problems"); } }, t(key, { n }));
	const box = dock.querySelector(".ed-fieldinfo-text");
	dock.replaceChildren(
		h("section", { class: "ed-dock-pane ed-dock-validation" }, h("h2", {}, t("editor.dock.validation")),
			h("p", { class: errors ? "ed-err" : "" }, line(errors, "editor.dock.errors"), " \u00b7 ", line(warnings, "editor.dock.warnings"))),
		h("section", { class: "ed-dock-pane" }, h("h2", {}, t("editor.dock.field")),
			h("p", { class: "ed-fieldinfo-text small" }, box?.textContent || t("editor.dock.field_none"))),
	);
}

// The field under the cursor: its label, so the bottom pane can say what it is
function fieldInfoFor(el) {
	const field = el.closest?.("[data-field], .form-row, .ed-field");
	const label = el.getAttribute?.("aria-label") || field?.querySelector?.("label, .form-label")?.textContent
		|| el.closest?.("label")?.textContent || "";
	const name = String(label).replace(/\s+/g, " ").trim();
	return name ? name : "";
}
function watchFields() {
	const set = (text) => {
		const box = dock.querySelector(".ed-fieldinfo-text");
		if (box) box.textContent = text || t("editor.dock.field_none");
	};
	view.addEventListener("focusin", (e) => set(fieldInfoFor(e.target)));
	view.addEventListener("mouseover", (e) => {
		const el = e.target.closest?.("button, input, select, textarea, [data-field]");
		if (el && view.contains(el)) set(fieldInfoFor(el));
	});
}

function show(tab) {
	// the DMR ID Database opens in Contacts
	if (tab === "iddb") {
		tab = "w2contacts";
		S.ridOpen = true;
	}
	S.tab = tab;
	S.grid = null;
	refresh();
}

// --- The frame: menu bar, icon bar, the two bottom panes ---

// The pen strokes of the toolbar's icons (24x24, drawn with the ink colour), so the program looks like a program
const ICON = {
	open: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H6l-3 8V7Zm3 5h16l-3 7H3l3-7Z",
	save: "M5 4h11l3 3v13H5V4Zm3 0v5h7V4M8 13h8v7H8v-7Z",
	read: "M12 4v10m0 0 4-4m-4 4-4-4M4 17v2h16v-2",
	write: "M12 20V10m0 0 4 4m-4-4-4 4M4 7V5h16v2",
	connect: "M12 20V6M9.5 6 12 3.2 14.5 6M12 14l-3.6-2.6V9M12 14l3.6-2.6V9M7.4 7.2h2v1.9h-2zM14.6 7.2h2v1.9h-2z",
	undo: "M9 7 4 12l5 5M4 12h9a6 6 0 0 1 6 6",
	redo: "m15 7 5 5-5 5m5-5h-9a6 6 0 0 0-6 6",
};
const icon = (name) => svg("svg", { class: "ed-ico", viewBox: "0 0 24 24", width: "22", height: "22", "aria-hidden": "true",
	fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round" },
	svg("path", { d: ICON[name] }));
// A toolbar button: the icon over its name, as a radio program's toolbar has them. `label` is the short name on the
// button; `key` its full one, in the tooltip and for a screen reader
const tool = (key, name, onclick, { label = key, disabled = false, primary = false } = {}) =>
	h("button", { type: "button", class: `ed-tool${primary ? " ed-tool-main" : ""}`, onclick, disabled, title: t(key), "aria-label": t(key) },
		icon(name), h("span", {}, t(label)));
const closeMenus = () => appbar.querySelectorAll("details[open]").forEach((d) => d.open = false);
const menu = (key, ...items) => {
	const d = h("details", { class: "ed-menu ed-topmenu" }, h("summary", {}, t(key)), h("div", { class: "ed-menu-list" }, ...items));
	d.addEventListener("click", (e) => {
		if (e.target.closest(".ed-menu-list button, .ed-menu-list a")) d.open = false;
	});
	return d;
};

// The file chooser one Open uses, shared by the menu and the toolbar
let fileInput = null;
function openFilePick() {
	fileInput?.click();
}

function renderToolbar(errors) {
	const save = h("details", { class: "ed-menu ed-tool-menu" },
		h("summary", { class: "ed-tool", title: t("editor.save"), "aria-label": t("editor.save") }, icon("save"), h("span", {}, t("editor.tool.save"))),
		h("div", { class: "ed-menu-list" },
			button(t("editor.save.bin"), () => saveFile("bin")),
			button(t("editor.save.tftp"), () => saveFile("tftp")),
			...extensions.saveItems(api()).map(([label, fn]) => button(label, fn))));
	save.addEventListener("click", (e) => {
		if (e.target.closest(".ed-menu-list button")) save.open = false;
	});
	if (!fileInput) fileInput = h("input", { type: "file", accept: ".bin,.zip,.yaml,.yml,.csv,.txt", hidden: true, onchange: async () => {
		const f = fileInput.files?.[0];
		fileInput.value = "";
		if (f) await openPicked(f.name, new Uint8Array(await f.arrayBuffer()));
	} });
	toolbar.replaceChildren(
		tool("editor.open", "open", openFilePick, { label: "editor.tool.open" }),
		save,
		h("span", { class: "ed-tool-sep", "aria-hidden": "true" }),
		tool("editor.read", "read", readRadio, { label: "editor.tool.read" }),
		tool("editor.write", "write", writeRadio, { primary: true, label: "editor.tool.write" }),
		h("span", { class: "ed-tool-sep", "aria-hidden": "true" }),
		tool("editor.connect", "connect", connectOnly, { label: "editor.tool.connect" }),
		h("span", { class: "ed-tool-sep", "aria-hidden": "true" }),
		tool("editor.undo", "undo", undo, { disabled: !S.history.canUndo, label: "editor.tool.undo" }),
		tool("editor.redo", "redo", redo, { disabled: !S.history.canRedo, label: "editor.tool.redo" }),
		fileInput,
	);
	// The menu bar: the same actions, named the way the icons are (and the ones a toolbar has no room for)
	const docs = h("a", { class: "btn btn-quiet", href: `${HOME}docs/index.html` }, t("editor.menu.docs"));
	const report = h("a", { class: "btn btn-quiet", href: `${HOME}support/index.html` }, t("editor.menu.support"));
	appbar.replaceChildren(
		h("div", { class: "ed-brand" }, h("span", { class: "ed-brand-mark", "aria-hidden": "true" }, "RW"),
			h("span", { class: "ed-brand-name" }, "RadioWorks"), h("span", { class: "ed-badge" }, "CPS")),
		h("nav", { class: "ed-menubar", "aria-label": t("editor.menu.bar") },
			menu("editor.menu.file",
				button(t("editor.new"), newCodeplug), button(t("editor.open"), openFilePick),
				button(t("editor.save.bin"), () => saveFile("bin")), button(t("editor.save.tftp"), () => saveFile("tftp")),
				...extensions.saveItems(api()).map(([label, fn]) => button(label, fn)),
				button(t("editor.rr.menu"), () => openRrImport(api()), { quiet: true })),
			menu("editor.menu.device",
				button(t("editor.connect"), connectOnly), button(t("editor.read"), readRadio),
				button(t("editor.write"), writeRadio), button(t("editor.tab.problems"), () => show("problems"))),
			menu("editor.menu.help", docs, report, button(t("editor.tab.problems"), () => show("problems")))),
		h("span", { class: `ed-conn${S.conn ? " ed-conn-on" : ""}`, title: S.conn ? S.conn.radio.name : t("editor.status.disconnected") },
			h("span", { class: "ed-conn-dot", "aria-hidden": "true" }),
			S.conn ? t("editor.status.connected", { radio: S.conn.radio.name }) : t("editor.status.disconnected")),
	);
}

// Connect: the port chooser, then the radio's answer, without reading or writing anything
async function connectOnly() {
	closeMenus();
	await exclusive(async () => {
		try {
			const c = await connect();
			if (c) say(t("editor.connect.ok", { radio: c.radio.name }), "ok");
			refresh();
		} catch (e) {
			await fail("connect", e);
		}
	});
}

function renderView(p) {
	const tab = S.tab;
	if (tab === "radio") return view.replaceChildren(radioTab());
	if (tab === "w2pers") return view.replaceChildren(personalityTab(kpgCtx()));	// W2WFP: KPG-style screens
	if (tab === "w2zone") return view.replaceChildren(zoneChannelTab(kpgCtx()));
	if (tab === "w2scan") return view.replaceChildren(scanTab(kpgCtx()));	// W2WFP: scan lists
	if (tab === "w2pager") return view.replaceChildren(pagingTab(kpgCtx()));	// W2WFP: pagers (paging.md 3)
	if (tab === "w2sec") return view.replaceChildren(securityTab(kpgCtx()));	// W2WFP: the codeplug password and the wipe
	if (tab === "transfer") return view.replaceChildren(transferTab(kpgCtx()));	// W2WFP: radio-to-radio transfer
	if (tab === "talkgroups" || tab === "w2contacts" || tab === "iddb") {	// W2WFP (w2wfp.md 37, 17.2)
		const unit = tab !== "talkgroups";
		const tools = h("div", { class: "w2-btns" }, button(t("editor.w2c.import_tg"), () => openRrImport(api()), { quiet: true }));
		// Contacts houses the DMR ID Database (RadioID.net): folded under the contacts, open when asked for
		let rid = null;
		if (unit) {
			rid = h("details", { class: "w2-rid", open: !!S.ridOpen },
				h("summary", {}, h("strong", {}, t("editor.tab.iddb")), " ",
					h("span", { class: "small muted" }, S.model.iddb?.count ? String(S.model.iddb.count) : "")),
				extensions.iddbTab(api()));
			rid.addEventListener("toggle", () => (S.ridOpen = rid.open));
		}
		return view.replaceChildren(...[tools, talkgroupsTab(kpgCtx(), unit ? "unit" : "tg"), rid].filter(Boolean));
	}
	if (tab === "systems") return view.replaceChildren(systemsTab(api(), features()));
	if (tab === "problems") return view.replaceChildren(problemsTab(p));
	// a table: keep the grid (focus, sort, selection) when only its rows changed
	if (S.grid && S.grid.table === tab) {
		S.grid.g.setRows(S.model[tab]);
		S.grid.update();
		return;
	}
	const g = new Grid({
		columns: columns(tab, S.model, t, { features: features() }), rows: S.model[tab], t, empty: t(`editor.empty.${tab}`),
		onChange: (row, col, value) => {
			let err = null;
			change(t("editor.undo.edit"), () => {
				err = col.set(row, value);
				return err ? false : undefined;
			});
			return err;
		},
		onSelect: () => S.grid?.update(),
		onOpen: tab === "channels" || tab === "zones" || tab === "rxLists" ? (r) => openRecord(tab, r) : null,
	});
	g.filter = S.filter[tab] || "";
	g.render();
	const filter = h("input", { type: "search", class: "ed-filter", placeholder: t("editor.filter"), "aria-label": t("editor.filter"), value: g.filter,
		oninput: (e) => {
			S.filter[tab] = e.target.value;
			g.setFilter(e.target.value);
		} });
	const actions = h("div", { class: "ed-actions" });
	const update = () => actions.replaceChildren(...tableActions(tab, g));
	S.grid = { table: tab, g, update };
	update();
	view.replaceChildren(h("div", { class: "ed-bar" }, actions, filter), g.el);
}

function tableActions(tab, g) {
	const sel = g.selection();
	const full = S.model[tab].length >= TABLE_MAX[tab];
	const numbered = tab !== "zones";
	const out = [
		// first, so it sits above the row checkboxes it acts on; not on a table with nothing it can set (zones, RX lists)
		bulkColumns(tab, S.model, t, { features: features() }).length ? button(sel.length ? t("editor.bulk_edit_n", { n: sel.length }) : t("editor.bulk_edit"), () => bulkSet(tab, g), { disabled: sel.length < 2 }) : null,
		button(t("editor.add"), () => addRecord(tab, g), { disabled: full }),
		button(t("editor.duplicate"), () => duplicate(tab, g), { disabled: full || !g.targets().length }),
		button(t("editor.delete"), () => del(tab, g), { disabled: !g.targets().length, danger: true }),
		button(t("editor.move_up"), () => move(tab, g, -1), { disabled: !g.targets().length, quiet: true }),
		button(t("editor.move_down"), () => move(tab, g, 1), { disabled: !g.targets().length, quiet: true }),
	].filter(Boolean);
	if (numbered) out.push(button(t("editor.renumber"), () => renumber(tab), { quiet: true }));
	// W2WFP P2.1: the master channel list puts the ticked channels in a zone at once
	if (tab === "channels") out.splice(1, 0, button(t("editor.allch.add_to_zone", { n: g.targets().length }), () => addToZone(g),
		{ disabled: !g.targets().length || !S.model.zones.length }));
	// W2WFP (w2wfp.md 28): talkgroups in bulk, a trunked system's own when one is picked in the dialog
	if (tab === "contacts") out.push(button(t("editor.w2c.import_tg"), () => openRrImport(api()), { quiet: true }));
	out.push(...extensions.tableActions(tab, api()));
	return out;
}

// --- Table actions ---

function blank(tab) {
	const n = (base) => {
		const names = new Set(S.model[tab].map((x) => x.name));
		let i = S.model[tab].length + 1;
		while (names.has(`${base} ${i}`)) i++;
		return `${base} ${i}`;
	};
	switch (tab) {
	case "channels": return newChannel({ name: n(t("editor.new.channel")) });
	case "contacts": return newContact({ name: n(t("editor.new.contact")), id: 9 });
	case "zones": return { name: n(t("editor.new.zone")), channels: [] };
	case "rxLists": return { number: null, name: n(t("editor.new.rx_list")), contacts: [] };
	case "dtmfContacts": return { number: null, name: n(t("editor.new.dtmf")), code: "0" };
	case "aprs": return { number: null, name: "APRS", ssid: 7, lat: 0, lon: 0, path1: "WIDE1-1", path2: "", symTable: "/", symCode: ">", comment: "", txHz: 0, baud300: false, useFixed: false, qsy: false, silent: false, ambiguity: 0 };
	}
}

function addRecord(tab, g) {
	const r = blank(tab);
	change(t("editor.undo.add"), () => {
		S.model[tab].push(r);
		if (tab !== "zones") assignNumbers(S.model[tab], TABLE_MAX[tab]);
	});
	g.focusRow(r);
	if (tab === "zones" || tab === "rxLists") openRecord(tab, r);
}

function duplicate(tab, g) {
	const src = g.targets();
	const room = TABLE_MAX[tab] - S.model[tab].length;
	change(t("editor.undo.duplicate"), () => {
		for (const r of src.slice(0, room)) {
			const c = { ...r, number: null, name: (r.name + " +").slice(0, tab === "aprs" ? LIMITS.aprsName : LIMITS.name) };
			for (const k of Object.keys(c)) if (Array.isArray(c[k])) c[k] = c[k].slice();
			S.model[tab].push(c);
		}
		if (tab !== "zones") assignNumbers(S.model[tab], TABLE_MAX[tab]);
	});
}

function del(tab, g) {
	const items = g.targets();
	if (!items.length) return;
	const go = () => change(t("editor.undo.delete"), () => remove(S.model, tab, items));
	if (items.length === 1) return go();
	confirmDialog(t("editor.delete_confirm", { n: items.length }), t("editor.delete"), go);
}

function move(tab, g, d) {
	const items = g.targets();
	change(t("editor.undo.move"), () => {
		if (tab === "zones") {
			const list = S.model.zones;
			const idx = items.map((x) => list.indexOf(x)).sort((a, b) => (d < 0 ? a - b : b - a));
			for (const i of idx) {
				const j = i + d;
				if (j < 0 || j >= list.length || items.includes(list[j])) continue;
				[list[i], list[j]] = [list[j], list[i]];
			}
			return;
		}
		// numbered records swap numbers with their neighbor in number order
		const list = [...S.model[tab]].sort((a, b) => a.number - b.number);
		const idx = items.map((x) => list.indexOf(x)).sort((a, b) => (d < 0 ? a - b : b - a));
		for (const i of idx) {
			const j = i + d;
			if (j < 0 || j >= list.length || items.includes(list[j])) continue;
			[list[i].number, list[j].number] = [list[j].number, list[i].number];
			[list[i], list[j]] = [list[j], list[i]];
		}
		S.model[tab].sort((a, b) => a.number - b.number);
	});
	g.sort = null;
	g.render();
}

function renumber(tab) {
	change(t("editor.undo.renumber"), () => {
		const list = [...S.model[tab]].sort((a, b) => a.number - b.number);
		list.forEach((r, i) => (r.number = i + 1));
		S.model[tab] = list;
	});
}

function bulkSet(tab, g) {
	const rows = g.selection();
	const cols = bulkColumns(tab, S.model, t, { features: features() });
	if (!cols.length) return;
	const pickCol = h("select", {}, ...cols.map((c, i) => h("option", { value: String(i) }, c.label)));
	const slot = h("div");
	const errs = h("p", { class: "notice bad", hidden: true });
	let input;
	const fill = () => {
		const c = cols[pickCol.selectedIndex];
		if (c.type === "select") {
			const opts = c.options(rows[0]);
			input = h("select", {}, ...opts.map(([, label], i) => h("option", { value: String(i) }, label)));
			input._opts = opts;
		} else if (c.type === "bool") {
			input = h("select", {}, h("option", { value: "1" }, t("editor.yes")), h("option", { value: "0" }, t("editor.no")));
		} else input = h("input", { type: "text" });
		slot.replaceChildren(h("label", {}, t("editor.value"), input));
	};
	pickCol.addEventListener("change", fill);
	fill();
	dialog(t("editor.bulk_edit_n", { n: rows.length }), [h("label", {}, t("editor.field"), pickCol), slot, errs], t("editor.apply"), (close) => {
		const c = cols[pickCol.selectedIndex];
		const v = c.type === "select" ? input._opts[input.selectedIndex][0] : c.type === "bool" ? input.value === "1" : input.value;
		let err = null;
		change(t("editor.undo.edit"), () => {
			for (const r of rows) {
				err = c.set(r, v);
				if (err) return false;
			}
		});
		if (err) {
			errs.hidden = false;
			errs.textContent = err;
			return;
		}
		close();
	});
}

// W2WFP P2.1: the channels ticked in the master list (or the one focused) added to the end of a zone, each once, as
// many as the zone has room for; one undo step
function addToZone(g) {
	const rows = g.targets();
	const zones = S.model.zones;
	if (!rows.length || !zones.length) return;
	const pick = h("select", {}, ...zones.map((z, i) => h("option", { value: String(i) }, z.name)));
	const errs = h("p", { class: "notice bad", hidden: true });
	dialog(t("editor.allch.add_to_zone", { n: rows.length }), [h("label", {}, t("editor.tab.zones"), pick), errs], t("editor.apply"), (close) => {
		const z = zones[pick.selectedIndex];
		const add = rows.filter((r) => !z.channels.includes(r));
		if (z.channels.length + add.length > LIMITS.zoneChannels) {
			errs.hidden = false;
			errs.textContent = t("editor.allch.zone_full", { name: z.name, max: LIMITS.zoneChannels });
			return;
		}
		const groups = add.filter(isTalkGroupChannel).length;
		if (zoneTalkGroups(z) + groups > LIMITS.zoneGroups) {
			errs.hidden = false;
			errs.textContent = t("editor.allch.zone_groups_full", { name: z.name, max: LIMITS.zoneGroups });
			return;
		}
		if (add.length) change(t("editor.undo.edit"), () => { z.channels.push(...add); });
		close();
	});
}

function openRecord(tab, r) {
	if (tab === "channels") {
		// a channel of a kind keeps its stand-in record (channelmodes.js syncModes), whatever the form's hidden fields hold
		formDialog(t("editor.channel_title", { name: r.name }), channelForm(S.model, t, { features: features() }), r, t, (work) => change(t("editor.undo.edit"), () => {
			Object.assign(r, work);
			delete r.w2useGlobal;	// W2WFP: the form's own (views.js)
			syncModes(S.model);
		}));
	} else if (tab === "zones") {
		membersDialog(t("editor.zone_title", { name: r.name }), r.channels, [...S.model.channels].sort((a, b) => a.number - b.number), LIMITS.zoneChannels, t,
			(c) => `${c.number} · ${c.name}`, (list) => change(t("editor.undo.edit"), () => (r.channels = list)),
			{ maxGroups: LIMITS.zoneGroups, isGroup: isTalkGroupChannel,
				countText: (list) => `${t("editor.w2k.tg_count", { n: list.filter(isTalkGroupChannel).length, max: LIMITS.zoneGroups })} · ${t("editor.w2k.ch_count", { n: list.length, max: LIMITS.zoneChannels })}` });
	} else if (tab === "rxLists") {
		membersDialog(t("editor.rx_list_title", { name: r.name }), r.contacts, S.model.contacts.filter((c) => c.type === "group"), LIMITS.rxListContacts, t,
			(c) => `${c.name} (${c.id})`, (list) => change(t("editor.undo.edit"), () => (r.contacts = list)));
	}
}

// --- Radio tab: the radio-wide settings ---

// W2WFP: each radio's assignable keys in role order (the board's side keys, then its home keys: boards/<id>/board.c);
// homeFirst is the first home key's role
const KEY_ROLE_NAMES = {
	dm32: Object.assign(["SK1 (just below PTT)", "SK2 (lower side key)", "P1", "P2"], { homeFirst: 2 }),
};

function radioTab() {
	const g = S.model.general;
	const field = (key, label, max, help, parse, show) => {
		const input = h("input", { type: "text", value: show ? show(g[key]) : (g[key] ?? ""), maxlength: max, id: "g-" + key, spellcheck: "false" });
		const err = h("span", { class: "small ed-err" });
		input.addEventListener("change", () => {
			const res = parse(input.value);
			if (res.error) {
				err.textContent = res.error;
				return;
			}
			err.textContent = "";
			change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [key]: res.value }));
		});
		return h("div", { class: "form-row" }, h("label", { for: "g-" + key }, label), input, help ? h("span", { class: "small muted" }, help) : null, err);
	};
	const text = (max) => (v) => (v.length > max ? { error: t("editor.err.too_long", { max }) } : { value: v });
	const num = (lo, hi) => (v) => {
		const n = Number(v.trim() || 0);
		return Number.isInteger(n) && n >= lo && n <= hi ? { value: n } : { error: t("editor.err.range", { min: lo, max: hi }) };
	};
	// a number kept as a key of the settings area (kv.js KEYS): the row gives its range, empty is an absent key
	const areaKey = (name) => (v) => parseAreaKey(KEYS.find((row) => row.name === name), v, t);
	// a bool kept as a key of the settings area: Not set (an absent key, the radio keeps its own), On or Off
	const onOff = (key, label) => {
		const sel = h("select", { id: "g-" + key },
			h("option", { value: "" }, t("editor.general.not_set")),
			h("option", { value: "1" }, t("editor.general.on")),
			h("option", { value: "0" }, t("editor.general.off")));
		sel.value = g[key] == null ? "" : g[key] ? "1" : "0";
		sel.addEventListener("change", () => change(t("editor.undo.edit"),
			() => (S.model.general = { ...S.model.general, [key]: sel.value === "" ? null : sel.value === "1" })));
		return h("div", { class: "form-row" }, h("label", { for: "g-" + key }, label), sel,
			h("span", { class: "small muted" }, t("editor.general.tone_help")));
	};
	// a signaling tone record of the settings area (kv.js RECORD_KEYS, codeplug-settings.md 3.3): Not set, or Set with the
	// outputs and the ten steps. A value out of range is the Problems tab's to say
	const sigBlock = (row) => {
		const rec = g[row.name];
		const id = `g-${row.name}`;
		const put = (next) => change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [row.name]: next }));
		const title = h("h4", { class: "sig-title" }, t(`editor.sig.${row.name.slice(3).toLowerCase()}`));
		if (rec == null) {
			return h("section", { class: "sig-card sig-off" }, h("div", { class: "sig-head" }, title,
				h("span", { class: "small muted sig-state" }, t("editor.sig.unset")),
				button(t("editor.sig.customize"), () => put({ dmr: 0, fm: 0, hz: Array(SIG_STEPS).fill(0), ms: Array(SIG_STEPS).fill(0) }), { quiet: true })));
		}
		const outputs = (key, air) => {
			const o = h("select", { id: `${id}-${key}` },
				...[0, 1, 2, 3, 4].filter((v) => air || (v !== 3 && v !== 4)).map((v) => h("option", { value: String(v) }, t(`editor.sig.out.${v}`))));
			o.value = String(rec[key]);
			o.addEventListener("change", () => put({ ...rec, [key]: Number(o.value) }));
			return h("div", { class: "form-row" }, h("label", { for: o.id }, t(`editor.sig.${key}`)), o);
		};
		// a step's cell: a number that stays as typed until it is valid; an out of range one is marked, never clamped
		const cell = (key, i, max, step) => {
			const bad = rec[key][i] > max || rec[key][i] % step !== 0;
			const inp = h("input", { type: "number", min: "0", max: String(max), step: String(step), value: String(rec[key][i]), inputmode: "numeric",
				class: bad ? "sig-bad" : "", "aria-invalid": bad ? "true" : "false",
				"aria-label": `${t("editor.sig.step", { n: i + 1 })} ${t(`editor.sig.${key === "hz" ? "hz" : "ms"}`)}` });
			inp.addEventListener("change", () => {
				const n = Math.trunc(Number(inp.value));
				put({ ...rec, [key]: rec[key].map((x, j) => (j === i ? (Number.isFinite(n) && n >= 0 ? n : 0) : x)) });
			});
			return h("td", {}, inp);
		};
		// the chain ends at the first step of 0 ms (kv.js, sigtone.h), so the steps after it are shown dimmed
		let ended = false;
		const rows = Array.from({ length: SIG_STEPS }, (_, i) => {
			const dim = ended;
			if (rec.ms[i] === 0) ended = true;
			return h("tr", { class: dim ? "sig-dim" : "" }, h("th", { scope: "row" }, String(i + 1)),
				cell("hz", i, SIG_HZ_MAX, SIG_HZ_UNIT), cell("ms", i, SIG_MS_MAX, 10));
		});
		let total = 0;
		for (const m of rec.ms) {
			if (m === 0) break;
			total += m;
		}
		const sum = h("p", { class: "small sig-total" + (total > SIG_MS_MAX ? " ed-err" : " muted") },
			total === 0 ? t("editor.sig.empty") : t(total > SIG_MS_MAX ? "editor.sig.over" : "editor.sig.total", { ms: total, max: SIG_MS_MAX }));
		const roll = h("div", { class: "sig-roll", role: "img", "aria-label": t("editor.sig.roll", { ms: total }) });
		roll.innerHTML = sigRollSvg(rec);
		const play = button(t("editor.sig.play"), () => sigPlay(rec, play, t), { quiet: true });
		return h("section", { class: "sig-card" },
			h("div", { class: "sig-head" }, title, play, button(t("editor.sig.reset"), () => put(null), { quiet: true })),
			h("div", { class: "sig-body" },
				h("div", { class: "sig-side" }, h("div", { class: "sig-outs" }, outputs("dmr", row.air), outputs("fm", row.fmAir)), roll, sum),
				h("div", { class: "sig-tables" }, ...[rows.slice(0, SIG_STEPS / 2), rows.slice(SIG_STEPS / 2)].map((half) =>
					h("table", { class: "sig-steps" },
						h("thead", {}, h("tr", {}, h("th", {}, t("editor.sig.step_col")), h("th", {}, t("editor.sig.hz")), h("th", {}, t("editor.sig.ms")))),
						h("tbody", {}, ...half))))));
	};
	// W2WFP: the buttons (docs/spec/w2wfp.md 3). The key slots of the codeplug (records.js decodeKeys), one row per
	// assignable key with its press and its hold; then Up / Down on Home and the auto lock (settings area keys)
	const keysPart = () => {
		const names = KEY_ROLE_NAMES[S.conn?.radio?.id] || KEY_ROLE_NAMES.dm32;
		const roles = g.keys || decodeKeys(new Uint8Array(0x10000));
		const put = (k, which, v) => change(t("editor.undo.edit"), () => {
			const next = roles.map((r) => ({ ...r }));
			next[k][which] = v;
			S.model.general = { ...S.model.general, keys: next };
		});
		const fnSelect = (k, which, home) => {
			const sel = h("select", { "aria-label": `${names[k]} ${t("editor.w2.keys_" + which)}` });
			KEY_FNS.forEach((name, i) => {
				if (KEY_FN_RETIRED.includes(i)) return;
				if (which === "hold" && KEY_FN_PRESS_ONLY.includes(i)) return;
				if (which === "press" && KEY_FN_HOLD_ONLY.includes(i)) return;
				if (home && KEY_FN_PRESS_ONLY.includes(i)) return;
				sel.append(h("option", { value: String(i) }, t("editor.w2.fn." + name)));
			});
			sel.value = String(roles[k][which]);
			if (sel.value !== String(roles[k][which])) sel.value = "0";
			sel.addEventListener("change", () => put(k, which, Number(sel.value)));
			return sel;
		};
		const enumSel = (key, opts) => {
			const sel = h("select", { id: "g-" + key }, h("option", { value: "" }, t("editor.general.not_set")),
				...opts.map(([v, label]) => h("option", { value: String(v) }, label)));
			sel.value = g[key] == null ? "" : String(g[key]);
			if (key === "talkConfirm" && g[key] === 2)
				sel.value = "1";	// W2WFP (w2wfp.md 31): the retired "screen and tone" is on
			sel.addEventListener("change", () => change(t("editor.undo.edit"),
				() => (S.model.general = { ...S.model.general, [key]: sel.value === "" ? null : Number(sel.value) })));
			return sel;
		};
		// The PTT tones, the plain way: the start or end signaling tone (RECORD_KEYS) on the speaker in every mode, the
		// standard sound; Off silences it; Not set leaves the radio's own. Anything else set on the Signaling tones
		// cards (on air, a chain of steps) reads as Custom and is left as it is
		// W2WFP (w2wfp.md 40): PTT tone A and B, two other radios' talk permit sounds as tone chains on the speaker,
		// measured from recordings (2026-12-01): A four quick notes, B one 1 kHz beep
		const PTT_STYLES = {
			tone_a: [[1570, 40], [1050, 40], [1570, 40], [1310, 50]],
			tone_b: [[1000, 120]],
		};
		const chain = (steps) => ({ hz: [...steps.map((x) => x[0]), ...Array(SIG_STEPS - steps.length).fill(0)],
			ms: [...steps.map((x) => x[1]), ...Array(SIG_STEPS - steps.length).fill(0)] });
		const pttTone = (name, label, styles = false) => {
			const rec = g[name];
			const plain = (out) => rec && rec.dmr === out && rec.fm === out && rec.ms.every((x) => x === 0);
			const style = styles && rec && rec.dmr === 2 && rec.fm === 2 ? Object.keys(PTT_STYLES).find((k) => {
				const c = chain(PTT_STYLES[k]);
				return c.hz.every((x, i) => x === rec.hz[i]) && c.ms.every((x, i) => x === rec.ms[i]);
			}) : null;
			const now = rec == null ? "" : plain(2) ? "beep" : plain(1) ? "off" : style ?? "custom";
			const sel = h("select", { id: "g-" + name + "Ptt" },
				h("option", { value: "" }, t("editor.general.not_set")),
				h("option", { value: "beep" }, t("editor.w2.ptt_beep")),
				styles ? h("option", { value: "tone_a" }, t("editor.w2.ptt_tone_a")) : null,
				styles ? h("option", { value: "tone_b" }, t("editor.w2.ptt_tone_b")) : null,
				h("option", { value: "off" }, t("editor.general.off")),
				now === "custom" ? h("option", { value: "custom" }, t("editor.w2.ptt_custom")) : null);
			sel.value = now;
			sel.addEventListener("change", () => {
				if (sel.value === "custom") return;
				const out = sel.value === "off" ? 1 : 2;
				const next = sel.value === "" ? null : PTT_STYLES[sel.value] ? { dmr: 2, fm: 2, ...chain(PTT_STYLES[sel.value]) }
					: { dmr: out, fm: out, hz: Array(SIG_STEPS).fill(0), ms: Array(SIG_STEPS).fill(0) };
				change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [name]: next }));
			});
			return h("div", { class: "form-row" }, h("label", { for: "g-" + name + "Ptt" }, label), sel,
				h("span", { class: "small muted" }, t("editor.w2.ptt_tone_help")));
		};
		const homeFirst = names.homeFirst ?? names.length;
		return [
			h("h3", {}, t("editor.w2.keys_title")),
			h("p", { class: "small muted" }, t("editor.w2.keys_help")),
			h("table", { class: "w2-keys" },
				h("thead", {}, h("tr", {}, h("th", {}, t("editor.w2.keys_key")), h("th", {}, t("editor.w2.keys_press")), h("th", {}, t("editor.w2.keys_hold")))),
				h("tbody", {}, ...names.map((name, k) => h("tr", {}, h("th", { scope: "row" }, name),
					h("td", {}, fnSelect(k, "press", k >= homeFirst)), h("td", {}, fnSelect(k, "hold", k >= homeFirst)))))),
			h("div", { class: "form-grid ed-radio-form" },
				h("div", { class: "form-row" }, h("label", { for: "g-updownHome" }, t("editor.w2.updown")),
					enumSel("updownHome", [[0, t("editor.w2.updown0")], [1, t("editor.w2.updown1")], [2, t("editor.w2.updown2")]]),
					h("span", { class: "small muted" }, t("editor.w2.updown_help"))),
				h("div", { class: "form-row" }, h("label", { for: "g-homeLayout" }, t("editor.w2.home")),
					enumSel("homeLayout", [[0, t("editor.w2.home0")], [1, t("editor.w2.home1")]]),
					h("span", { class: "small muted" }, t("editor.w2.home_help"))),
				h("div", { class: "form-row" }, h("label", { for: "g-tgShow" }, t("editor.w2.tg")),
					enumSel("tgShow", [[0, t("editor.w2.tg0")], [1, t("editor.w2.tg1")], [2, t("editor.w2.tg2")]]),
					h("span", { class: "small muted" }, t("editor.w2.tg_help"))),
				pttTone("sigBegin", t("editor.w2.ptt_press"), true),
				pttTone("sigEnd", t("editor.w2.ptt_release")),
				h("div", { class: "form-row" }, h("label", { for: "g-splash" }, t("editor.w2.splash")),
					enumSel("splash", [[0, t("editor.w2.splash0")], [1, t("editor.w2.splash1")], [2, t("editor.w2.splash2")]]),
					h("span", { class: "small muted" }, t("editor.w2.splash_help"))),
				h("div", { class: "form-row" }, h("label", { for: "g-autoLock" }, t("editor.w2.autolock")),
					enumSel("autoLock", [[0, t("editor.w2.autolock0")], [30, "30 s"], [60, "1 min"], [300, "5 min"]]),
					h("span", { class: "small muted" }, t("editor.w2.autolock_help"))),
				h("div", { class: "form-row" }, h("label", { for: "g-pttLocked" }, t("editor.w2.ptt_locked")),
					enumSel("pttLocked", [[1, t("editor.general.on")], [0, t("editor.general.off")]]),
					h("span", { class: "small muted" }, t("editor.w2.ptt_locked_help"))),
				// W2WFP night mode (w2wfp.md 15): picking a hue puts Night mode on SK2's hold when that is free
				(() => {
					const sel = h("select", { id: "g-nightColor" }, h("option", { value: "" }, t("editor.general.not_set")),
						h("option", { value: "0" }, t("editor.w2.night_red")), h("option", { value: "1" }, t("editor.w2.night_green")));
					sel.value = g.nightColor == null ? "" : String(g.nightColor);
					sel.addEventListener("change", () => change(t("editor.undo.edit"), () => {
						const next = { ...S.model.general, nightColor: sel.value === "" ? null : Number(sel.value) };
						const night = KEY_FNS.indexOf("nightMode");
						if (sel.value !== "" && !roles.some((r) => r.press === night || r.hold === night) && roles[1] && roles[1].hold <= 1) {
							next.keys = roles.map((r, i) => (i === 1 ? { ...r, hold: night } : { ...r }));
						}
						S.model.general = next;
					}));
					return h("div", { class: "form-row" }, h("label", { for: "g-nightColor" }, t("editor.w2.night")), sel,
						h("span", { class: "small muted" }, t("editor.w2.night_help")));
				})(),
				// W2WFP display styles (w2wfp.md 29): picking a style or a mode puts Bright / Dark mode on SK2's press
				// when that is free (Default or Nothing) and no key has it yet
				...(() => {
					const bd = KEY_FNS.indexOf("brightDark");
					const pick = (key, opts) => {
						const sel = h("select", { id: "g-" + key }, h("option", { value: "" }, t("editor.general.not_set")),
							...opts.map(([v, label]) => h("option", { value: String(v) }, label)));
						sel.value = g[key] == null ? "" : String(g[key]);
						sel.addEventListener("change", () => change(t("editor.undo.edit"), () => {
							const next = { ...S.model.general, [key]: sel.value === "" ? null : Number(sel.value) };
							if (sel.value !== "" && !roles.some((r) => r.press === bd || r.hold === bd) && roles[1] && roles[1].press <= 1) {
								next.keys = roles.map((r, i) => (i === 1 ? { ...r, press: bd } : { ...r }));
							}
							S.model.general = next;
						}));
						return sel;
					};
					return [
						h("div", { class: "form-row" }, h("label", { for: "g-displayStyle" }, t("editor.w2.style")),
							pick("displayStyle", [[1, t("editor.w2.style1")], [2, t("editor.w2.style2")]]),	// W2WFP: Tactical and Modern only; Standard (0) reads as Not set, Modern on the radio (w2wfp.md 55)
							h("span", { class: "small muted" }, t("editor.w2.style_help"))),
						h("div", { class: "form-row" }, h("label", { for: "g-displayMode" }, t("editor.w2.mode")),
							pick("displayMode", [[0, t("editor.w2.mode0")], [1, t("editor.w2.mode1")]]),
							h("span", { class: "small muted" }, t("editor.w2.mode_help"))),
						h("div", { class: "form-row" }, h("label", { for: "g-utcOffset" }, t("editor.w2.utc")),
							enumSel("utcOffset", Array.from({ length: 27 }, (_, i) => [i - 12, "UTC" + (i - 12 >= 0 ? "+" : "") + (i - 12)])),
							// W2WFP (w2wfp.md 42): the hours from UTC and the daylight saving rule from this computer's zone
							button(t("editor.w2.utc_computer"), () => change(t("editor.undo.edit"), () => {
								const z = computerZone();
								const x = ((g.styleExtras ?? 0) & ~DST_MASK) | z.dst;
								S.model.general = { ...S.model.general, utcOffset: z.offset, styleExtras: x === 0 && g.styleExtras == null ? null : x };
							})),
							h("span", { class: "small muted" }, t("editor.w2.utc_help"))),
						// W2WFP (w2wfp.md 38): the clock in local time or UTC (Zulu), bit 3 of the extras key; the extras below
						// are its bits 0-2, each select keeping the other's
						...(() => {
							// each select owns its bits (mask) and keeps the others
							const bits = (mask, v) => {
								const next = ((g.styleExtras ?? 0) & ~mask) | v;
								return next === 0 && g.styleExtras == null ? null : next;
							};
							const sel = (id, opts, val, onSet) => {
								const el = h("select", { id }, ...opts.map(([v, label]) => h("option", { value: String(v) }, label)));
								el.value = String(val);
								el.addEventListener("change", () => change(t("editor.undo.edit"),
									() => (S.model.general = { ...S.model.general, styleExtras: onSet(Number(el.value)) })));
								return el;
							};
							return [
								h("div", { class: "form-row" }, h("label", { for: "g-clock" }, t("editor.w2.clock")),
									sel("g-clock", [[0, t("editor.w2.clock_local")], [8, t("editor.w2.clock_zulu")]], (g.styleExtras ?? 0) & 8, (v) => bits(8, v)),
									h("span", { class: "small muted" }, t("editor.w2.clock_help"))),
								h("div", { class: "form-row" }, h("label", { for: "g-dst" }, t("editor.w2.dst")),
									sel("g-dst", [[0, t("editor.w2.dst_off")], [DST_US, t("editor.w2.dst_us")], [DST_EU, t("editor.w2.dst_eu")]],
										(g.styleExtras ?? 0) & DST_MASK, (v) => bits(DST_MASK, v)),
									h("span", { class: "small muted" }, t("editor.w2.dst_help"))),
								h("div", { class: "form-row" }, h("label", { for: "g-styleExtras" }, t("editor.w2.extras")),
									sel("g-styleExtras", [[0, t("editor.w2.extras0")], [1, t("editor.w2.extras1")], [2, t("editor.w2.extras2")],
										[3, t("editor.w2.extras3")], [4, t("editor.w2.extras4")], [7, t("editor.w2.extras7")]], (g.styleExtras ?? 0) & 7, (v) => bits(7, v)),
									h("span", { class: "small muted" }, t("editor.w2.extras_help"))),
							];
						})(),
					];
				})(),
				h("div", { class: "form-row" }, h("label", { for: "g-nightLevel" }, t("editor.w2.night_level")),
					enumSel("nightLevel", [[5, "5%"], [10, "10%"], [20, "20%"], [30, "30%"], [50, "50%"]]),
					h("span", { class: "small muted" }, t("editor.w2.night_level_help"))),
				// W2WFP NXDN (w2wfp.md 24): the repeater's talk confirmation (the alias is in the identity sub-tabs)
				h("div", { class: "form-row" }, h("label", { for: "g-talkConfirm" }, t("editor.w2.talk_confirm")),
					// (2, once "screen and tone", is on: the radio plays no tone; w2wfp.md 31)
					enumSel("talkConfirm", [[1, t("editor.general.on")], [0, t("editor.general.off")]]),
					h("span", { class: "small muted" }, t("editor.w2.talk_confirm_help")))),
			// W2WFP audio (w2wfp.md 36): the radio's Settings > Audio. Each is taken by the radio when it changes from
			// what the codeplug said before; Not set leaves the radio's own
			h("h3", {}, t("editor.w2.audio_title")),
			h("p", { class: "small muted" }, t("editor.w2.audio_help")),
			h("div", { class: "form-grid ed-radio-form" },
				h("div", { class: "form-row" }, h("label", { for: "g-micSens" }, t("editor.w2.mic_sens")),
					enumSel("micSens", [[1, t("editor.w2.low")], [0, t("editor.w2.medium")], [2, t("editor.w2.high")]]),
					h("span", { class: "small muted" }, t("editor.w2.mic_sens_help"))),
				h("div", { class: "form-row" }, h("label", { for: "g-micGain" }, t("editor.w2.mic_gain")),
					enumSel("micGain", Array.from({ length: 11 }, (_, i) => [i, i === 5 ? "5 (" + t("editor.w2.mic_gain_unity") + ")" : String(i)])),
					h("span", { class: "small muted" }, t("editor.w2.mic_gain_help"))),
				// W2WFP (w2wfp.md 36.4): the microphone gain a mode of its own, for a system that hears one mode too quietly
				// (a P25 system, say). Not set: the mode sends the Mic gain above
				...["Fm", "Dmr", "Nxdn", "P25"].map((m) => h("div", { class: "form-row" },
					h("label", { for: "g-micGain" + m }, t("editor.w2.mic_gain_" + m.toLowerCase())),
					enumSel("micGain" + m, Array.from({ length: 11 }, (_, i) => [i, String(i)])),
					h("span", { class: "small muted" }, t("editor.w2.mic_gain_mode_help")))),
				h("div", { class: "form-row" }, h("label", { for: "g-eqTx" }, t("editor.w2.eq_tx")),
					enumSel("eqTx", EQ_STYLES.map((k, i) => [i, t("editor.w2.eq_" + k)])),
					h("span", { class: "small muted" }, t("editor.w2.eq_tx_help"))),
				h("div", { class: "form-row" }, h("label", { for: "g-eqRx" }, t("editor.w2.eq_rx")),
					enumSel("eqRx", EQ_STYLES.map((k, i) => [i, t("editor.w2.eq_" + k)])),
					h("span", { class: "small muted" }, t("editor.w2.eq_rx_help"))),
				h("div", { class: "form-row" }, h("label", { for: "g-rxSens" }, t("editor.w2.rx_sens")),
					enumSel("rxSens", [[0, t("editor.w2.normal")], [1, t("editor.w2.medium")], [2, t("editor.w2.low")], [3, t("editor.w2.local")]]),
					h("span", { class: "small muted" }, t("editor.w2.rx_sens_help")))),
		];
	};
	const parts = [
		...identityPart(),
		h("h3", {}, t("editor.ident.general_title")),
		h("div", { class: "form-grid ed-radio-form" },
			field("radioName", t("editor.general.radio_name"), LIMITS.radioName, t("editor.general.radio_name_help"), text(LIMITS.radioName)),
			field("bootLine1", t("editor.general.boot1"), LIMITS.bootText, null, text(LIMITS.bootText)),
			field("bootLine2", t("editor.general.boot2"), LIMITS.bootText, null, text(LIMITS.bootText)),
			field("groupHang", t("editor.general.group_hang"), 3, t("editor.general.hang_help"), num(0, 255)),
			field("privateHang", t("editor.general.private_hang"), 3, t("editor.general.hang_help"), num(0, 255)),
			field("arsServer", t("editor.general.ars_server"), 8, t("editor.general.ars_server_help"), areaKey("arsServer")),
			field("ipGateway", t("editor.general.ip_gateway"), 8, t("editor.general.ip_gateway_help"), areaKey("ipGateway")),
			onOff("callEndTone", t("editor.general.call_end_tone")),
			onOff("totWarnTone", t("editor.general.tot_warn_tone")),
			onOff("batteryTone", t("editor.general.battery_tone")),
			onOff("txDenyTone", t("editor.general.tx_deny_tone")),
			field("pttDelay", t("editor.w2.ptt_delay"), 4, t("editor.w2.ptt_delay_help"), areaKey("pttDelay")),
			// (the DMR ID, the MDC ID and the NXDN and P25 unit IDs are in the identity sub-tabs above, w2wfp.md 50)
			...modeSettingsPart(api(), features(), { skip: ["unitId"] })),
		h("h3", {}, t("editor.sig.title")),
		h("p", { class: "small muted" }, t("editor.sig.help")),
		h("div", { class: "sig-grid" }, ...RECORD_KEYS.map(sigBlock)),
		...keysPart(),
	];
	if (S.conn) {
		const p = S.conn.probe;
		parts.push(h("h3", {}, t("editor.connected_radio")), h("dl", { class: "specs" },
			h("dt", {}, t("editor.radio_model")), h("dd", {}, S.conn.radio.name),
			h("dt", {}, t("editor.firmware")), h("dd", {}, p?.git || "?")));
	}
	return h("div", {}, ...radioSections(parts));
}

// The Radio tab's sections, each heading a panel that opens and closes, so the page lists its sections and shows only
// the ones being worked on. Which are open is kept while the editor runs; Identity is open at first
const radioOpen = new Set(["0"]);
function radioSections(parts) {
	const out = [];
	let body = null, n = 0;
	for (const el of parts) {
		if (el && el.tagName === "H3") {
			const key = String(n++);
			const d = h("details", { class: "ed-section" }, h("summary", {}, el.textContent));
			if (radioOpen.has(key)) d.open = true;
			d.addEventListener("toggle", () => (d.open ? radioOpen.add(key) : radioOpen.delete(key)));
			out.push(d);
			body = d;
		} else if (body) body.append(el);
		else out.push(el);
	}
	return out;
}

// --- Identity (W2WFP, docs/spec/w2wfp.md 50) ---

// The sub-tab shown, and how each P25 and MDC ID is typed (the other form is shown beside it)
const identView = { mode: "dmr", fmt: { p25: "dec", mdc: "hex" } };
const IDENT_MODES = [
	{ mode: "dmr", label: "DMR", alias: DMR_ALIAS_MAX, hex: false },
	{ mode: "nxdn", label: "NXDN", alias: NXDN_ALIAS_MAX, hex: false },
	{ mode: "p25", label: "P25", alias: 0, hex: true, digits: 6 },
	{ mode: "mdc", label: "MDC-1200", alias: 0, hex: true, digits: 4 },
];

function identityPart() {
	const m = S.model, g = m.general;
	const scope = g.identZone || {};
	const cur = IDENT_MODES.find((x) => x.mode === identView.mode) || IDENT_MODES[0];
	const range = IDENT_IDS.find((d) => d.mode === cur.mode);
	const fmt = cur.hex ? identView.fmt[cur.mode] : "dec";
	const KIND = { nxdn: 4, p25: 2 };
	// the global ID where each mode keeps it
	const globalId = () => (cur.mode === "dmr" ? g.dmrId || 0 : cur.mode === "mdc" ? g.mdcId || 0 : m.modeSettings?.[KIND[cur.mode]]?.unitId || 0);
	const setGlobalId = (n) => change(t("editor.undo.edit"), () => {
		if (cur.mode === "dmr") S.model.general = { ...S.model.general, dmrId: n };
		else if (cur.mode === "mdc") S.model.general = { ...S.model.general, mdcId: n || null };
		else S.model.modeSettings = { ...S.model.modeSettings, [KIND[cur.mode]]: { ...(S.model.modeSettings?.[KIND[cur.mode]] ?? {}), unitId: n } };
	});
	const aliasKey = cur.mode + "Alias";
	const errText = (r) => t("editor.ident.id_range", { min: showIdentId(r.min, fmt, cur.digits), max: showIdentId(r.max, fmt, cur.digits) });
	// an ID input, with the other form shown beside it for P25 and MDC
	const idInput = (value, label, put) => {
		const inp = h("input", { type: "text", value: showIdentId(value, fmt, cur.digits), spellcheck: "false", "aria-label": label,
			inputmode: fmt === "hex" ? "text" : "numeric", maxlength: 10 });
		const other = h("span", { class: "small muted ident-other" });
		const err = h("span", { class: "small ed-err" });
		const show = (n) => {
			other.textContent = cur.hex && n ? (fmt === "hex" ? t("editor.ident.as_dec", { v: String(n) }) : t("editor.ident.as_hex", { v: showIdentId(n, "hex", cur.digits) })) : "";
		};
		show(value);
		inp.addEventListener("input", () => {
			const r = parseIdentId(inp.value, fmt, range.min, range.max);
			show(r.value);
		});
		inp.addEventListener("change", () => {
			const r = parseIdentId(inp.value, fmt, range.min, range.max);
			err.textContent = "value" in r ? "" : errText(r);
			if ("value" in r) put(r.value);
		});
		return [inp, other, err];
	};
	const scopeSel = (key, id) => {
		const sel = h("select", { id }, h("option", { value: "0" }, t("editor.ident.global")), h("option", { value: "1" }, t("editor.ident.per_zone")));
		sel.value = scope[key] ? "1" : "0";
		sel.addEventListener("change", () => change(t("editor.undo.edit"),
			() => (S.model.general = { ...S.model.general, identZone: { ...(S.model.general.identZone || {}), [key]: sel.value === "1" } })));
		return sel;
	};
	const tabs = h("div", { class: "ident-tabs", role: "tablist", "aria-label": t("editor.ident.title") },
		...IDENT_MODES.map((x) => {
			const b = h("button", { type: "button", role: "tab", class: "ident-tab" + (x.mode === cur.mode ? " on" : ""),
				"aria-selected": x.mode === cur.mode ? "true" : "false" }, x.label);
			b.addEventListener("click", () => { identView.mode = x.mode; refresh(); });
			return b;
		}));
	const rows = [];
	const idLabel = t("editor.ident.id_" + cur.mode);
	rows.push(h("div", { class: "form-row" }, h("label", { for: "ident-scope-id" }, t("editor.ident.id_scope")), scopeSel(cur.mode + "Id", "ident-scope-id"),
		h("span", { class: "small muted" }, t("editor.ident.id_scope_help"))));
	if (cur.hex) {
		const f = h("select", { id: "ident-fmt" }, h("option", { value: "dec" }, t("editor.ident.fmt_dec")), h("option", { value: "hex" }, t("editor.ident.fmt_hex")));
		f.value = fmt;
		f.addEventListener("change", () => { identView.fmt[cur.mode] = f.value; refresh(); });
		rows.push(h("div", { class: "form-row" }, h("label", { for: "ident-fmt" }, t("editor.ident.fmt")), f,
			h("span", { class: "small muted" }, t("editor.ident.fmt_help"))));
	}
	rows.push(h("div", { class: "form-row" }, h("label", {}, scope[cur.mode + "Id"] ? t("editor.ident.global_id_fallback", { id: idLabel }) : idLabel),
		...idInput(globalId(), idLabel, setGlobalId), h("span", { class: "small muted" }, t("editor.ident.help_" + cur.mode))));
	if (cur.alias) {
		rows.push(h("div", { class: "form-row" }, h("label", { for: "ident-scope-alias" }, t("editor.ident.alias_scope")), scopeSel(aliasKey, "ident-scope-alias")));
		const a = h("input", { type: "text", value: g[aliasKey] ?? "", maxlength: cur.alias, spellcheck: "false", "aria-label": t("editor.ident.alias") });
		const aerr = h("span", { class: "small ed-err" });
		a.addEventListener("change", () => {
			if (!identAliasOk(a.value, cur.alias)) {
				aerr.textContent = t("editor.ident.alias_err", { max: cur.alias });
				return;
			}
			aerr.textContent = "";
			change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [aliasKey]: a.value === "" ? null : a.value }));
		});
		rows.push(h("div", { class: "form-row" }, h("label", {}, scope[aliasKey] ? t("editor.ident.global_alias_fallback") : t("editor.ident.alias")), a,
			h("span", { class: "small muted" }, t("editor.ident.alias_help_" + cur.mode, { max: cur.alias })), aerr));
	} else {
		rows.push(h("p", { class: "small muted" }, t("editor.ident.no_alias_" + cur.mode)));
	}
	// the callsign the radio sends: the CW ID and APRS (never the radio name, w2wfp.md 50)
	const cs = h("input", { type: "text", id: "ident-callsign", value: g.callsign ?? "", maxlength: CALLSIGN_MAX, spellcheck: "false",
		autocapitalize: "characters" });
	const cserr = h("span", { class: "small ed-err" });
	cs.addEventListener("change", () => {
		const v = cs.value.trim().toUpperCase();
		if (!callsignOk(v)) return void (cserr.textContent = t("editor.ident.callsign_err", { max: CALLSIGN_MAX }));
		cserr.textContent = "";
		cs.value = v;
		change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, callsign: v }));
	});
	const csRow = h("div", { class: "form-grid ed-radio-form" }, h("div", { class: "form-row" }, h("label", { for: "ident-callsign" }, t("editor.ident.callsign")), cs,
		h("span", { class: "small muted" }, t("editor.ident.callsign_help")), cserr));
	const out = [h("h3", {}, t("editor.ident.title")), h("p", { class: "small muted" }, t("editor.ident.help")), csRow, tabs,
		h("div", { class: "form-grid ed-radio-form ident-panel", role: "tabpanel" }, ...rows)];
	// the zones' own values, when this mode's ID or alias is per zone
	const zId = !!scope[cur.mode + "Id"], zAlias = !!(cur.alias && scope[aliasKey]);
	if (zId || zAlias) {
		const put = (z, key, v) => change(t("editor.undo.edit"), () => { z.ident = { ...(z.ident || emptyIdent()), [key]: v }; });
		const head = h("tr", {}, h("th", {}, t("editor.ident.zone")), zId ? h("th", {}, idLabel) : null, zId && cur.hex ? h("th", {}) : null,
			zAlias ? h("th", {}, t("editor.ident.alias")) : null);
		const body = m.zones.map((z) => {
			const zi = z.ident || emptyIdent();
			const cells = [h("td", {}, z.name)];
			if (zId) {
				const [inp, other, err] = idInput(zi[cur.mode + "Id"] || 0, `${z.name} ${idLabel}`, (n) => put(z, cur.mode + "Id", n));
				inp.placeholder = t("editor.ident.uses_global");
				cells.push(h("td", {}, inp, err), cur.hex ? h("td", {}, other) : null);
			}
			if (zAlias) {
				const a = h("input", { type: "text", value: zi[aliasKey] || "", maxlength: cur.alias, spellcheck: "false",
					"aria-label": `${z.name} ${t("editor.ident.alias")}`, placeholder: t("editor.ident.uses_global") });
				const aerr = h("span", { class: "small ed-err" });
				a.addEventListener("change", () => {
					if (!identAliasOk(a.value, cur.alias)) return void (aerr.textContent = t("editor.ident.alias_err", { max: cur.alias }));
					aerr.textContent = "";
					put(z, aliasKey, a.value);
				});
				cells.push(h("td", {}, a, aerr));
			}
			return h("tr", {}, ...cells);
		});
		out.push(h("h4", {}, t("editor.ident.zones_title", { mode: cur.label })),
			m.zones.length ? h("table", { class: "ident-zones" }, h("thead", {}, head), h("tbody", {}, ...body))
				: h("p", { class: "small muted" }, t("editor.ident.no_zones")));
	}
	return out;
}

// --- Signaling tone roll and preview ---

// The chain as a pitch against time: a bar a step, as wide as it lasts on a fixed axis of SIG_MS_MAX and as high as its
// frequency (0 to SIG_HZ_MAX). A pause is a tick on the baseline. Steps after the first of 0 ms are not drawn; what is
// past the limit is marked. Numbers only, so it is safe to set as markup
function sigRollSvg(rec) {
	const W = 900, H = 72, pad = 2;
	let x = 0, out = "";
	for (let i = 0; i < SIG_STEPS && rec.ms[i] > 0; i++) {
		const w = rec.ms[i], hz = Math.min(rec.hz[i], SIG_HZ_MAX);
		const over = x + w > SIG_MS_MAX;
		const cls = over ? "sig-r-over" : "sig-r-bar";
		if (hz === 0) out += `<rect class="sig-r-pause" x="${x}" y="${H - 3}" width="${Math.max(w - 2, 1)}" height="3"/>`;
		else {
			const bh = Math.max(4, Math.round((hz / SIG_HZ_MAX) * (H - pad * 2)));
			out += `<rect class="${cls}" x="${x}" y="${H - bh}" width="${Math.max(w - 2, 1)}" height="${bh}" rx="2"/>`;
		}
		x += w;
	}
	const grid = [300, 600].map((g) => `<line class="sig-r-grid" x1="${g}" x2="${g}" y1="0" y2="${H}"/>`).join("");
	return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" focusable="false"><rect class="sig-r-bg" width="${W}" height="${H}" rx="4"/>${grid}${out}</svg>`;
}

let sigAudio = null;
// Plays the chain on the browser's speaker: a sine a step with 2 ms fades, as the radio makes it (sigtone.c)
function sigPlay(rec, btn, t) {
	try {
		sigAudio = sigAudio || new (window.AudioContext || window.webkitAudioContext)();
		const ctx = sigAudio;
		const now = ctx.currentTime + 0.05;
		let at = now;
		for (let i = 0; i < SIG_STEPS && rec.ms[i] > 0; i++) {
			const d = Math.min(rec.ms[i], SIG_MS_MAX) / 1000;
			if (rec.hz[i] > 0) {
				const o = ctx.createOscillator(), g = ctx.createGain();
				o.frequency.value = Math.min(rec.hz[i], SIG_HZ_MAX);
				g.gain.setValueAtTime(0, at);
				g.gain.linearRampToValueAtTime(0.25, at + 0.002);
				g.gain.setValueAtTime(0.25, Math.max(at + 0.002, at + d - 0.002));
				g.gain.linearRampToValueAtTime(0, at + d);
				o.connect(g).connect(ctx.destination);
				o.start(at);
				o.stop(at + d + 0.01);
			}
			at += d;
		}
		btn.disabled = true;
		setTimeout(() => { btn.disabled = false; }, Math.max(100, (at - now) * 1000 + 100));
	} catch {
		btn.textContent = t("editor.sig.no_audio");
	}
}

// --- Problems tab ---

// The tabs a problem's table is shown on, where the table's name isn't its tab's key (W2WFP: the radio's own settings
// are the Radio tab, and a scan list's problems belong on the Scan tab, whose key is w2scan)
const TABLE_TABS = { general: "radio", scanLists: "w2scan" };

function problemsTab(p) {
	const tabOf = (table) => TABLE_TABS[table] ?? table;
	// W2WFP (w2wfp.md 45): truly duplicate channels, gone in one press. On a codeplug with dozens of them the list below
	// is unreadable until they are: the copies carry the same warnings as the original, one line each
	const dups = duplicateChannels(S.model);
	const tool = dups.length ? [h("div", { class: "ed-actions" },
		button(t("editor.dedup.remove", { n: dups.length }), () => dedupChannels(dups), { danger: true }))] : [];
	if (!p.length) return h("div", {}, ...tool, notice(t("editor.problems.none"), "ok"));
	const rows = p.map((x) => {
		const what = x.item ? (x.item.number ? `${t(`editor.tab.${tabOf(x.table)}`)} ${x.item.number} · ${x.item.name}` : `${t(`editor.tab.${tabOf(x.table)}`)} · ${x.item.name}`) : t(`editor.tab.${tabOf(x.table)}`);
		const go = x.item ? button(t("editor.problems.show"), () => {
			if (x.table === "channels") return openRecord("channels", x.item);	// W2WFP: no Channels tab
			show(tabOf(x.table));
			S.grid?.g.focusRow(x.item);
		}, { quiet: true }) : button(t("editor.problems.show"), () => show(tabOf(x.table)), { quiet: true });
		// W2WFP: a channel this table names as another's duplicate can be deleted from here, its name freed again
		const dupDel = x.table === "channels" && x.code === "duplicate" && S.model.channels.includes(x.item)
			? button(t("editor.problems.remove"), () => dropDuplicate(x.item), { quiet: true, danger: true }) : null;
		return h("tr", {}, h("td", {}, h("span", { class: `badge ${x.level === "error" ? "badge-bad" : "badge-testing"}` }, t(`editor.level.${x.level}`))),
			h("td", {}, what), h("td", {}, t(`editor.problem.${x.code}`, { ...x.params, field: x.field ? t(`editor.field.${x.field}`) : "" })), h("td", {}, go, dupDel));
	});
	return h("div", {}, ...tool, h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("tbody", {}, ...rows))));
}

// W2WFP: one channel the Problems tab names as another's duplicate (the two share a name), deleted from there: what
// held it loses it (model.js remove) and its name is free again
function dropDuplicate(c) {
	confirmDialog(t("editor.problems.remove_confirm", { name: c.name }), t("editor.problems.remove"), () => {
		change(t("editor.undo.delete"), () => remove(S.model, "channels", [c]));
		say(t("editor.problems.removed", { name: c.name }), "ok");
	});
}

// The copies duplicateChannels found, removed after a word about what goes: a zone or scan list that held both keeps
// the one that stays (model.js remove), and the channels are renumbered from 1 over the gaps
function dedupChannels(dups) {
	if (!dups.length) return;
	confirmDialog(t("editor.dedup.confirm", { n: dups.length }), t("editor.dedup.remove", { n: dups.length }), () => {
		change(t("editor.undo.dedup"), () => {
			remove(S.model, "channels", dups);
			assignNumbers(S.model.channels, LIMITS.channels);
		});
		say(t("editor.dedup.done", { n: dups.length }), "ok");
	});
}

// --- Files ---

async function openPicked(name, bytes) {
	try {
		const f = await openFile(name, bytes);
		if (f.kind === "image") {
			load(decode(f.image), name.replace(/\.[^.]+$/, ""));
			say(t("editor.opened", { name }), "ok");
		} else if (f.kind === "converted") {
			// another firmware's codeplug (a stock radio's backup, say): converted, never shown as raw bytes
			load(decode(f.image), name.replace(/\.[^.]+$/, ""));
			const c = f.counts;
			diag.note("codeplug converted", { from: f.from, ...c, notes: f.notes });
			say(t("editor.converted", { name, format: t(`editor.format.${f.from}`), channels: c.channels, zones: c.zones, contacts: c.contacts, rxLists: c.rxLists }),
				f.notes.length ? "warn" : "ok");
			if (f.notes.length) {
				dialog(t("editor.converted_left_out"), [h("ul", {}, ...f.notes.map((x) => h("li", {}, t(`editor.qdmr.note.${x.code}`, { n: x.n }))))],
					null, null, () => {}, { cancel: t("editor.close") });
			}
		} else if (f.kind === "foreign") {
			diag.note("codeplug not readable", { format: f.format, size: bytes.length });
			say(f.format === "tyt-uv380-rdt" ? t("editor.err.foreign_rdt") : t("editor.err.foreign", { format: t(`editor.format.${f.format}`) }), "bad");
		} else {
			const handled = await extensions.openText(f, name, api());
			if (!handled) say(t("editor.err.unknown_file", { name }), "bad");
		}
	} catch (e) {
		const rec = diag.error("open file", e, { name, size: bytes?.length });
		say(e instanceof FileError ? t(`editor.err.${e.code}`, { name }) : t("editor.err.open_failed", { error: e.message }), "bad", { report: rec });
	}
}

function saveFile(kind) {
	const errors = problems().filter((p) => p.level === "error");
	if (errors.length) return say(t("editor.err.fix_first", { n: errors.length }), "bad");
	const img = encode(S.model);
	// keys (channel-modes.md 8) go into a file only when the user turns them on for this export
	const n = countSecrets(img.bytes);
	if (!n) return saveImage(kind, img);
	const box = h("input", { type: "checkbox", id: "keep-secrets" });
	dialog(t("editor.secrets.title"), [h("p", {}, t("editor.secrets.text", { n })),
		h("div", { class: "form-row form-check" }, h("label", { for: "keep-secrets" }, t("editor.secrets.include")), box)],
	t("editor.save"), (close) => {
		close();
		if (!box.checked) withoutSecrets(img.bytes);
		saveImage(kind, img);
	});
}

function saveImage(kind, img) {
	if (kind === "tftp") {
		download("codeplug.bin", tftpBytes(img, iddbEnd(S.conn?.radio)));
		say(t("editor.saved_tftp"), "info");
		return;
	}
	download(`${datedName(S.fileName)}.bin`, saveBytes(img));
	S.dirty = false;
	refresh();
	draftSoon();
}

function newCodeplug() {
	const go = () => {
		load(empty(), "codeplug");
		clearDraft();
	};
	if (S.dirty) confirmDialog(t("editor.new_confirm"), t("editor.new"), go);
	else go();
}

// --- Radio ---

async function connect({ pick = false } = {}) {
	// a connection whose port went away (a radio unplugged, or restarted after a write) is made again: kept, every
	// later read or write went to nothing and failed with no answer
	if (S.conn?.transport.lost) {
		diag.note("radio connection lost: connecting again");
		await dropConnection();
	}
	if (S.conn) return S.conn;
	let stream, cable = false;
	if (S.sim) {
		// #sim-compact: firmware that reads a format C ID database; &release=vYY.M: a radio that runs that release;
		// &git_time=N: a build of a commit from that time (Unix seconds)
		const hash = location.hash;
		S.fake = S.fake || new FakeCpsRadio({ board: "DM-1701", image: CodeplugImage.blank().bytes, foreign: hash === "#sim-foreign",
			// #sim-modes: firmware that runs every channel mode the editor knows (modes.js)
			features: hash.startsWith("#sim-compact") ? "FM,DMR,IDDB_COMPACT" : hash.startsWith("#sim-modes") ? "FM,DMR,DMR_TRUNK,P25,P25_TRUNK,NXDN" : "FM,DMR", release: hash.match(/[#&]release=([\w.]+)/)?.[1],
			gitTime: Number(hash.match(/[#&]git_time=(\d+)/)?.[1]) || 0 });
		stream = S.fake.stream();
	} else {
		if (!serialSupported()) throw new TransportError("no_serial");
		// one chooser for both links: the radio's own USB port, or a programming cable, told apart by the port's USB ID.
		// A port granted before where RadioFoundry answers needs no chooser. A radio in USB network mode is asked for
		// its serial port first, where WebUSB reaches it (netmode.js); it goes back when it restarts. The wait is short:
		// the chooser below must still open in this click
		await toSerial({ http: false, ms: CLICK_WAIT_MS });
		// pick: always show the chooser, so a transfer can select a target on another port
		const known = pick ? null : await knownRadioPort([RFOUNDRY_USB, ...CABLES]);
		let port = known?.port;
		if (!port) {
			try {
				port = await serialApi().requestPort({ filters: [RFOUNDRY_USB, ...CABLES] });
			} catch (e) {
				if (e?.name !== "NotFoundError") throw e;
				say(t("editor.connect.none"), "warn");
				// the message says a radio in network mode isn't listed: the radio's own page switches it where
				// WebUSB couldn't (netmode.js). A tab, so from a click
				const go = button(t("flash.net.switch"), async () => {
					go.disabled = true;
					const r = await toSerial();
					say(t(r.back ? "flash.net.switched" : "flash.net.switch_unseen"), r.back ? "info" : "warn");
				});
				messages.firstChild?.append(h("p", {}, go), h("p", { class: "small" }, t("flash.net.not_secure")));
				return null;
			}
		}
		const info = port.getInfo?.() || {};
		cable = !(info.usbVendorId === RFOUNDRY_USB.usbVendorId && info.usbProductId === RFOUNDRY_USB.usbProductId);
		diag.note(known ? "port known" : "port chosen", { cable, ...info });
		stream = known?.stream || await SerialStream.open(port);
	}
	const tr = new CpsSerial(stream, { cable });
	try {
		const { radio, probe } = await tr.identify(S.radios);
		diag.note("radio found", { radio: radio.id, board: probe.board, git: probe.git, features: probe.features });
		reportRadioFirmware(probe);
		// W2WFP (codeplug-lock.md 7): a radio with its codeplug password set asks for it before anything is read
		if (!(await unlockRadio(tr.link))) {
			await tr.close();
			return null;
		}
		// dbKnown: the radio's ID database is the model's (read or written since the model was loaded)
		S.conn = { transport: tr, radio: sizedRadio(tr), probe, image: null, uid: null, cable, dbKnown: false };
		// The password lasts while this page talks to the radio; a radio that locked all the same (the computer slept,
		// the cable moved) is asked again within a second; an operation it refused is run again after that
		let asking = false;
		tr.link.heartbeat(async () => {
			if (asking || S.conn?.transport !== tr) return;
			asking = true;
			try {
				if (!(await unlockRadio(tr.link))) await dropConnection();
			} finally {
				asking = false;
			}
		});
		return S.conn;
	} catch (e) {
		await tr.close();
		throw e;
	}
}

// W2WFP: the codeplug password (codeplug-lock.md 7): true when the radio has none, or it was given. The other way out
// is the wipe: everything on the radio erased, and it restarts blank. Nothing here keeps the password
// W2WFP: a password that guards only writing (mode 2) also offers reading without it; a write is then refused
// (radioError: "locked"). Reading-only guard (mode 1): the radio takes whole-block writes without the password, but this
// writer plans and checks with SUMS, which that mode refuses, so it still asks (codeplug-lock.md 7)
async function unlockRadio(link) {
	const st = await link?.lockStatus().catch(() => null);
	if (!st?.locked) return true;
	const open = st.mode === 2 ? "read" : null;
	for (;;) {
		const pick = await new Promise((resolve) => {
			const pw = h("input", { type: "password", autocomplete: "off", maxlength: 32, size: 24 });
			let done = false;
			const finish = (v) => {
				if (!done) {
					done = true;
					resolve(v);
				}
			};
			const d = dialog(t("editor.lock.title"), [
				h("p", {}, t("editor.lock.ask")), h("div", { class: "form-row" }, h("label", {}, t("editor.lock.password")), pw),
				open && h("p", { class: "small" }, button(t(`editor.lock.without_${open}`), () => {
					finish({ without: true });
					d.close();
				}, { quiet: true })),
				h("p", { class: "small" }, button(t("editor.lock.forgot"), () => {
					finish({ wipe: true });
					d.close();
				}, { quiet: true, danger: true })),
			], t("editor.lock.unlock"), (close) => {
				finish({ pw: pw.value });
				close();
			}, () => finish(null));
			pw.addEventListener("keydown", (e) => {
				if (e.key === "Enter") {
					finish({ pw: pw.value });
					d.close();
				}
			});
			pw.focus();
		});
		if (!pick) return false;
		if (pick.without) return true;
		if (pick.wipe) {
			const sure = await new Promise((resolve) => confirmDialog(t("editor.lock.wipe_ask"), t("editor.lock.wipe"),
				() => resolve(true), { onClose: () => resolve(false) }));
			if (!sure) continue;
			await link.lockWipe();
			say(t("editor.lock.wiped"), "warn");
			return false;
		}
		const r = await link.lockUnlock(pick.pw);
		if (r === 0) return true;
		const now = await link.lockStatus().catch(() => null);
		say(r === 2 ? t("editor.lock.wait", { s: now?.wait ?? 30 }) : r === 3 ? t("editor.lock.bad_len") : t("editor.lock.wrong"), "bad");
	}
}

// The radio as radios.json has it, its codeplug's room cut to what this one says it has (transport.js end), so the ID
// database is sized for it
function sizedRadio(tr) {
	const r = tr.radio, cp = r.codeplug;
	return tr.end < cp.end - cp.base ? { ...r, codeplug: { ...cp, end: cp.base + tr.end } } : r;
}

function radioError(e) {
	if (e instanceof TransportError) {
		const p = { ...e.params };
		if (typeof p.addr === "number") p.addr = `0x${p.addr.toString(16).toUpperCase()}`;
		return t(`editor.radio_err.${e.code}`, p);
	}
	if (e instanceof FastError && e.status === "no answer") return t("editor.radio_err.no_answer");
	if (e?.status === 8) return t("editor.radio_err.locked");	// DL_ST_LOCKED: the codeplug password (codeplug-lock.md 3)
	if (noDeviceChosen(e)) return null;	// the user closed the port chooser
	// the browser's own serial errors (a port another program holds, a radio unplugged): what to do, then its words
	const key = browserErrorKey(e);
	if (key) return `${t(key)} (${e.message})`;
	return t("editor.radio_err.other", { error: e?.message || String(e) });
}

// A failure with a radio: into the log and the console with what was being done, then shown with the way to report it
async function fail(stage, e) {
	const rec = diag.error(stage, e);
	await dropConnection();
	const msg = radioError(e);
	if (msg) say(msg, "bad", { report: rec });
}

// A radio fresh from its original firmware may still hold that firmware's data where RadioFoundry keeps its settings: it then
// refuses every write (settings-store.md 5). Offer to prepare it, then claim a foreign ID database range; true when the
// radio can take the write
async function ensureStorage(c) {
	if (c.storage?.region === "ours" && (!c.storage.rangeForeign || c.rangeTried)) return true;
	c.storage = await c.transport.storage();
	diag.note("storage region", c.storage);
	if (c.storage?.region === "foreign" && !await claimRegion(c)) return false;
	if (c.storage?.region === "ours" && c.storage.rangeForeign && !c.rangeTried) {
		// the ID database's range holds foreign data: claimed without asking, as the flasher does after an update; until
		// then the radio offers the database less room. One try a connection, so a range that won't mount isn't erased
		// again before every write
		c.rangeTried = true;
		const done = await c.transport.claimStorage().catch(() => false);
		diag.note("storage range claim", { done });
		c.storage = { ...c.storage, rangeForeign: !done };
	}
	return true;
}

// The settings region, after the user agrees; c.storage read again after it, since the range reads as ours only once
// the region is. False when the user declines
async function claimRegion(c) {
	const go = await new Promise((resolve) => {
		let ok = false;
		dialog(t("editor.storage.title"), [h("p", {}, t("editor.storage.text", { radio: c.radio.name })), h("p", {}, t("editor.storage.text2"))],
			t("editor.storage.prepare"), (close) => { ok = true; close(); }, () => resolve(ok));
	});
	if (!go) return false;
	const done = await withProgress(t("editor.storage.preparing", { radio: c.radio.name }), async (bar) => {
		bar.set(0, 1);
		return c.transport.claimStorage();
	});
	diag.note("storage claim", { done });
	if (!done) throw new TransportError("storage_claim_failed");
	c.storage = (await c.transport.storage()) ?? { region: "ours" };
	say(t("editor.storage.done", { radio: c.radio.name }), "ok");
	c.prepared = true;	// said again with the write's outcome, which replaces this message
	return true;
}

async function withProgress(title, fn) {
	const bar = progressBar();
	const ctrl = new AbortController();
	const d = dialog(title, [bar.el], null, null, () => ctrl.abort(), { cancel: t("editor.stop") });
	try {
		return await fn(bar, ctrl.signal);
	} finally {
		d.close();
	}
}

// One radio operation at a time. Connecting shows no dialog while it probes (up to 2 s), so a second click on Read
// started a second connection to the same port: it failed with "The port is already open", and its failure dropped
// the first connection too
let radioBusy = false;
async function exclusive(fn) {
	if (radioBusy) return diag.note("radio busy: click ignored");
	radioBusy = true;
	try {
		return await fn();
	} finally {
		radioBusy = false;
	}
}

// The radio on the line now. A write sends only the bytes that differ from c.image, so c.image must be this radio's:
// a programming cable stays open while one radio is swapped for the next, and the bytes the last one had are not the
// new one's. A different chip UID, or none (firmware that doesn't say), drops c.image and the write reads first
async function onLine(c) {
	const uid = await c.transport.who(S.radios);
	c.radio = sizedRadio(c.transport);
	if (c.image && (!uid || uid !== c.uid)) {
		diag.note("radio changed: read before write", { was: c.uid, now: uid });
		c.image = null;
		c.dbKnown = false;
		S.areaSource = null;
	}
	// this radio's bytes from an earlier session (files.js): only with the fast protocol, which trusts a block of it
	// only where the radio's CRC matches; the CPS would trust it whole
	if (uid !== c.cacheUid) {
		const bytes = uid && c.transport.fast ? await loadRadioImage(uid) : null;
		c.cache = bytes ? new CodeplugImage(bytes) : null;
		c.cacheUid = uid;
		if (c.cache) diag.note("radio image from an earlier session", { bytes: bytes.length });
	}
	c.uid = uid;
}

// The radio's bytes as now known kept for the next session; the ID database's from the cache when this session
// didn't read it (the fast protocol checks each block anyway)
function keepRadioImage(c) {
	if (!c.uid || !c.transport.fast || !c.image) return;
	let img = c.image;
	if (!c.dbKnown && c.cache) {
		img = c.image.clone();
		for (const [a, b] of iddbRanges(c.cache)) {
			img.ensure(b);
			img.bytes.set(c.cache.bytes.subarray(a, b), a);
		}
	}
	c.cache = img.clone();
	saveRadioImage(c.uid, c.cache.bytes);
}

// The offer to convert a format N database to C, after a read: at most once in 12 hours for each radio model,
// whatever the answer (a converted database isn't offered again anyway)
const CONVERT_QUIET = 12 * 3600 * 1000;

function convertDue(radio) {
	const key = `rfoundry-editor-iddb-convert:${radio}`;
	try {
		if (Date.now() - Number(localStorage.getItem(key) || 0) < CONVERT_QUIET) return false;
		localStorage.setItem(key, String(Date.now()));
	} catch { /* without storage the offer comes after every read */ }
	return true;
}

// A read of the ID database expected to take this long or longer (seconds) is offered, not made
const IDDB_ASK = 20;

function askIddb(c, db, bytes, seconds) {
	return new Promise((done) => {
		let yes = false;
		dialog(t("editor.iddb_read.title"), [h("p", {}, t("editor.iddb_read.text", { radio: c.radio.name, n: db.count,
			size: kb(bytes), time: duration(seconds) })), h("p", {}, t("editor.iddb_read.skip_help"))],
		t("editor.iddb_read.read"), (close) => {
			yes = true;
			close();
		}, () => done(yes), { cancel: t("editor.iddb_read.skip") });
	});
}

const kb = (n) => n >= 1e6 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;

function duration(s) {
	return s < 90 ? t("editor.about_seconds", { n: Math.ceil(s / 5) * 5 }) : t("editor.about_minutes", { n: Math.round(s / 60) });
}

// The ID database a read skipped, read now into the codeplug (the DMR ID Database tab's button)
// The radio on the line holds the codeplug last read from it (img): its regions read again and compared
async function sameCodeplug(c, img) {
	const now = await withProgress(t("editor.reading", { radio: c.radio.name }), (bar, signal) =>
		c.transport.read({ iddb: false, signal, cache: img, progress: (n, total) => bar.set(n, total) }));
	const at = (x, a, b) => x.bytes.subarray(a, Math.min(b, x.bytes.length));
	return EDITOR_REGIONS.every(([a, b]) => equal(at(now, a, b), at(img, a, b)));
}

function readSkippedIddb() {
	return exclusive(async () => {
		const c = S.conn;
		try {
			if (!c?.image || !S.iddbSkipped || S.iddbChanged) return;
			const [was, known] = [c.image, c.dbKnown];
			await onLine(c);
			// firmware that doesn't give its chip UID: the codeplug read again (with the fast protocol only the blocks that
			// changed move) and unchanged is the same radio
			if (!c.image && !c.uid && await sameCodeplug(c, was)) {
				c.image = was;
				c.dbKnown = known;
			}
			if (!c.image) return say(t("editor.iddb_read.swapped"), "warn");
			// the header from the radio, not from c.image: a write since the read left the model's erased header there
			const img = await withProgress(t("editor.reading_iddb", { radio: c.radio.name }), async (bar, signal) =>
				c.transport.readIddb(await c.transport.readIddbHeader({ signal }), { signal, cache: c.image,
					progress: (n, total) => bar.set(n, total) }));
			// the database's bytes into the codeplug being edited (its other edits kept) and into the radio's as last read
			if (dbHeader(img.bytes)) {
				for (const [a, b] of iddbRanges(img)) {
					for (const dst of [S.model.base, c.image]) {
						dst.ensure(b);
						dst.bytes.set(img.bytes.subarray(a, b), a);
					}
				}
			}
			S.model.iddb = dbHeader(S.model.base.bytes);
			c.dbKnown = true;
			keepRadioImage(c);
			S.iddbSkipped = null;
			diag.note("iddb read", { bytes: img.bytes.length });
			refresh();
			draftSoon();
		} catch (e) {
			await fail("read ID database", e);
		}
	});
}

async function readRadio({ disconnect = false, pick = false } = {}) {
	const go = () => exclusive(async () => {
		try {
			// a source-radio read always opens the port chooser on a fresh connection
			if (disconnect) await dropConnection();
			const c = await connect({ pick });
			if (!c) return;
			await onLine(c);
			// the ID database can be megabytes: its header first, and a long read of it offered, not made. Then one read
			// (one progress bar) of the codeplug and, when wanted, the database
			// a database known from this session, or from an earlier one's image with the same header: only changed blocks move
			const head = await c.transport.readIddbHeader();
			const cached = (!!c.image && c.dbKnown) || (!!c.cache && equal(c.cache.bytes.subarray(IDDB_HEADER[0], IDDB_HEADER[1]),
				head.bytes.subarray(IDDB_HEADER[0], IDDB_HEADER[1])));
			const db = dbHeader(head.bytes);
			const dbBytes = c.transport.iddbBytes(head);
			const rate = c.rate || (c.cable ? 9000 : 30000);
			const seconds = cached ? 0 : Math.ceil(dbBytes / rate);
			const readDb = dbBytes > 0 && (seconds < IDDB_ASK || await askIddb(c, db, dbBytes, seconds));
			const t0 = performance.now(), moved = c.transport.moved;
			// the header just read serves as the cache for its own block on a first read
			const img = await withProgress(t("editor.reading", { radio: c.radio.name }), (bar, signal) =>
				c.transport.read({ iddb: readDb, signal, cache: c.image || c.cache || head, progress: (n, total) => bar.set(n, total) }));
			// how fast this radio and cable read, for the next estimate (a read from the cache says nothing): by the bytes
			// that crossed the link, not the progress, which also counts blank blocks the fast protocol skips. A read of a
			// few blocks is mostly round trips: too few to tell
			const took = c.transport.moved - moved;
			if (!c.image && took >= 65536) c.rate = took / Math.max(0.25, (performance.now() - t0) / 1000);
			diag.note("read done", { bytes: img.bytes.length, iddb: readDb, dbBytes, seconds });
			c.image = img.clone();
			c.dbKnown = !db || readDb;
			keepRadioImage(c);
			if (db && !readDb) {
				// the model without the database (its header erased): a write leaves the radio's as it is
				img.bytes.fill(0xFF, IDDB_HEADER[0], IDDB_HEADER[1]);
			}
			load(decode(img), `${c.radio.id}-codeplug`, { fromRadio: true });
			S.iddbSkipped = db && !readDb ? { count: db.count, bytes: dbBytes, seconds } : null;
			if (S.iddbSkipped) refresh();
			say(t("editor.read_done", { radio: c.radio.name, channels: S.model.channels.length, contacts: S.model.contacts.length }), "ok");
			// the Transfer tab lets go of the source port so Copy can choose the target radio
			if (disconnect) await dropConnection();
			// the database's format against what this radio's firmware reads (iddb-compact.md 6)
			const fmt = S.model.iddb?.format;
			if (fmt === "C" && !c.transport.compact) {
				S.iddbChanged = true;
				say(t("editor.iddb.old_radio_reads_none"), "warn");
			} else if (fmt === "N" && c.transport.compact && convertDue(c.radio.id)) {
				confirmDialog(t("editor.iddb.upgrade", { radio: c.radio.name }), t("editor.iddb.convert"), upgradeIddb,
					{ onClose: () => offerUpdate(c) });
				return;
			}
			offerUpdate(c);
		} catch (e) {
			await fail("read codeplug", e);
		}
	});
	if (S.dirty) confirmDialog(t("editor.read_confirm"), t("editor.read"), go);
	else go();
}

// Features a newer release may add that change what the editor can do with the radio, with what each gains
const UPDATE_GAINS = ["CPS_FAST", "IDDB_COMPACT", "DMR_TRUNK", "P25", "P25_TRUNK", "NXDN"];
let releaseList = null;

// After a read: a newer release for this radio (releases.json, updateFor), offered once per tab for each radio, running
// build and release
async function offerUpdate(c) {
	const v = c.transport.probe?.version || {};
	const gitTime = Number(v.git_time) || 0;
	if (!v.release && !gitTime) return;
	if (!releaseList) {
		try {
			releaseList = (await (await fetch(`${ROOT}data/releases.json`)).json()).releases || [];
		} catch {
			return;
		}
	}
	const rel = updateFor(releaseList, c.radio.id, v.release, gitTime);
	if (!rel) return;
	// a release by its name, any other build by its commit and that commit's date
	const running = v.release || t("editor.update.build", { git: v.git, date: fmtDate(new Date(gitTime * 1000), { dateStyle: "medium" }) });
	const key = `rfoundry-editor-update:${c.radio.id}:${v.release || v.git}:${rel.version}`;
	try {
		if (sessionStorage.getItem(key)) return;
		sessionStorage.setItem(key, "1");
	} catch { /* without storage the offer comes after every read */ }
	const has = String(c.transport.probe.features || "").split(",");
	const gains = UPDATE_GAINS.filter((f) => String(rel.features || "").split(",").includes(f) && !has.includes(f));
	diag.note("update offered", { running: v.release || v.git, release: rel.version, gains });
	const body = [h("p", {}, t("editor.update.text", { radio: c.radio.name, version: rel.version, running }))];
	if (gains.length) body.push(h("p", {}, t("editor.update.gains")), h("ul", {}, ...gains.map((f) => h("li", {}, t(`editor.update.gain.${f}`)))));
	dialog(t("editor.update.title"), body, t("editor.update.go"), async (close) => {
		// the flasher's tab needs the port: this one lets go of it (opened first, in the click, so no popup blocker stops it)
		window.open(`${HOME}flash/index.html#update`, "_blank", "noopener");
		close();
		if (S.conn === c) await dropConnection();
	}, () => {}, { cancel: t("editor.update.later") });
}

function writeRadio(mode = "") {
	const m = typeof mode === "string" ? mode : "";	// a click event passed as the handler's argument is not a mode
	return exclusive(() => planWrite(m));
}

// Copy the current codeplug to another radio: choose the target on a fresh port chooser, fit the copy to the target
// limits, then write it with the target's own identity, buttons/PIN and hardware settings kept
function transferRadio() {
	return exclusive(async () => {
		try {
			// the source radio's port is still open after Read source radio or Read from Radio: release it so the chooser
			// can show every port and the target is not written to the source
			if (S.conn) await dropConnection();
			const c = await connect({ pick: true });
			if (!c) return;
		} catch (e) {
			await fail("connect", e);
			return;
		}
		await planWrite("transfer");
	});
}

async function planWrite(mode = "") {
	const transfer = mode === "transfer";
	const errors = problems().filter((p) => p.level === "error");
	if (errors.length) {
		say(t("editor.err.fix_first", { n: errors.length }), "bad");
		return show("problems");
	}
	let stage = "connect";
	try {
		const c = await connect();
		if (!c) return;
		stage = "prepare radio";
		if (!await ensureStorage(c)) return;
		// Fit a copy, not the source model: a cancelled copy dialog leaves the source codeplug unchanged
		let m = S.model;
		if (transfer) {
			stage = "fit codeplug";
			m = decode(encode(S.model));
			const fit = fitForTarget(m, LIMITS);
			if (fit.changed) {
				const d = fit.dropped;
				say(t("editor.transfer.fitted", { channels: d.channels, zones: d.zones, contacts: d.contacts, rxLists: d.rxLists,
					members: d.zoneChannels + d.zoneGroups,
					others: d.dtmfContacts + d.aprs + d.scanLists + d.rxListContacts }), "warn");
			}
		}
		stage = "encode codeplug";
		const file = encode(m);
		stage = "check radio";
		await onLine(c);
		if (!c.image) {
			stage = "read before write";
			c.image = await withProgress(t("editor.comparing", { radio: c.radio.name }), (bar, signal) =>
				c.transport.read({ iddb: false, signal, progress: (n, total) => bar.set(n, total) }));
		}
		// the ID database goes when it was edited, or when this radio's may differ: a file or draft opened since, or
		// another radio on the cable. The fast protocol then sends only its blocks that differ
		const iddb = S.iddbChanged || (!!dbHeader(file.bytes) && !c.dbKnown);
		// a compact database to a radio that reads only format N goes as format N (iddb-compact.md 6)
		let older = null;
		if (iddb && dbHeader(file.bytes)?.format === "C" && !c.transport.compact) older = convertDb(file, "N", { end: c.transport.end });
		// a database past this radio's room (a file or draft made for a bigger radio, or built with no radio chosen) is
		// never sent: it is offered cut to fit, or removed
		if (iddb && !older && idDbEnd(file.bytes) > c.transport.end) return offerFit(c, mode);
		stage = "plan write";
		// the same codeplug with this radio's own identity kept (transport.js keepIdentity), and what each would send
		// (compared byte for byte: two plans can send the same number of bytes. The second is planned only when there
		// is something to keep: each plan is a pass over every block's CRC)
		// An opened file (including a restored draft) is a replacement, not an edit of this radio's keys.
		// Using its bytes as a merge baseline silently drops unchanged channel tags and trunking systems.
		areaForWrite(file.bytes, c.image.bytes, S.areaSource === c ? S.model.base?.bytes : null);
		const kept = transfer ? keepForTransfer(file, c.image) : keepIdentity(file, c.image);
		const differs = kept.bytes.some((x, i) => x !== file.bytes[i]);
		const plans = { file: await c.transport.plan(file, c.image, { iddb, cache: c.cache }) };
		plans.kept = differs ? await c.transport.plan(kept, c.image, { iddb, cache: c.cache }) : plans.file;
		let keep = transfer ? true : keepPref() && differs;
		const choice = () => (keep ? { want: kept, ...plans.kept } : { want: file, ...plans.file });
		diag.note("write plan", { bytes: choice().bytes, sectors: choice().plan.length, iddb, keep });
		const prepared = c.prepared ? `${t("editor.storage.done", { radio: c.radio.name })} ` : "";
		c.prepared = false;
		// by the plan, not its bytes: a block written blank counts no bytes
		if (!choice().plan.length) return say(prepared + t("editor.write_nothing", { radio: c.radio.name }), "ok");
		const summary = h("p", {});
		const summarize = () => {
			const { bytes } = choice();
			const text = [t("editor.write_summary", { radio: c.radio.name, bytes: fmtNum(bytes), seconds: estimate(bytes, c.cable, choice().blocks) })];
			// no database in the file: its header goes erased, and the radio's database with it
			if (iddb) text.push(dbHeader(file.bytes) ? t(c.transport.fast ? "editor.write_iddb_fast" : "editor.write_iddb", { n: dbHeader(file.bytes).count }) : t("editor.write_iddb_erase"));
			if (older) text.push(t("editor.write_iddb_older"));
			if (older?.dropped) text.push(t("editor.write_iddb_cut", { dropped: fmtNum(older.dropped) }));
			summary.textContent = text.join(" ");
		};
		summarize();
		const body = [summary];
		if (transfer) {
			body.push(h("p", { class: "small muted" }, t("editor.transfer.kept")));
		} else if (differs) {
			// offered only when the radio's identity differs from the file's: otherwise there's nothing to keep
			const g = decodeGeneral(c.image.bytes), none = t("editor.keep_identity_none");
			const box = h("input", { type: "checkbox", checked: keep, onchange: () => {
				keep = box.checked;
				keepPref(keep);
				summarize();
			} });
			body.push(h("label", {}, box, " ", t("editor.keep_identity")),
				h("p", { class: "small muted" }, t("editor.keep_identity_help", { name: g.radioName || none, id: g.dmrId || none })));
		}
		dialog(transfer ? t("editor.transfer.dialog_title") : t("editor.write"), body, transfer ? t("editor.transfer.copy_ok") : t("editor.write"), (close) => {
			close();
			writeChosen(c, choice(), iddb, prepared, transfer);
		});
	} catch (e) {
		await fail(stage, e);
	}
}

// The ID database rewritten in format C for a radio that reads it, as one undoable change; Write to Radio sends it
function upgradeIddb() {
	let r = null;
	change(t("editor.iddb.convert"), () => {
		r = convertIddb(S.model, "C", iddbEnd(S.conn?.radio));
		return r ? undefined : false;
	});
	if (!r) return;
	S.iddbChanged = true;
	say(t("editor.iddb.converted", { n: r.count }), "ok");
}

// W2WFP: the raw Zones and Systems tabs shown, remembered in this browser (w2wfp.md 21)
const ADVANCED_TABS = ["channels", "zones", "systems", "contacts"];
function advancedPref(v) {
	const k = "w2wfp-editor-advanced-tabs";
	try {
		if (v === undefined) return localStorage.getItem(k) === "1";
		localStorage.setItem(k, v ? "1" : "0");
	} catch {
		// private mode: not remembered
	}
	return !!v;
}

// The ID database cut to the names this radio has room for, or removed when the editor can't read its records, as
// one undoable change; then the write starts again
function offerFit(c, mode = "") {
	const db = S.model.iddb;
	const cut = db?.format === "N" || db?.format === "C";
	const label = t(cut ? "editor.iddb.fit" : "editor.rid.remove_db");
	confirmDialog(t("editor.iddb.too_big", { n: fmtNum(db?.count ?? 0), radio: c.radio.name }), label, () => {
		let r = null;
		change(label, () => {
			if (cut) r = fitIddb(S.model, c.transport.end);
			else eraseIddb(S.model);
		});
		S.iddbChanged = true;
		if (r) say(t("editor.iddb.fitted", { n: fmtNum(r.count), dropped: fmtNum(r.dropped) }), "warn");
		writeRadio(mode);
	});
}

// Whether the last write kept the radio's own identity: remembered in this browser for the next radio
function keepPref(v) {
	const k = "rfoundry-editor-keep-identity";
	try {
		if (v === undefined) return localStorage.getItem(k) === "1";
		localStorage.setItem(k, v ? "1" : "0");
	} catch {
		// private mode: not remembered
	}
	return !!v;
}

function writeChosen(c, { want }, iddb, prepared, transfer = false) {
	return exclusive(async () => {
		let step = "write codeplug";
		try {
			const res = await withProgress(t("editor.writing", { radio: c.radio.name }), async (bar, signal) => {
				// the CPS rewrites the whole codeplug with a database; the fast protocol checks every block's CRC itself
				const r = await c.transport.write(want, iddb && !c.transport.fast ? null : c.image, { iddb, signal, cache: c.cache, progress: (n, total) => bar.set(n, total, t("editor.progress.write")) });
				step = "verify codeplug";
				await c.transport.verify(want, r.plan, { progress: (n, total) => bar.set(n, total, t("editor.progress.verify")) });
				step = "finish write";
				await c.transport.finish();
				return r;
			});
			diag.note("write done", { bytes: res.bytes, sectors: res.sectors });
			c.image = want.clone();
			if (iddb) c.dbKnown = true;
			keepRadioImage(c);
			S.iddbChanged = false;
			if (transfer) {
				// the written image has the target's identity and hardware settings kept: decode it so the next edit or
				// write starts from that image and cannot put the source's identity back
				load(decode(want), `${c.radio.id}-codeplug`, { fromRadio: true });
			} else {
				S.model.base = want;
				S.areaSource = c;
				S.model.iddb = dbHeader(want.bytes);	// format N when it went to a radio that reads only that
				S.dirty = false;
				refresh();
			}
			say(prepared + t("editor.write_done", { radio: c.radio.name, bytes: fmtNum(res.bytes) }), "ok");
		} catch (e) {
			await fail(step, e);
		}
	});
}

async function dropConnection() {
	if (!S.conn) return;
	S.lastRadioImage = S.conn.image || S.lastRadioImage;	// a bug report can still offer it
	await S.conn.transport.close();
	S.conn = null;
	refresh();
}

// --- Undo ---

function undo() {
	if (S.history.undo(S.model) !== null) {
		S.dirty = true;
		refresh();
		draftSoon();
	}
}

function redo() {
	if (S.history.redo(S.model) !== null) {
		S.dirty = true;
		refresh();
		draftSoon();
	}
}

document.addEventListener("keydown", (e) => {
	if (!(e.ctrlKey || e.metaKey) || e.target.closest("input, select, textarea, dialog")) return;
	const k = e.key.toLowerCase();
	if (k === "z" && !e.shiftKey) {
		e.preventDefault();
		undo();
	} else if ((k === "z" && e.shiftKey) || k === "y") {
		e.preventDefault();
		redo();
	}
});

// --- Dialogs ---

function dialog(title, body, okLabel, onOk, onClose = () => {}, { cancel = t("editor.cancel"), primary = true } = {}) {
	const d = h("dialog", { class: "confirm editor-dialog" });
	const close = () => d.close();
	const acts = h("div", { class: "confirm-actions" }, button(cancel, close));
	if (okLabel) acts.append(button(okLabel, () => onOk(close), { primary }));
	d.append(h("h2", {}, title), ...body, acts);
	d.addEventListener("close", () => {
		d.remove();
		onClose();
	});
	document.body.append(d);
	d.showModal();
	return d;
}

function confirmDialog(text, okLabel, onOk, { onClose = () => {}, ...opts } = {}) {
	return dialog(okLabel, [h("p", {}, text)], okLabel, (close) => {
		close();
		onOk();
	}, onClose, opts);
}

// --- What other modules (CSV, YAML, contacts) get from the page ---

// W2WFP: what the KPG-style screens (kpg.js) use
function kpgCtx() {
	return { model: S.model, t, h, button, change, refresh, openChannel: (r) => r && openRecord("channels", r), api: api() };
}

function api() {
	return {
		get model() { return S.model; },
		t, h, button, notice, say, change, load, refresh, download, dialog, confirmDialog,
		get fileName() { return S.fileName; },
		get tab() { return S.tab; },
		show,
		get radio() { return S.conn?.radio || null; },
		// whether the connected radio reads a format C ID database; null without a radio
		get compact() { return S.conn ? S.conn.transport.compact : null; },
		upgradeIddb,
		get radios() { return S.radios; },
		root: ROOT,
		markIddb() {
			S.iddbChanged = true;
			S.iddbSkipped = null;
		},
		// the radio's ID database when a read skipped it ({count, bytes, seconds}), and reading it now
		get iddbSkipped() { return S.iddbSkipped; },
		readSkippedIddb,
		readRadio, readSourceRadio: () => readRadio({ disconnect: true, pick: true }), transferRadio,
		encode: () => encode(S.model),
		// W2WFP (codeplug-lock.md 7): fn(link) on the connected radio, connecting first; done: what to say when it worked
		lockLink: (fn, done) => exclusive(async () => {
			try {
				const c = await connect();
				if (!c) return;
				await fn(c.transport.link);
				if (done) say(done, "ok");
				refresh();
			} catch (e) {
				await fail("lock", e);
			}
		}),
		decode, numberAll,
	};
}

// --- Start ---

// What a bug report says about the editor: no names, callsigns or IDs (automatic error reports carry it too)
function reportContext() {
	const c = S.conn, m = S.model;
	return {
		sim: S.sim,
		radio: c ? { id: c.radio?.id, board: c.probe?.board, git: c.probe?.git, features: c.probe?.features, codec: c.probe?.codec, cable: c.cable, storage: c.storage?.region } : null,
		codeplug: m ? { channels: m.channels.length, zones: m.zones.length, contacts: m.contacts.length, iddb: m.iddb?.count || 0,
			dirty: S.dirty, iddbChanged: S.iddbChanged, errors: problems().filter((p) => p.level === "error").length } : null,
		tab: S.tab,
	};
}

// What the user may add to a report: the codeplug being edited and the one last read from the radio
function reportCodeplug(image) {
	const copy = image.clone();
	withoutSecrets(copy.bytes);
	return saveBytes(copy);
}

function reportFiles() {
	const out = [];
	if (S.model) out.push({ name: "codeplug-edited.bin", label: t("report.attach_codeplug"), data: () => reportCodeplug(encode(S.model)) });
	const radio = S.conn?.image || S.lastRadioImage;
	if (radio) out.push({ name: "codeplug-radio.bin", label: t("report.attach_radio"), data: () => reportCodeplug(radio) });
	return out;
}

async function start() {
	initReporting({ tool: "editor", context: reportContext, attachments: reportFiles });
	root.replaceChildren(
		appbar,
		toolbar,
		h("div", { class: "ed-shell" }, side, h("div", { class: "ed-main" }, crumb, pageHead, messages, view)),
		dock,
		h("div", { class: "ed-statusbar" }, status,
			h("span", { class: "ed-status-right" }, h("span", {}, t("editor.page.product")), " \u00b7 ",
				h("a", { href: `${HOME}docs/index.html` }, t("editor.menu.docs")))),
	);
	watchFields();
	try {
		const r = await fetch(`${ROOT}data/radios.json`);
		S.radios = (await r.json()).radios || [];
	} catch {
		S.radios = [];
	}
	const draft = await loadDraft();
	if (draft?.bytes) {
		load(decode(imageFrom(draft.bytes)), draft.name || "codeplug");
		S.dirty = !!draft.dirty;
		refresh();
		say(t("editor.draft_restored", { time: fmtDate(new Date(draft.at), { dateStyle: "medium", timeStyle: "short" }) }), "info");
	} else load(empty(), "codeplug");
	if (!serialSupported() && !S.sim) say(t("editor.no_serial"), "info");
	if (S.sim) say(t("editor.sim"), "info");
}

start();

export { S, refLabel };

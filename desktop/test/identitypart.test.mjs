// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 50, 62): the Identity section's fields in the editor DOM: typing a DMR ID, an NXDN, P25
// or MDC unit ID and a talk alias, global and per zone, changes the model; the values survive save/reload and undo.
// Run with desktop/test/run.sh.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// ---- just enough DOM for dom.js h() and the Identity part
class El {
	constructor(tag) {
		this.tagName = tag.toUpperCase();
		this.children = [];
		this.attrs = {};
		this.listeners = {};
		this.className = "";
		this.value = "";
		this.dataset = {};
	}
	append(...cs) { for (const c of cs) this.children.push(c instanceof El ? c : { text: String(c) }); }
	replaceChildren(...cs) { this.children = []; this.append(...cs); }
	setAttribute(k, v) {
		this.attrs[k] = v;
		if (k === "value") this.value = v;
		if (k === "id") this.id = v;
	}
	getAttribute(k) { return this.attrs[k] ?? null; }
	addEventListener(ev, f) { (this.listeners[ev] ||= []).push(f); }
	dispatch(ev) { for (const f of this.listeners[ev] || []) f({ target: this, preventDefault() {} }); }
	click() { this.dispatch("click"); }
	get textContent() { return this.children.map((c) => (c instanceof El ? c.textContent : c.text)).join(""); }
	set textContent(v) { this.children = [{ text: String(v) }]; }
}
globalThis.Node = El;
globalThis.document = { createElement: (t) => new El(t), createElementNS: (ns, t) => new El(t), body: new El("body"),
	hasFocus: () => false, getElementById: () => null };

const { identityPart, identView } = await import("../cps/static/js/editor/identitypart.js");
const { empty, newChannel, encode, decode } = await import("../cps/static/js/codeplug/model.js");
const { emptyIdent } = await import("../cps/static/js/codeplug/ident.js");
const { History } = await import("../cps/static/js/editor/undo.js");

const t = (k, p) => (p ? `${k} ${JSON.stringify(p)}` : k);

function findAll(root, pick, out = []) {
	for (const c of root.children) {
		if (!(c instanceof El)) continue;
		if (pick(c)) out.push(c);
		findAll(c, pick, out);
	}
	return out;
}
const find = (root, pick) => findAll(root, pick)[0] || null;
const byId = (root, id) => find(root, (e) => e.id === id);
const byAria = (root, aria) => find(root, (e) => e.getAttribute("aria-label") === aria);

function zoned() {
	const m = empty();
	const ch = newChannel({ number: 1, name: "A", mode: "dmr", rxHz: 446000000, txHz: 446000000 });
	m.channels.push(ch);
	m.zones.push({ name: "Z1", channels: [ch] }, { name: "Z2", channels: [ch] });
	for (const z of m.zones) z.ident = emptyIdent();
	return m;
}

// The editor around the Identity part: one undoable change and a redraw after it, as app.js does
function mount(model) {
	identView.mode = "dmr";
	identView.fmt = { p25: "dec", mdc: "hex" };
	const S = { model };
	const history = new History();
	const root = new El("div");
	let refresh;
	const change = (label, fn) => {
		history.record(S.model, label);
		const r = fn();
		refresh();
		return r;
	};
	const render = () => root.replaceChildren(...identityPart({ S, t, change, refresh }));
	refresh = render;
	render();
	return { S, model, history, root, refresh };
}

const setVal = (el, v) => { assert.ok(el, "element in the form"); el.value = v; el.dispatch("change"); };
const pickTab = (root, label) => {
	const b = find(root, (e) => e.getAttribute("role") === "tab" && e.textContent === label);
	assert.ok(b, `tab ${label}`);
	b.click();
};

test("identity DOM: the global DMR, NXDN, P25 and MDC IDs and the talk aliases change the model", () => {
	const m = zoned();
	const { root } = mount(m);

	// DMR: the DMR ID and talk alias
	setVal(byId(root, "ident-id-dmr"), "3185370");
	assert.equal(m.general.dmrId, 3185370);
	setVal(byId(root, "ident-alias"), "W2WFP WILL");
	assert.equal(m.general.dmrAlias, "W2WFP WILL");

	// NXDN: the radio-wide NXDN unit ID and the NXDN alias
	pickTab(root, "NXDN");
	setVal(byId(root, "ident-id-nxdn"), "6699");
	assert.equal(m.modeSettings[4].unitId, 6699);
	setVal(byId(root, "ident-alias"), "dm3");
	assert.equal(m.general.nxdnAlias, "dm3");

	// P25: decimal, then the hexadecimal form
	pickTab(root, "P25");
	setVal(byId(root, "ident-id-p25"), "12345");
	assert.equal(m.modeSettings[2].unitId, 12345);
	setVal(byId(root, "ident-fmt"), "hex");
	assert.equal(byId(root, "ident-id-p25").value, "003039");
	setVal(byId(root, "ident-id-p25"), "ABCDEF");
	assert.equal(m.modeSettings[2].unitId, 0xABCDEF);

	// MDC-1200: hexadecimal by default
	pickTab(root, "MDC-1200");
	setVal(byId(root, "ident-id-mdc"), "1A2B");
	assert.equal(m.general.mdcId, 0x1A2B);
});

test("identity DOM: per-zone and global values are both editable and the values survive a save and read", () => {
	const m = zoned();
	const { root } = mount(m);

	// DMR per zone: scope changes redraw the panel and show the zone table
	setVal(byId(root, "ident-scope-id"), "1");
	setVal(byId(root, "ident-scope-alias"), "1");
	const z1Id = byAria(root, `Z1 ${t("editor.ident.id_dmr")}`);
	const z1Alias = byAria(root, `Z1 ${t("editor.ident.alias")}`);
	assert.ok(z1Id && z1Alias, "zone 1's DMR ID and alias boxes are shown and clickable");
	setVal(z1Id, "3185371");
	setVal(z1Alias, "EOC ONE");
	assert.equal(m.zones[0].ident.dmrId, 3185371);
	assert.equal(m.zones[0].ident.dmrAlias, "EOC ONE");
	// the global fallback stays editable beside the zone table
	setVal(byId(root, "ident-id-dmr"), "3185372");
	setVal(byId(root, "ident-alias"), "GLOBAL");
	assert.equal(m.general.dmrId, 3185372);
	assert.equal(m.general.dmrAlias, "GLOBAL");
	// zone 2 uses its own values too
	const z2Id = byAria(root, `Z2 ${t("editor.ident.id_dmr")}`);
	setVal(z2Id, "3185373");
	assert.equal(m.zones[1].ident.dmrId, 3185373);

	// NXDN per zone: the unit ID and alias
	pickTab(root, "NXDN");
	setVal(byId(root, "ident-id-nxdn"), "6699");
	setVal(byId(root, "ident-alias"), "NX GLOBAL");
	setVal(byId(root, "ident-scope-id"), "1");
	setVal(byId(root, "ident-scope-alias"), "1");
	setVal(byAria(root, `Z1 ${t("editor.ident.id_nxdn")}`), "7000");
	setVal(byAria(root, `Z1 ${t("editor.ident.alias")}`), "NX ZONE");
	assert.equal(m.modeSettings[4].unitId, 6699);
	assert.equal(m.general.nxdnAlias, "NX GLOBAL");
	assert.equal(m.zones[0].ident.nxdnId, 7000);
	assert.equal(m.zones[0].ident.nxdnAlias, "NX ZONE");

	// the other modes' IDs as well, then save and read the codeplug back
	pickTab(root, "P25");
	setVal(byId(root, "ident-id-p25"), "12345");
	pickTab(root, "MDC-1200");
	setVal(byId(root, "ident-id-mdc"), "1A2B");
	const back = decode(encode(m));
	assert.equal(back.general.dmrId, 3185372);
	assert.equal(back.general.dmrAlias, "GLOBAL");
	assert.equal(back.modeSettings[4].unitId, 6699);
	assert.equal(back.general.nxdnAlias, "NX GLOBAL");
	assert.equal(back.modeSettings[2].unitId, 12345);
	assert.equal(back.general.mdcId, 0x1A2B);
	assert.equal(back.general.identZone.dmrId, true);
	assert.equal(back.general.identZone.nxdnId, true);
	assert.equal(back.general.identZone.dmrAlias, true);
	assert.equal(back.zones[0].ident.dmrId, 3185371);
	assert.equal(back.zones[0].ident.dmrAlias, "EOC ONE");
	assert.equal(back.zones[0].ident.nxdnId, 7000);
	assert.equal(back.zones[0].ident.nxdnAlias, "NX ZONE");
	assert.equal(back.zones[1].ident.dmrId, 3185373);
});

test("identity DOM: Undo takes back a typed global ID and a typed zone value, and the form shows the old value", () => {
	const m = zoned();
	m.general = { ...m.general, dmrId: 1111111 };
	m.zones[0].ident = { ...m.zones[0].ident, dmrId: 2222222 };
	const { root, history, refresh } = mount(m);
	setVal(byId(root, "ident-id-dmr"), "3333333");
	assert.equal(m.general.dmrId, 3333333);
	history.undo(m);
	refresh();
	assert.equal(m.general.dmrId, 1111111);
	assert.equal(byId(root, "ident-id-dmr").value, "1111111");

	setVal(byId(root, "ident-scope-id"), "1");
	setVal(byAria(root, `Z1 ${t("editor.ident.id_dmr")}`), "4444444");
	assert.equal(m.zones[0].ident.dmrId, 4444444);
	history.undo(m);
	refresh();
	assert.equal(m.zones[0].ident.dmrId, 2222222);
	assert.equal(byAria(root, `Z1 ${t("editor.ident.id_dmr")}`).value, "2222222");
});

test("DM-36: the radio reports the board name that radios.json maps to the Baofeng DM-36", () => {
	const dir = process.env.RFOUNDRY_DESKTOP_FIXTURES || "build/desktop-tests";
	const radios = JSON.parse(readFileSync(join(dir, "radios.json"), "utf8")).radios;
	const dm36 = radios.find((r) => r.id === "dm36");
	assert.ok(dm36, "the editor's radio list has the DM-36");
	assert.equal(dm36.name, "Baofeng DM-36");
	const board = readFileSync(new URL("../../boards/dm36/board.c", import.meta.url), "utf8");
	const reported = board.match(/\.name = "([^"]+)"/)[1];
	assert.equal(reported, "Baofeng DM-36");
	assert.ok(dm36.codeplug.names.some((n) => n.toLowerCase() === reported.toLowerCase()),
		"identify matches the DM-36's reported board name to the DM-36 entry, so Read says Baofeng DM-36");
});

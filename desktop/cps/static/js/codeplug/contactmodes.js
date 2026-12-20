// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 20): each contact's mode. One contact list serves DMR, NXDN and P25, and an ID means a
// different station in each, so a contact may be marked with the mode it belongs to. The radio names a call from a
// contact of the call's mode, else from one of any mode. Kept in the settings area, apart from the contact records
// (other tools read those as they always did):
//   0x8025 contact n's mode in bits 2(n-1)..2(n-1)+1 of the bytes (four contacts a byte, low bits first): 0 any,
//          1 DMR, 2 NXDN, 3 P25; cut after the last byte that isn't 0, absent when every contact is any
// In the model: each contact's c.mode ("dmr", "nxdn", "p25", "mdc"; absent, or "any", is any mode)
//   0x8043 contact n - 1 is 1 for an MDC-1200 contact (an FM channel's unit ID, 0001-FFFF), 0 otherwise: the two
//           bits above hold four modes already, so MDC has a key of its own; cut after the last byte that isn't 0

import { decodeArea, getValue, setValue, deleteValue, dedupe, putArea } from "./kv.js";

export const KEY_CONTACT_MODE = 0x8025;
export const MODES = ["any", "dmr", "nxdn", "p25"];
// W2WFP (mdc1200.md 3): a contact that names an MDC-1200 unit, the ID an FM channel's burst carries. The four modes
// above fill the two bits, so MDC contacts are a key of their own, a byte a contact
export const KEY_CONTACT_MDC = 0x8043;
// The modes the editor offers, and the ones the two-bit key packs. MDC 1200 is not one of them (mdc1200.md 2): an MDC
// unit ID is not a digital call's contact, and it is made in the Contacts tab's own MDC-1200 section, so the tree and
// the mode lists leave it out ("mdc" is still what a contact of that kind holds)
export const MODE_CHOICES = [...MODES];
// The IDs each mode's calls carry: [unit, group] ranges (NXDN: 1-65519 units, 65535 is All Call; P25 groups are 16-bit;
// an MDC unit ID is four hexadecimal digits)
export const ID_RANGES = {
	any: { private: [1, 0xFFFFFF], group: [1, 0xFFFFFF] },
	dmr: { private: [1, 0xFFFFFF], group: [1, 0xFFFFFF] },
	nxdn: { private: [1, 65519], group: [1, 65535] },
	p25: { private: [1, 0xFFFFFF], group: [1, 65535] },
	mdc: { private: [1, 0xFFFF], group: [1, 0xFFFF] },
};

export function decodeContactModes(m, b) {
	const entries = decodeArea(b).entries;
	const v = getValue(entries, KEY_CONTACT_MODE);
	const mdc = getValue(entries, KEY_CONTACT_MDC);
	for (const c of m.contacts) {
		const i = (c.number ?? 0) - 1;
		if (i >= 0 && mdc && mdc[i]) {
			c.mode = "mdc";	// an MDC unit ID, not a digital call's ID: the radio never names a call with one
			continue;
		}
		const md = v && i >= 0 && i >> 2 < v.length ? MODES[(v[i >> 2] >> (2 * (i & 3))) & 3] : "any";
		if (md !== "any") c.mode = md;	// any is the field left out, as a contact from anywhere else has it
	}
}

// One of these keys as bytes, cut after the last that isn't 0, written or deleted only when it differs from the image's
function putBytes(b, key, want) {
	const area = decodeArea(b);
	if (area.state === "newer") return;
	const have = getValue(area.entries, key);
	if ((have == null && !want) || (have && want && have.length === want.length && have.every((x, j) => x === want[j]))) return;
	const entries = dedupe(area.entries);
	putArea(b, want ? setValue(entries, key, want) : deleteValue(entries, key));
}

// After the contacts have numbers
export function encodeContactModes(m, b) {
	const bytes = new Uint8Array(256);
	let hi = 0;
	const mdc = new Uint8Array(1024);
	let mdcHi = 0;
	for (const c of m.contacts) {
		if (!c.number) continue;
		const i = c.number - 1;
		if (c.mode === "mdc") {
			mdc[i] = 1;
			mdcHi = Math.max(mdcHi, c.number);
			continue;
		}
		const k = MODES.indexOf(c.mode ?? "any");
		if (k <= 0) continue;
		bytes[i >> 2] |= k << (2 * (i & 3));
		hi = Math.max(hi, (i >> 2) + 1);
	}
	putBytes(b, KEY_CONTACT_MODE, hi ? bytes.slice(0, hi) : null);
	putBytes(b, KEY_CONTACT_MDC, mdcHi ? mdc.slice(0, mdcHi) : null);
}

// A contact's ID is out of its mode's range: the range, else null
export function idOutOfRange(c) {
	const r = ID_RANGES[c.mode ?? "any"]?.[c.type === "private" ? "private" : "group"];
	return r && c.type !== "all" && (c.id < r[0] || c.id > r[1]) ? r : null;
}

// W2WFP (w2wfp.md 28): the trunked system a contact belongs to. Its name then shows only on that system's calls, never
// on a conventional (or another system's) call with the same ID. Kept in the settings area:
//   0x8028 byte n-1: contact n's system number (1-255), 0 none; cut after the last that isn't 0, absent when none is
// In the model: c.trunk, a system of m.systems (a trunked one), absent for none
export const KEY_CONTACT_SYS = 0x8028;

export function decodeContactSystems(m, b) {
	const v = getValue(decodeArea(b).entries, KEY_CONTACT_SYS);
	if (!v) return;
	for (const c of m.contacts) {
		const n = v[(c.number ?? 0) - 1] ?? 0;
		const s = n ? (m.systems ?? []).find((x) => x.number === n) : null;
		if (s) c.trunk = s;
	}
}

// After the contacts and systems have their numbers
export function encodeContactSystems(m, b) {
	const bytes = new Uint8Array(1024);
	let hi = 0;
	for (const c of m.contacts) {
		const s = c.trunk;
		if (!c.number || !s || !(m.systems ?? []).includes(s) || !(s.number >= 1 && s.number <= 255)) continue;
		bytes[c.number - 1] = s.number;
		hi = Math.max(hi, c.number);
	}
	putBytes(b, KEY_CONTACT_SYS, hi ? bytes.slice(0, hi) : null);
}

// W2WFP (w2wfp.md 38): a contact's color, the band Modern's RX screen takes for its calls. Kept in the settings area:
//   0x8038 4 bytes per colored contact, at most CONTACT_COLORS_MAX: its ID (u24, little endian), then bit 7 set for a
//   talkgroup (group or all call), bits 0-3 the color (1-14, CONTACT_COLORS); absent when none has one
// In the model: c.w2color, 1-14, absent for none
export const KEY_CONTACT_COLOR = 0x8038;
export const CONTACT_COLORS_MAX = 32;
// The colors in the radio's order (core/ui/ui_w2_styles.c contact_rgb): [name key, CSS color]; never reordered
export const CONTACT_COLORS = [
	["yellow", "#facc15"], ["orange", "#f97316"], ["pink", "#ec4899"], ["magenta", "#d946ef"], ["purple", "#9333ea"],
	["indigo", "#4f46e5"], ["sky", "#0ea5e9"], ["cyan", "#06b6d4"], ["teal", "#14b8a6"], ["green", "#22c55e"],
	["lime", "#84cc16"], ["brown", "#92400e"], ["gray", "#6b7280"], ["white", "#ffffff"],
];
const isGroup = (c) => c.type !== "private";

export function decodeContactColors(m, b) {
	const v = getValue(decodeArea(b).entries, KEY_CONTACT_COLOR);
	if (!v) return;
	for (let i = 0; i + 4 <= v.length; i += 4) {
		const id = v[i] | (v[i + 1] << 8) | (v[i + 2] << 16), group = (v[i + 3] & 0x80) !== 0, n = v[i + 3] & 0x0F;
		if (n < 1 || n > CONTACT_COLORS.length) continue;
		for (const c of m.contacts) if (c.id === id && isGroup(c) === group) c.w2color = n;
	}
}

// The colored contacts the radio gets: one entry per ID and kind (the first contact's color), the first
// CONTACT_COLORS_MAX
export function colorEntries(m) {
	const out = [];
	for (const c of m.contacts) {
		const n = c.w2color;
		if (!(n >= 1 && n <= CONTACT_COLORS.length) || !(c.id >= 1 && c.id <= 0xFFFFFF)) continue;
		if (out.some((e) => e.id === c.id && e.group === isGroup(c))) continue;
		out.push({ id: c.id, group: isGroup(c), n });
	}
	return out.slice(0, CONTACT_COLORS_MAX);
}

export function encodeContactColors(m, b) {
	const list = colorEntries(m);
	putBytes(b, KEY_CONTACT_COLOR, list.length ? Uint8Array.from(list.flatMap((e) => [e.id & 0xFF, (e.id >> 8) & 0xFF, (e.id >> 16) & 0xFF, (e.group ? 0x80 : 0) | e.n])) : null);
}

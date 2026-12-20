// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 37): talkgroups and contacts in folders. One contact table holds both, as the radio reads
// it (group contacts are talkgroups, private ones are radios); the Talkgroups and Contacts tabs show it as a tree:
// Conventional or Trunked (each trunked system its own folder), then a group (a folder of talkgroups or radios) or a
// single entry. Nothing here changes a contact record: the folders, a radio's zone and a channel's contact list are
// kept in the settings area, apart from the records, so every other tool reads the contacts as before:
//   0x8034 the folders: a count, then per folder flags (bit 0 a group of radios, else of talkgroups; bits 1-2 its mode,
//          contactmodes.js MODES; bit 3 a list the Trunked section holds before a system is chosen for it; bit 4 unused,
//          written 0:
//          a talkgroup has no timeslot, the channel's decides), its trunked system's number (0
//          none), the name's length and its UTF-8 bytes (16 at most)
//   0x8035 byte n-1: contact n's folder, its index + 1 (0 none); cut after the last that isn't 0
//   0x8036 byte n-1: contact n's zone, its index + 1 (0 none), radios only; cut the same way
//   0x8037 byte n-1: channel n's contact list, a radios folder's index + 1 in bits 0-6 (0 none), bit 7 private calls
//          allowed from it; cut the same way
//   0x803A the systems each folder serves (w2wfp.md 37.4): per folder in order, a count, then that many Mode/Channel
//          systems as their index + 1; absent when no folder names one
//   0x803B the zones of each radio (37.5): per radio with zones, its contact number (u16 LE), a count, then each zone's
//          index + 1. 0x8036 keeps each radio's first zone, as an editor from before reads it
// Absent when nothing uses it. In the model: m.folders [{name, kind "tg" | "unit", mode, trunk, trunked, systems}], c.folder and
// c.zones (zone objects) on a contact, ch.clist and ch.privCalls on a channel. The radio names a call from every contact
// as it always has; ch.clist and ch.privCalls are for the radio's private call picker (w2wfp.md 37.3)

import { decodeArea, getValue, setValue, deleteValue, dedupe, putArea } from "./kv.js";
import { MODES } from "./contactmodes.js";

export const KEY_FOLDERS = 0x8034, KEY_CFOLDER = 0x8035, KEY_CZONE = 0x8036, KEY_CH_CLIST = 0x8037;
export const KEY_FSYS = 0x803A, KEY_CZONES = 0x803B;
export const FOLDERS_MAX = 100;	// 7 bits for a channel's list, with room past it
export const FOLDER_NAME_MAX = 16;

const enc = new TextEncoder(), dec = new TextDecoder();

// A contact is a talkgroup (a group or all call) or a radio
export const isTalkgroup = (c) => c.type !== "private";

export function newFolder(fields = {}) {
	return { name: "", kind: "tg", mode: "any", trunk: null, trunked: false, systems: [], ...fields };
}

export function decodeFolders(m, b) {
	const entries = decodeArea(b).entries;
	m.folders = [];
	const fv = getValue(entries, KEY_FOLDERS);
	if (fv && fv.length) {
		let i = 1;
		for (let k = 0; k < fv[0] && i + 3 <= fv.length; k++) {
			const flags = fv[i], sys = fv[i + 1], len = Math.min(fv[i + 2], FOLDER_NAME_MAX);
			if (i + 3 + len > fv.length) break;
			m.folders.push({
				name: dec.decode(fv.subarray(i + 3, i + 3 + len)),
				kind: flags & 1 ? "unit" : "tg",
				mode: MODES[(flags >> 1) & 3],
				trunk: sys ? (m.systems ?? []).find((s) => s.number === sys) ?? null : null,
				trunked: (flags & 8) !== 0,
				systems: [],
			});
			i += 3 + len;
		}
	}
	const fs = getValue(entries, KEY_FSYS);
	if (fs) {
		for (let i = 0, k = 0; k < m.folders.length && i < fs.length; k++) {
			const n = fs[i++];
			for (let j = 0; j < n && i < fs.length; j++, i++) {
				const s = (m.w2systems ?? [])[fs[i] - 1];
				if (s && !m.folders[k].systems.includes(s)) m.folders[k].systems.push(s);
			}
		}
	}
	const cf = getValue(entries, KEY_CFOLDER), cz = getValue(entries, KEY_CZONE), czs = getValue(entries, KEY_CZONES);
	const many = new Map();	// contact number: its zones from 0x803B
	if (czs) {
		for (let i = 0; i + 3 <= czs.length;) {
			const num = czs[i] | (czs[i + 1] << 8), n = czs[i + 2];
			many.set(num, [...czs.subarray(i + 3, i + 3 + n)].map((z) => m.zones[z - 1]).filter(Boolean));
			i += 3 + n;
		}
	}
	for (const c of m.contacts) {
		const n = (c.number ?? 0) - 1;
		if (n < 0) continue;
		const f = cf && n < cf.length && cf[n] ? m.folders[cf[n] - 1] : null;
		if (f && (f.kind === "unit") === !isTalkgroup(c)) c.folder = f;
		if (isTalkgroup(c)) continue;
		const z = cz && n < cz.length && cz[n] ? m.zones[cz[n] - 1] : null;
		const zs = many.get(c.number) ?? (z ? [z] : []);
		if (zs.length) c.zones = [...new Set(zs)];
	}
	const cl = getValue(entries, KEY_CH_CLIST);
	if (cl) {
		for (const ch of m.channels) {
			const n = (ch.number ?? 0) - 1;
			if (n < 0 || n >= cl.length || !cl[n]) continue;
			const f = m.folders[(cl[n] & 0x7F) - 1];
			if (f?.kind === "unit") ch.clist = f;
			if (cl[n] & 0x80) ch.privCalls = true;
		}
	}
}

// The folders' bytes (exported for the tests)
export function folderBytes(m) {
	const out = [Math.min(m.folders.length, FOLDERS_MAX)];
	for (const f of m.folders.slice(0, FOLDERS_MAX)) {
		let name = enc.encode(f.name ?? "");
		while (name.length > FOLDER_NAME_MAX) name = enc.encode((f.name = [...f.name].slice(0, -1).join("")));
		const sys = f.trunk && (m.systems ?? []).includes(f.trunk) && f.trunk.number >= 1 && f.trunk.number <= 255 ? f.trunk.number : 0;
		const mode = Math.max(0, MODES.indexOf(f.mode ?? "any"));
		out.push((f.kind === "unit" ? 1 : 0) | (mode << 1) | (f.trunked ? 8 : 0), sys, name.length, ...name);
	}
	return Uint8Array.from(out);
}

// One byte per record, cut after the last that isn't 0; null when all are 0
function perRecord(items, max, value) {
	const bytes = new Uint8Array(max);
	let hi = 0;
	for (const x of items) {
		if (!x.number || x.number > max) continue;
		const v = value(x);
		if (!v) continue;
		bytes[x.number - 1] = v;
		hi = Math.max(hi, x.number);
	}
	return hi ? bytes.slice(0, hi) : null;
}

// A radio's zones as indexes (the model's own zone objects, in order, under 255)
function zonesOf(m, c) {
	if (isTalkgroup(c)) return [];
	return [...new Set((c.zones ?? []).map((z) => m.zones.indexOf(z)).filter((i) => i >= 0 && i < 255))];
}

// 0x803A: null when no folder serves a system
function folderSystems(m, live) {
	const out = [];
	let any = false;
	for (const f of live) {
		const idx = [...new Set((f.systems ?? []).map((s) => (m.w2systems ?? []).indexOf(s)).filter((i) => i >= 0 && i < 255))];
		out.push(idx.length, ...idx.map((i) => i + 1));
		any ||= idx.length > 0;
	}
	return any ? Uint8Array.from(out) : null;
}

// 0x803B: null when no radio has a zone
function contactZones(m) {
	const out = [];
	for (const c of m.contacts) {
		const zs = zonesOf(m, c);
		if (!c.number || !zs.length) continue;
		out.push(c.number & 0xFF, c.number >> 8, zs.length, ...zs.map((i) => i + 1));
	}
	return out.length ? Uint8Array.from(out) : null;
}

// After the contacts, channels and systems have their numbers
export function encodeFolders(m, b, limits) {
	m.folders ??= [];
	const area = decodeArea(b);
	if (area.state === "newer") return;
	const live = m.folders.slice(0, FOLDERS_MAX);
	const idx = (f) => {
		const i = live.indexOf(f);
		return i < 0 ? 0 : i + 1;
	};
	const want = {
		[KEY_FOLDERS]: live.length ? folderBytes(m) : null,
		[KEY_CFOLDER]: perRecord(m.contacts, limits.contacts, (c) => (c.folder && (c.folder.kind === "unit") === !isTalkgroup(c) ? idx(c.folder) : 0)),
		[KEY_CZONE]: perRecord(m.contacts, limits.contacts, (c) => {
			const z = zonesOf(m, c)[0] ?? -1;
			return z >= 0 ? z + 1 : 0;
		}),
		[KEY_FSYS]: folderSystems(m, live),
		[KEY_CZONES]: contactZones(m),
		[KEY_CH_CLIST]: perRecord(m.channels, limits.channels, (ch) => {
			const f = ch.clist?.kind === "unit" ? idx(ch.clist) : 0;
			return (f & 0x7F) | (ch.privCalls ? 0x80 : 0);
		}),
	};
	let entries = dedupe(area.entries), changed = false;
	for (const [k, v] of Object.entries(want)) {
		const key = Number(k), have = getValue(entries, key);
		if ((have == null && v == null) || (have && v && have.length === v.length && have.every((x, j) => x === v[j]))) continue;
		entries = v == null ? deleteValue(entries, key) : setValue(entries, key, v);
		changed = true;
	}
	if (changed) putArea(b, entries);
}

// A folder deleted: its members go with it (a group is its entries), and channels lose it as their contact list
export function removeFolder(m, f, removeContacts) {
	const members = m.contacts.filter((c) => c.folder === f);
	removeContacts(members);
	m.folders = m.folders.filter((x) => x !== f);
	for (const ch of [...m.channels, ...(m.vfo ?? [])]) if (ch && ch.clist === f) ch.clist = null;
}

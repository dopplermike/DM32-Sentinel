// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The codeplug settings area (docs/spec/codeplug-settings.md): keyed values in a 4 KB sector of the EEPROM image and,
// when that is full, its continuation in the next one (2.4), for settings the open-firmware layout has no field for. Entries are {key, value: Uint8Array}, in the area's order.
// A writer keeps the keys it doesn't know byte for byte and never writes over an area of a version it doesn't know.

import { EE } from "./image.js";
import { crc32 } from "../flasher/bytes.js";

export const KV_ADDR = EE + 0x0E000;
export const KV_SIZE = 0x1000;
export const KV_VERSION = 1;
export const KV_HDR = 16;	// the header length this version writes
export const KV_CONT = EE + 0x0F000;	// the continuation (2.4), named by the area's header bytes 12-15
const KV_LINK = 0x0F000;		// what those bytes hold: the continuation's offset in the EEPROM image
// What the area and its continuation hold together, entries with their 4-byte headers
export const KV_ROOM = 2 * (KV_SIZE - KV_HDR);
const MAGIC = [0x52, 0x46, 0x4B, 0x56];	// "RFKV"

// The highest DMR ID a key may hold (CODEPLUG_DMR_ID_MAX); above it the key reads as absent
export const ID_MAX = 16776415;

// The scalar keys the editor knows (3), one row each: the codeplug model's field, the key, its type (3.1: uint, int,
// bool, enum or id), the bytes a writer stores and the setting's range. A key's meaning never changes. A new key is
// a row here, a row in the spec's table and a field on the Radio tab; decoding, encoding and validation follow the row
export const KEYS = [
	{ name: "arsServer", key: 0x0001, type: "id", size: 4, min: 0, max: ID_MAX },
	{ name: "ipGateway", key: 0x0002, type: "id", size: 4, min: 0, max: ID_MAX },
	{ name: "callEndTone", key: 0x0003, type: "bool", size: 1, min: 0, max: 1 },
	{ name: "totWarnTone", key: 0x0004, type: "bool", size: 1, min: 0, max: 1 },
	{ name: "batteryTone", key: 0x0005, type: "bool", size: 1, min: 0, max: 1 },
	{ name: "txDenyTone", key: 0x0006, type: "bool", size: 1, min: 0, max: 1 },
	// W2WFP build keys (development range, docs/spec/w2wfp.md)
	{ name: "pttDelay", key: 0x8001, type: "uint", size: 2, min: 0, max: 3000 },
	{ name: "updownHome", key: 0x8002, type: "enum", size: 1, min: 0, max: 2 },
	{ name: "autoLock", key: 0x8003, type: "uint", size: 2, min: 0, max: 3600 },
	{ name: "homeLayout", key: 0x8004, type: "enum", size: 1, min: 0, max: 1 },
	{ name: "splash", key: 0x8005, type: "enum", size: 1, min: 0, max: 2 },
	{ name: "tgShow", key: 0x8007, type: "enum", size: 1, min: 0, max: 2 },
	{ name: "pttLocked", key: 0x800F, type: "enum", size: 1, min: 0, max: 1 },
	{ name: "nightColor", key: 0x8010, type: "enum", size: 1, min: 0, max: 1 },
	{ name: "nightLevel", key: 0x8011, type: "uint", size: 1, min: 1, max: 100 },
	{ name: "scanResume", key: 0x8023, type: "uint", size: 1, min: 0, max: 60 },
	{ name: "scanShow", key: 0x8024, type: "enum", size: 1, min: 0, max: 1 },
	{ name: "talkConfirm", key: 0x8027, type: "enum", size: 1, min: 0, max: 2 },
	{ name: "displayStyle", key: 0x8029, type: "enum", size: 1, min: 0, max: 2 },
	{ name: "displayMode", key: 0x802A, type: "enum", size: 1, min: 0, max: 1 },
	{ name: "utcOffset", key: 0x802B, type: "int", size: 1, min: -12, max: 14 },
	{ name: "styleExtras", key: 0x802C, type: "enum", size: 1, min: 0, max: 63 },
	// W2WFP audio (w2wfp.md 36)
	{ name: "micSens", key: 0x802D, type: "enum", size: 1, min: 0, max: 2 },
	{ name: "micGain", key: 0x802E, type: "uint", size: 1, min: 0, max: 10 },
	// W2WFP (w2wfp.md 36.4): a mode's own Mic gain; not set, the radio's Mic gain is what that mode sends
	{ name: "micGainFm", key: 0x803F, type: "uint", size: 1, min: 0, max: 10 },
	{ name: "micGainDmr", key: 0x8040, type: "uint", size: 1, min: 0, max: 10 },
	{ name: "micGainNxdn", key: 0x8041, type: "uint", size: 1, min: 0, max: 10 },
	{ name: "micGainP25", key: 0x8042, type: "uint", size: 1, min: 0, max: 10 },
	{ name: "rxSens", key: 0x802F, type: "enum", size: 1, min: 0, max: 3 },
	{ name: "eqRx", key: 0x8030, type: "enum", size: 1, min: 0, max: 5 },
	{ name: "eqTx", key: 0x8031, type: "enum", size: 1, min: 0, max: 5 },
	// W2WFP MDC-1200 (mdc1200.md): the radio's own unit ID; a channel's mode and own ID are channel records, model.js
	{ name: "mdcId", key: 0x803C, type: "uint", size: 2, min: 0, max: 65535 },
	// W2WFP MDC-1200 (mdc1200.md 2): the sidetone, a short beep after the release burst; off when absent
	{ name: "mdcSidetone", key: 0x8047, type: "enum", size: 1, min: 0, max: 1 },
	// W2WFP paging (paging.md 3): the gap between a page's tones, the silence before its first tone, and its sidetone
	{ name: "pagerGap", key: 0x8048, type: "uint", size: 2, min: 0, max: 2000 },
	{ name: "pagerDelay", key: 0x8049, type: "uint", size: 2, min: 0, max: 2000 },
	{ name: "pagerSidetone", key: 0x804A, type: "enum", size: 1, min: 0, max: 1 },
	// Retired (update 19): the NXDN FM path test (w2wfp.md 14). Read as absent, deleted on the next write
	{ name: "nxdnFm", key: 0x800C, type: "enum", size: 1, min: 0, max: 7, retired: true },
	{ name: "nxdnFmAmp", key: 0x800D, type: "uint", size: 2, min: 0, max: 8000, retired: true },
];
export const KEY = Object.fromEntries(KEYS.map((k) => [k.name, k.key]));

// The record keys the editor knows (3.2): one per signaling tone event (Settings > Signaling tones), 32 bytes each: the
// outputs for DMR and FM (0 the radio's own sound, 1 off, 2 speaker, 3 on air, 4 both), then ten frequencies (u16) and ten
// lengths in 10 ms units; the first five of each come first, as the first version's 17 byte record had them, and the
// other five follow. In the model a record is {dmr, fm, hz: [10], ms: [10]}, the lengths in ms (0 ends the chain);
// null is an absent key. air: the event has an on-air copy (the end of a reception has none); fmAir: and FM sends it
export const SIG_STEPS = 10;
export const SIG_BASE = 5;	// the steps laid out as the first version's record had them
export const SIG_HZ_MAX = 3400;
export const SIG_HZ_UNIT = 10;	// frequencies are multiples of this
export const SIG_MS_MAX = 900;	// a step's length, and the chain's total: the radio cuts it to this
export const SIG_REC_LEN = 2 + 3 * SIG_STEPS;
// Byte offsets of step i's frequency and length in a record
const recHz = (i) => i < SIG_BASE ? 2 + 2 * i : 2 + 3 * SIG_BASE + 2 * (i - SIG_BASE);
const recMs = (i) => i < SIG_BASE ? 2 + 2 * SIG_BASE + i : 2 + 3 * SIG_BASE + 2 * (SIG_STEPS - SIG_BASE) + (i - SIG_BASE);
export const RECORD_KEYS = [
	{ name: "sigBegin", key: 0x0007, type: "record", air: true, fmAir: true },
	{ name: "sigEnd", key: 0x0008, type: "record", air: true, fmAir: true },
	{ name: "sigIdle", key: 0x0009, type: "record", air: false, fmAir: false },
];
const SCALAR_MAX = 8;	// a scalar's widest value

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

// One sector's entries: {state, entries, link}
function decodeSector(s) {
	if (s.length < KV_SIZE) return { state: "empty", entries: [], link: 0 };
	if (!MAGIC.every((x, i) => s[i] === x)) return { state: s.every((x) => x === 0xFF) ? "empty" : "bad", entries: [], link: 0 };
	// no version 0 was ever written: a damaged byte, not a later version's area that must be left alone
	if (s[4] !== KV_VERSION) return { state: s[4] > KV_VERSION ? "newer" : "bad", entries: [], link: 0 };
	const hdr = s[5], len = u16(s, 6);
	if (hdr < KV_HDR || hdr + len > KV_SIZE) return { state: "bad", entries: [], link: 0 };
	const data = s.subarray(hdr, hdr + len);
	if (crc32(data) !== u32(s, 8)) return { state: "bad", entries: [], link: 0 };
	const entries = [];
	for (let o = 0; o < len;) {
		if (o + 4 > len) return { state: "bad", entries: [], link: 0 };
		const key = u16(data, o), n = u16(data, o + 2);
		if (o + 4 + n > len) return { state: "bad", entries: [], link: 0 };
		entries.push({ key, value: data.slice(o + 4, o + 4 + n) });
		o += 4 + n;
	}
	return { state: "valid", entries, link: u32(s, 12) };
}

// The area in an image's bytes: {state, entries}. state: "valid"; "empty" (an erased sector); "bad" (anything
// else that isn't a valid area, version 0 too); "newer" (our magic with a later version). Only a valid area has
// entries: its own, then its continuation's when it names a valid one. A reader takes a key's first entry
export function decodeArea(bytes) {
	const a = decodeSector(bytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE));
	if (a.state !== "valid") return { state: a.state, entries: [] };
	const c = a.link === KV_LINK ? decodeSector(bytes.subarray(KV_CONT, KV_CONT + KV_SIZE)) : null;
	return { state: "valid", entries: c?.state === "valid" ? [...a.entries, ...c.entries] : a.entries };
}

// A key's value: the first entry's (4, "one entry per key"), or null when absent
export function getValue(entries, key) {
	return entries.find((e) => e.key === key)?.value ?? null;
}

// Entries with key set to value: replaced in place, appended when new; later entries of the key dropped
export function setValue(entries, key, value) {
	const out = [];
	let done = false;
	for (const e of entries) {
		if (e.key !== key) out.push(e);
		else if (!done) {
			out.push({ key, value: Uint8Array.from(value) });
			done = true;
		}
	}
	if (!done) out.push({ key, value: Uint8Array.from(value) });
	return out;
}

// Entries without key (every entry of it)
export function deleteValue(entries, key) {
	return entries.filter((e) => e.key !== key);
}

// Entries as a writer keeps them: the first of each key, in order
export function dedupe(entries) {
	const seen = new Set();
	return entries.filter((e) => !seen.has(e.key) && seen.add(e.key));
}

// Whether v is a value row's setting takes: a bool is true or false, the others an integer in the row's range
export function keyValid(row, v) {
	return row.type === "bool" ? typeof v === "boolean" : Number.isInteger(v) && v >= row.min && v <= row.max;
}

// A scalar key's setting as row describes it: a number, or true or false for a bool; null when the key is absent or
// holds a value the setting can't take (empty, longer than a scalar, past 32 bits, outside the range), which reads as
// absent (3.1). A shorter value zero-extends, an int sign-extends from its stored length
export function getKey(entries, row) {
	const v = getValue(entries, row.key);
	if (!v || v.length === 0 || v.length > SCALAR_MAX) return null;
	if (row.type === "bool") return v.some((x) => x !== 0);
	const fill = row.type === "int" && (v[v.length - 1] & 0x80) ? 0xFF : 0;
	let n = 0;
	for (let i = 0; i < 4; i++) n += (i < v.length ? v[i] : fill) * 2 ** (8 * i);
	for (let i = 4; i < v.length; i++) if (v[i] !== fill) return null;
	if (row.type === "int") {
		if (v.length > 4 && (n >= 2 ** 31) !== (fill !== 0)) return null;
		if (n >= 2 ** 31) n -= 2 ** 32;
	}
	return keyValid(row, n) ? n : null;
}

// The value a writer stores for a scalar: row.size bytes, little endian. A scalar is written whole (4)
export function keyValue(row, v) {
	const n = row.type === "bool" ? (v ? 1 : 0) : v;
	return Uint8Array.from({ length: row.size }, (_, i) => Math.floor(n / 2 ** (8 * i)) & 0xFF);
}

export function idValue(id) {
	return Uint8Array.of(id & 0xFF, (id >>> 8) & 0xFF, (id >>> 16) & 0xFF, (id >>> 24) & 0xFF);
}

// Whether rec is a record row's setting takes: the outputs the event has, a frequency up to 3400 Hz in steps of 10, each
// length a multiple of 10 ms up to 900
export function recordValid(row, rec) {
	if (!rec || !Array.isArray(rec.hz) || !Array.isArray(rec.ms) || rec.hz.length !== SIG_STEPS || rec.ms.length !== SIG_STEPS) return false;
	const out = (v, air) => Number.isInteger(v) && v >= 0 && v <= 4 && (air || (v !== 3 && v !== 4));
	return out(rec.dmr, row.air) && out(rec.fm, row.fmAir)
		&& rec.hz.every((x) => Number.isInteger(x) && x >= 0 && x <= SIG_HZ_MAX && x % SIG_HZ_UNIT === 0)
		&& rec.ms.every((x) => Number.isInteger(x) && x >= 0 && x <= SIG_MS_MAX && x % 10 === 0);
}

// A record key's setting: null when the key is absent or holds what the setting can't take, which reads as absent
// (3.1). A shorter value reads with the missing fields zero, a longer one (a later version's) from the front
export function getRecord(entries, row) {
	const v = getValue(entries, row.key);
	if (!v || v.length === 0) return null;
	const b = new Uint8Array(SIG_REC_LEN);
	b.set(v.subarray(0, SIG_REC_LEN));
	const rec = { dmr: b[0], fm: b[1], hz: [], ms: [] };
	for (let i = 0; i < SIG_STEPS; i++) {
		rec.hz.push(u16(b, recHz(i)));
		rec.ms.push(b[recMs(i)] * 10);
	}
	return recordValid(row, rec) ? rec : null;
}

// The value a writer stores for a record: its 32 bytes. A stored value longer than that keeps the bytes after them (4)
export function recordValue(rec, old = null) {
	const b = new Uint8Array(Math.max(SIG_REC_LEN, old ? old.length : 0));
	if (old) b.set(old);
	b[0] = rec.dmr;
	b[1] = rec.fm;
	for (let i = 0; i < SIG_STEPS; i++) {
		b[recHz(i)] = rec.hz[i] & 0xFF;
		b[recHz(i) + 1] = rec.hz[i] >> 8;
		b[recMs(i)] = rec.ms[i] / 10;
	}
	return b;
}

export const sameRecord = (a, b) => a === b || (a != null && b != null && a.dmr === b.dmr && a.fm === b.fm
	&& a.hz.every((x, i) => x === b.hz[i]) && a.ms.every((x, i) => x === b.ms[i]));

// One sector of entries: header, entries, 0xFF to the end. hdr its header length, extra the header bytes from 16 on
// (a later version's fields, kept as found), link the continuation it names (0: none)
function sectorOf(entries, hdr, extra, link) {
	const len = entries.reduce((n, e) => n + 4 + e.value.length, 0);
	const s = new Uint8Array(KV_SIZE).fill(0xFF);
	let o = hdr;
	for (const e of entries) {
		s[o] = e.key & 0xFF;
		s[o + 1] = e.key >> 8;
		s[o + 2] = e.value.length & 0xFF;
		s[o + 3] = e.value.length >> 8;
		s.set(e.value, o + 4);
		o += 4 + e.value.length;
	}
	s.set(MAGIC, 0);
	s[4] = KV_VERSION;
	s[5] = hdr;
	s[6] = len & 0xFF;
	s[7] = len >> 8;
	s.set(idValue(crc32(s.subarray(hdr, hdr + len))), 8);
	s.set(idValue(link), 12);
	s.fill(0, 16, hdr);
	if (extra) s.set(extra.subarray(0, hdr - 16), 16);
	return s;
}

// The sectors for entries (duplicates dropped): {area, cont}. Each entry goes to the area while it fits there, the
// rest to the continuation (null when none is needed). prev, a valid area's sector, gives its header length and the
// header bytes past the link, kept as found; a link to anything but the continuation is kept too when none is needed.
// Throws when they don't fit in both
export function encodeSectors(entries, prev = null) {
	entries = dedupe(entries);
	const hdr = prev ? prev[5] : KV_HDR;
	const a = [], c = [];
	let used = 0, used1 = 0;
	for (const e of entries) {
		const n = 4 + e.value.length;
		if (hdr + used + n <= KV_SIZE) {
			a.push(e);
			used += n;
		} else if (KV_HDR + used1 + n <= KV_SIZE) {
			c.push(e);
			used1 += n;
		} else throw new RangeError("codeplug settings area full");
	}
	const keep = prev ? u32(prev, 12) : 0;
	const link = c.length ? KV_LINK : keep === KV_LINK ? 0 : keep;
	return {
		area: sectorOf(a, hdr, prev ? prev.subarray(16, hdr) : null, link),
		cont: c.length ? sectorOf(c, KV_HDR, null, 0) : null,
	};
}

// The area's sector alone, for entries that fit in it (throws otherwise): as encodeSectors
export function encodeArea(entries, prev = null) {
	const { area, cont } = encodeSectors(entries, prev);
	if (cont) throw new RangeError("codeplug settings area full");
	return area;
}

// Both sectors into an image's bytes: the continuation erased when none is needed and the old one was ours
function putSectors(bytes, { area, cont }) {
	const have = bytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE), have1 = bytes.subarray(KV_CONT, KV_CONT + KV_SIZE);
	if (have1.length === KV_SIZE) {
		const was = decodeSector(have1).state;
		if (cont) {
			if (!cont.every((x, i) => x === have1[i])) have1.set(cont);
		} else if (was === "valid") have1.fill(0xFF);
	} else if (cont) throw new RangeError("codeplug settings area full");
	if (!area.every((x, i) => x === have[i])) have.set(area);
}

// Write entries into an image's bytes as the area (and its continuation), only where the bytes change. Refuses
// (returns false, writes nothing) over an area of a newer version. True when the sectors hold the entries afterwards
export function putArea(bytes, entries) {
	const state = decodeArea(bytes).state;
	if (state === "newer") return false;
	const have = bytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE);
	putSectors(bytes, encodeSectors(entries, state === "valid" ? have : null));
	return true;
}

// The keys an edit changes, written onto the area: vals is {name: value, or null for absent}, the names KEYS'. The
// area is left alone when every key already reads as asked, and refused when it is newer (false)
export function putKeys(bytes, vals) {
	const area = decodeArea(bytes);
	const todo = KEYS.filter((row) => row.name in vals && getKey(area.entries, row) !== vals[row.name]);
	const recs = RECORD_KEYS.filter((row) => row.name in vals && !sameRecord(getRecord(area.entries, row), vals[row.name]));
	if (!todo.length && !recs.length) return true;
	if (area.state === "newer") return false;
	// an invalid area starts a new one: nothing in it could be read (4)
	let entries = dedupe(area.entries);
	for (const row of todo) {
		const v = vals[row.name];
		entries = v == null ? deleteValue(entries, row.key) : setValue(entries, row.key, keyValue(row, v));
	}
	for (const row of recs) {
		const v = vals[row.name];
		entries = v == null ? deleteValue(entries, row.key) : setValue(entries, row.key, recordValue(v, getValue(entries, row.key)));
	}
	return putArea(bytes, entries);
}

const sameBytes = (a, b) => a === b || (a != null && b != null && a.length === b.length && a.every((x, i) => x === b[i]));

// The area a write to a radio sends (6, 7), put into file's bytes. base is the image the editor opened.
// - The radio's area is of a newer version: the radio's, as it is.
// - The edit didn't change the area from base, or the file's isn't valid: the radio's. A file without an area
//   (another tool's, 0xFF there) never erases the keys.
// - The edit changed it and the radio has a valid area: the radio's area with only the keys the edit changed, set or
//   removed. A key the radio's menu or debug link changed since the file was read keeps the radio's value.
// - The radio has no valid area, or no base is given (a file sent as it is): the file's.
// Throws RangeError when the radio's keys and the edit's don't fit together
export function areaForWrite(file, radio, base = null) {
	const both = (b) => b.subarray(KV_ADDR, KV_CONT + KV_SIZE);	// the area and the continuation, one after the other
	const f = decodeArea(file), r = decodeArea(radio);
	const edited = !base || !both(file).every((x, i) => x === both(base)[i]);
	if (r.state === "newer" || !edited || f.state !== "valid") {
		both(file).set(both(radio));
		return;
	}
	if (!base || r.state !== "valid") return;
	const was = decodeArea(base).entries;
	let entries = dedupe(r.entries);
	for (const key of new Set([...was, ...f.entries].map((e) => e.key))) {
		const now = getValue(f.entries, key);
		if (sameBytes(getValue(was, key), now)) continue;
		entries = now == null ? deleteValue(entries, key) : setValue(entries, key, now);
	}
	const out = radio.slice(KV_ADDR, KV_CONT + KV_SIZE);
	const img = new Uint8Array(KV_CONT + KV_SIZE);
	img.set(out, KV_ADDR);
	putSectors(img, encodeSectors(entries, radio.subarray(KV_ADDR, KV_ADDR + KV_SIZE)));
	both(file).set(both(img));
}

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 50): the radio's identity per mode, global or per zone. Kept in the settings area:
//   0x8050 uint, what is per zone: bits 0-3 the DMR, NXDN, P25, MDC ID; bit 4 the DMR alias, bit 5 the NXDN alias
//   0x8051 the DMR talker alias, printable ASCII, at most 16, no terminator; absent: none sent
//   0x8052 / 0x8053 / 0x8054 / 0x8055 each zone's DMR (u32) / NXDN (u16) / P25 (u32) / MDC (u16) ID, little endian,
//          in zone order, cut after the last zone with one; 0 = the global ID
//   0x8056 / 0x8057 each zone's DMR (16 bytes) / NXDN (14 bytes) alias, padded with NULs, the same order and cut
//   0x8058 the callsign the CW ID and APRS send, A-Z 0-9 and /, at most 10; absent: no CW ID, APRS has no callsign
// The global IDs stay where they were: the DMR ID (general.dmrId), the NXDN and P25 unit IDs (the modes' radio-wide
// records, modeSettings), the MDC ID (general.mdcId) and the NXDN alias (general.nxdnAlias, nxdnalias.js).
// In the model: general.identZone {dmrId, nxdnId, p25Id, mdcId, dmrAlias, nxdnAlias} (true: per zone),
// general.dmrAlias (a string, or null), and each zone's z.ident {dmrId, nxdnId, p25Id, mdcId, dmrAlias, nxdnAlias}
// (0 or "" = the global one)

import { decodeArea, getValue, setValue, deleteValue, dedupe, putArea } from "./kv.js";
import { NXDN_ALIAS_MAX } from "./nxdnalias.js";

export const KEY_IDENT_ZONE = 0x8050;
export const KEY_DMR_ALIAS = 0x8051;
export const DMR_ALIAS_MAX = 16;
export const KEY_CALLSIGN = 0x8058;
export const CALLSIGN_MAX = 10;
// A callsign as typed: letters upper case, digits and /, nothing else (the CW ID and APRS send it)
export const callsignOk = (s) => s.length <= CALLSIGN_MAX && /^[A-Z0-9/]*$/.test(s);

// The modes, in the scope key's bit order, with each one's per-zone key, width and ID range
export const IDENT_IDS = [
	{ mode: "dmr", key: 0x8052, width: 4, min: 1, max: 16776415 },
	{ mode: "nxdn", key: 0x8053, width: 2, min: 1, max: 65519 },
	{ mode: "p25", key: 0x8054, width: 4, min: 1, max: 0xFFFFFE },
	{ mode: "mdc", key: 0x8055, width: 2, min: 1, max: 0xFFFF },
];
export const IDENT_ALIASES = [
	{ mode: "dmr", key: 0x8056, width: DMR_ALIAS_MAX, bit: 4 },
	{ mode: "nxdn", key: 0x8057, width: NXDN_ALIAS_MAX, bit: 5 },
];

// An ID as typed: decimal or hexadecimal by the form chosen (0x or a trailing h is hexadecimal either way); empty is 0
export function parseIdentId(v, fmt, min, max) {
	const s = v.trim();
	if (s === "") return { value: 0 };
	let n = NaN;
	const hx = s.match(/^(?:0x)?([0-9a-f]+)h?$/i);
	if (/^0x/i.test(s) || /h$/i.test(s) || fmt === "hex") n = hx ? parseInt(hx[1], 16) : NaN;
	else if (/^\d+$/.test(s)) n = Number(s);
	return Number.isInteger(n) && n >= min && n <= max ? { value: n } : { error: null, min, max };
}
export const showIdentId = (n, fmt, digits) => (!n ? "" : fmt === "hex" ? n.toString(16).toUpperCase().padStart(digits, "0") : String(n));

// What a radio can send: printable ASCII only
export const identAliasOk = (s, max) => s.length <= max && /^[\x20-\x7E]*$/.test(s);

const SCOPE_KEYS = ["dmrId", "nxdnId", "p25Id", "mdcId", "dmrAlias", "nxdnAlias"];
export const emptyIdent = () => ({ dmrId: 0, nxdnId: 0, p25Id: 0, mdcId: 0, dmrAlias: "", nxdnAlias: "" });

const text = (v) => {
	let s = "";
	for (const x of v) {
		if (x === 0) break;
		s += x >= 0x20 && x <= 0x7E ? String.fromCharCode(x) : " ";
	}
	return s;
};

export function decodeIdent(m, b) {
	const entries = decodeArea(b).entries;
	const sv = getValue(entries, KEY_IDENT_ZONE);
	let scope = 0;
	if (sv) for (let i = sv.length - 1; i >= 0; i--) scope = scope * 256 + sv[i];
	const identZone = Object.fromEntries(SCOPE_KEYS.map((k, i) => [k, !!(scope & (1 << i))]));
	const da = getValue(entries, KEY_DMR_ALIAS);
	const cs = getValue(entries, KEY_CALLSIGN);
	m.general = { ...m.general, identZone, dmrAlias: da && da.length ? text(da.subarray(0, DMR_ALIAS_MAX)) : null,
		callsign: cs && cs.length ? text(cs.subarray(0, CALLSIGN_MAX)).trim().toUpperCase() : "" };
	const zones = m.zones || [];
	for (const z of zones) z.ident = emptyIdent();
	for (const d of IDENT_IDS) {
		const v = getValue(entries, d.key);
		if (!v) continue;
		zones.forEach((z, i) => {
			const at = i * d.width;
			let id = 0;
			for (let k = d.width - 1; k >= 0; k--) id = id * 256 + (at + k < v.length ? v[at + k] : 0);
			z.ident[d.mode + "Id"] = id;
		});
	}
	for (const d of IDENT_ALIASES) {
		const v = getValue(entries, d.key);
		if (!v) continue;
		zones.forEach((z, i) => {
			const at = i * d.width;
			if (at < v.length) z.ident[d.mode + "Alias"] = text(v.subarray(at, at + d.width));
		});
	}
}

// The zones as the radio has them (model.js writes the first LIMITS.zones in model order)
export function encodeIdent(m, b, zoneMax) {
	const area = decodeArea(b);
	if (area.state === "newer") return;
	const g = m.general || {};
	const zones = (m.zones || []).slice(0, zoneMax);
	let entries = area.entries, changed = false;
	// the area is rewritten only when a value changes, so an unedited codeplug keeps its bytes
	const put = (key, want) => {
		const have = getValue(entries, key);
		if ((have == null && want == null) || (have && want && have.length === want.length && have.every((x, j) => x === want[j]))) return;
		if (!changed) entries = dedupe(entries);
		changed = true;
		entries = want == null ? deleteValue(entries, key) : setValue(entries, key, want);
	};
	const scope = SCOPE_KEYS.reduce((s, k, i) => s | (g.identZone?.[k] ? 1 << i : 0), 0);
	put(KEY_IDENT_ZONE, scope ? Uint8Array.of(scope) : null);
	const da = (g.dmrAlias ?? "").slice(0, DMR_ALIAS_MAX);
	put(KEY_DMR_ALIAS, da && identAliasOk(da, DMR_ALIAS_MAX) ? Uint8Array.from(da, (ch) => ch.charCodeAt(0)) : null);
	const cs = (g.callsign ?? "").trim().toUpperCase();
	put(KEY_CALLSIGN, cs && callsignOk(cs) ? Uint8Array.from(cs, (ch) => ch.charCodeAt(0)) : null);
	// a zone's values are kept whether or not the scope is on, so turning it off and on again loses nothing
	for (const d of IDENT_IDS) {
		const ids = zones.map((z) => {
			const id = z.ident?.[d.mode + "Id"] || 0;
			return id >= d.min && id <= d.max ? id : 0;
		});
		const n = ids.reduce((last, id, i) => (id ? i + 1 : last), 0);
		const v = new Uint8Array(n * d.width);
		for (let i = 0; i < n; i++) for (let k = 0; k < d.width; k++) v[i * d.width + k] = Math.floor(ids[i] / 256 ** k) & 0xFF;
		put(d.key, n ? v : null);
	}
	for (const d of IDENT_ALIASES) {
		const as = zones.map((z) => {
			const s = (z.ident?.[d.mode + "Alias"] || "").slice(0, d.width);
			return identAliasOk(s, d.width) ? s : "";
		});
		const n = as.reduce((last, s, i) => (s ? i + 1 : last), 0);
		const v = new Uint8Array(n * d.width);
		as.slice(0, n).forEach((s, i) => { for (let k = 0; k < s.length; k++) v[i * d.width + k] = s.charCodeAt(k); });
		put(d.key, n ? v : null);
	}
	if (changed) putArea(b, entries);
}

// The Problems tab's checks: a per-zone ID out of range, an alias the radio can't send
export function validateIdent(m, err) {
	for (const z of m.zones || []) {
		for (const d of IDENT_IDS) {
			const id = z.ident?.[d.mode + "Id"] || 0;
			if (id && (id < d.min || id > d.max)) err("zones", z, d.mode + "Id", "ident_range", { min: d.min, max: d.max });
		}
		for (const d of IDENT_ALIASES) {
			const s = z.ident?.[d.mode + "Alias"] || "";
			if (s && !identAliasOk(s, d.width)) err("zones", z, d.mode + "Alias", "ident_alias", { max: d.width });
		}
	}
}

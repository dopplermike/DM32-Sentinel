// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// What the codeplug editor shows for each kind of record: table columns, the full form of a record, and the
// membership editor for zones and RX group lists. Setters parse what was typed and return an error text, or
// nothing when the value was taken.

import { h, button } from "../flasher/dom.js";
import { parseFreq, parseTone, mhz, TONES } from "../codeplug/fields.js";
import { LIMITS } from "../codeplug/records.js";
import { refNumber, listenBand, followListen } from "../codeplug/model.js";
import { keyValid } from "../codeplug/kv.js";
import { kindRow, kindName, offeredKinds } from "../codeplug/modes.js";
import { setKind } from "../codeplug/channelmodes.js";
import { ALLOWED, dmrDirect, dmrTierKey } from "../codeplug/kpg.js";
import { specField } from "./modefields.js";
import { pagerCodes, PAGER_CODES_PER_CHANNEL } from "../codeplug/pagers.js";
import { combo, comboText } from "./combo.js";

// --- Parsers shared by the columns and the forms ---

const name = (max) => (t) => (r, k, v) => {
	v = String(v ?? "").trim();
	if (!v) return t("editor.err.no_name");
	if (v.length > max) return t("editor.err.too_long", { max });
	r[k] = v;
};

const int = (lo, hi) => (t) => (r, k, v) => {
	const n = Number(String(v).trim());
	if (!Number.isInteger(n) || n < lo || n > hi) return t("editor.err.range", { min: lo, max: hi });
	r[k] = n;
};

const freq = (t) => (r, k, v) => {
	const hz = parseFreq(v);
	if (hz === null) return t("editor.err.bad_freq");
	r[k] = hz;
};

// A TX frequency typed in a receive-only band is refused, and the channel keeps its TX frequency and RX Only. TX on an
// RX in such a band (TX follows RX there) and a TX frequency left unchanged (an import) are taken
const txFreq = (t) => (r, k, v) => {
	const hz = parseFreq(v);
	if (hz === null) return t("editor.err.bad_freq");
	if (listenBand(hz) && !listenBand(r.rxHz) && hz !== r[k]) return t("editor.err.tx_listen", { mhz: mhz(hz) });
	r[k] = hz;
};

// An RX frequency in a receive-only band (model.js listenBand) makes the channel RX only, with TX on RX (followListen)
const rxFreq = (t) => (r, k, v) => {
	// W2WFP (w2wfp.md 47): broadcast stations are the radio's FM radio, not channels
	if (listenBand(parseFreq(v)) === "bcast") return t("editor.err.bcast", { mhz: mhz(parseFreq(v)) });
	const err = freq(t)(r, k, v);
	if (!err) followListen(r);
	return err;
};
const listening = (value) => !!listenBand(parseFreq(value("rxHz")));
// The form's transmit fields (TX frequency, TX tone, power, VOX, tone burst) don't apply while RX Only is ticked, or implied by the band
const noTx = (w, value, checked) => listening(value) || checked("rxOnly");

// The mode as the radio shows it: an FM channel in the air band is received in AM
// A channel of a kind (channel-modes.md): the kind's short name
// a kind's full name, or its short one where the text is missing
const kindText = (id, t) => {
	const key = `editor.mode_name.${kindRow(id)?.token}`, s = kindRow(id) ? t(key) : key;
	return s === key ? kindName(id) : s;
};
const modeText = (r, t) => (r.kind ? kindText(r.kind, t) : r.mode === "dmr" ? t(dmrTierKey(r)) : listenBand(r.rxHz) ? t(`editor.mode.${listenBand(r.rxHz)}`) : "FM");

// A channel's Mode, in its form and in the table: FM, DMR and the kinds offered (modes.js), the channel's own kind too.
// The value is "fm", "dmr" or "k<kind>"
function modeColumn(m, t, features) {
	const kinds = offeredKinds(m, features);
	return {
		options: (r) => {
			const out = [["fm", "FM"], ["dmr", "DMR"], ...kinds.map((k) => [`k${k.id}`, kindText(k.id, t)])];
			if (r?.kind && !kinds.some((k) => k.id === r.kind)) out.push([`k${r.kind}`, kindText(r.kind, t)]);
			// W2WFP: a channel of a system takes that system's modes only (and keeps the one it has)
			const allow = ALLOWED[m.w2systems?.[r?.w2sys]?.proto];
			if (allow) return out.filter(([v]) => allow.includes(v) || v === (r.kind ? `k${r.kind}` : r.mode));
			return out;
		},
		get: (r) => (r.kind ? `k${r.kind}` : r.mode),
		set: (r, v) => {
			if (v === (r.kind ? `k${r.kind}` : r.mode)) return;
			if (v.startsWith("k")) setKind(m, r, Number(v.slice(1)));
			else setKind(m, r, 0, v);
		},
	};
}
const kindMod = (r) => (r.kind ? kindRow(r.kind)?.module ?? null : null);
// A channel of a kind keeps the record's fields its module lists (a talk target, a unit ID); the rest of FM and DMR
// stays as stored and is not shown
const recordField = (r, key) => !r.kind || !!kindMod(r)?.recordFields?.includes(key);
// Frequencies of its own: a trunked kind's are its system's
const ownFreqs = (r) => !r.kind || kindMod(r)?.ownFreqs !== false;
// Receive only: for a channel of a kind, its tag's transmit allowed turned round (the record is receive only)
const rxOnlyGet = (r) => (r.kind ? !r.tagTx : r.rxOnly);
// The TX timeouts the record can hold: the radio's default, then 15 s steps to 3825 s (the imports round up to them)
export function totOptions(t) {
	const out = [[0, t("editor.tot.default")]];
	for (let s = 15; s <= 3825; s += 15) out.push([s, s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} (${s} s)`]);
	return out;
}

// no return value: a grid column's set returns an error text, and the assigned true would read as one
const rxOnlySet = (r, v) => {
	if (r.kind) r.tagTx = !v;
	else r.rxOnly = !!v;
};

const tone = (t) => (r, k, v) => {
	const s = parseTone(v);
	if (s === null) return t("editor.err.bad_tone");
	r[k] = s;
};

const dmrId = (t) => (r, k, v) => {
	const s = String(v ?? "").trim();
	if (s === "" || s === "0") {
		r[k] = 0;
		return;
	}
	const n = Number(s);
	if (!Number.isInteger(n) || n < 1 || n > 0xFFFFFF) return t("editor.err.id_range");
	r[k] = n;
};

// A settings area key that is a number (kv.js KEYS: a uint, int, enum or id row; codeplug-settings.md 3) as typed on
// the Radio tab: {value} or {error}. Empty is an absent key (null: the radio keeps its own setting); for an ID, 0
// turns the setting off
export function parseAreaKey(row, v, t) {
	const s = String(v ?? "").trim();
	if (s === "") return { value: null };
	const n = Number(s);
	return keyValid(row, n) ? { value: n } : { error: t("editor.err.range", { min: row.min, max: row.max }) };
}

// W2WFP (docs/spec/mdc1200.md 2): an MDC-1200 unit ID is one 16 bit number. It is shown and typed as the four
// hexadecimal digits a Motorola's or a Kenwood's CPS lists (a Kenwood's 2216 is 0x2216 on the air and reads back as
// 2216), or, with the MDC-1200 page's tick box set, as the decimal number those digits make (0x2216 is 8726). The
// codeplug holds the same number either way. Empty is 0: no ID
export const mdcView = { decimal: false };
export const mdcIdText = (v) => (v ? v.toString(16).toUpperCase().padStart(4, "0") : "");
export const mdcIdShow = (v) => (v ? (mdcView.decimal ? String(v) : mdcIdText(v)) : "");
export const mdcIdParse = (s) => {
	const t = String(s ?? "").trim();
	if (t === "") return { value: 0 };
	return /^[0-9A-Fa-f]{1,4}$/.test(t) ? { value: parseInt(t, 16) } : { error: "editor.err.mdc_id" };
};
// A typed ID as the view shows it: hexadecimal digits, or a decimal number 0-65535
export const mdcIdInput = (s) => {
	const t = String(s ?? "").trim();
	if (t === "") return { value: 0 };
	if (!mdcView.decimal) return mdcIdParse(t);
	return /^\d{1,5}$/.test(t) && Number(t) <= 0xFFFF ? { value: Number(t) } : { error: "editor.err.mdc_id_dec" };
};
export const mdcOptions = (t) => [[0, t("editor.mdc.off")], [1, t("editor.mdc.press")], [2, t("editor.mdc.release")], [3, t("editor.mdc.both")]];

// The Radio tab's MDC ID (app.js) and the MDC-1200 section's: the four hexadecimal digits, and empty for none. One ID for
// the whole radio: every FM channel whose setting sends a burst carries it
export const mdcArea = (t) => (v) => {
	const p = mdcIdInput(v);
	if (p.error) return { error: t(p.error) };
	return { value: p.value === 0 ? null : p.value };
};
export const mdcAreaText = (v) => (v == null ? "" : mdcIdShow(v));

const pick = (r, k, v) => {
	r[k] = v;
};

const bool = (r, k, v) => {
	r[k] = !!v;
};

export const toneText = (v, t) => v || t("editor.none");

// W2WFP (docs/spec/w2wfp.md 39): a DMR channel's timeslot, 1, 2 or Auto. Auto keeps the slot the radio learned (tsAuto
// 2 TS1, 3 TS2, 1 none yet) and shows it; a fixed slot ends Auto
const tsGet = (r) => (r.tsAuto ? "auto" : r.timeslot);
const tsSet = (r, v) => {
	if (v === "auto") {
		if (!r.tsAuto) r.tsAuto = 1;
	} else {
		r.tsAuto = 0;
		r.timeslot = Number(v) === 2 ? 2 : 1;
	}
};
const tsAutoLabel = (r, t) => (r?.tsAuto >= 2 ? t("editor.ts.auto_on", { ts: r.tsAuto - 1 }) : t("editor.ts.auto"));
const tsOptions = (r, t) => [[1, "1"], [2, "2"], ["auto", tsAutoLabel(r, t)]];

// The tone fields' searchable list (combo.js): every CTCSS tone and DCS code, and any other tone typed
export const toneCombo = (t) => () => ({
	values: TONES, accept: parseTone, none: t("editor.none"),
	use: (v) => t("editor.tone.use", { tone: v || t("editor.none") }), noMatch: t("editor.tone.no_match"),
});

// W2WFP: the DM-32UV's three levels, L (1 W), M (2.5 W) and H (5 W), stored as the scale's Low, Mid and High bytes (3, 6,
// 9). The radio spreads the 10-step byte over its three levels (codeplug.c power_spread), so another byte a codeplug
// holds (from another CPS, or saved under the five levels before) is listed as the level the radio gives it, kept as it is
export const POWER_LEVEL_BYTES = [3, 6, 9];
export const powerLevelOf = (n) => Math.round((Math.min(Math.max(n, 1), 10) - 1) * 2 / 9);	// 0 L, 1 M, 2 H
export function powerOptions(t, current = null) {
	const name = (lvl) => t(`editor.power.lvl${lvl}`);
	const opts = [[0, t("editor.power.default")], ...POWER_LEVEL_BYTES.map((n, i) => [n, name(i)])];
	if (typeof current === "number" && current > 0 && !POWER_LEVEL_BYTES.includes(current)) opts.push([current, name(powerLevelOf(current))]);
	return opts;
}

function refOptions(list, t, label = (x) => x.name) {
	return [[null, t("editor.none")], ...list.map((x) => [x, label(x)])];
}

const refLabel = (v, t) => (v == null ? "" : typeof v === "number" ? t("editor.missing", { n: v }) : v.name);

// W2WFP (docs/spec/w2wfp.md 37.4): the TX Contact list a channel offers. Contacts of the channel's own mode (a DMR
// channel's DMR and any-mode ones, a P25 or NXDN personality's own) and of its own trunked system (none for a
// conventional channel); of those, when talkgroup groups serve the channel's Mode/Channel system, only theirs. A Mixed
// system so offers each channel its own mode's groups. The channel's contact stays listed, and the last entry, Show
// all, lists every contact
export const SHOW_ALL = Object.freeze({ showAll: true });
let gridAll = false;	// Show all picked in the grid: every contact from then on (a form keeps its own)
export function contactOptions(m, r, t, all = false) {
	const cmode = r.kind === 4 ? "nxdn" : r.kind === 2 || r.kind === 3 ? "p25" : "dmr";
	// the contacts' own systems that fit: a trunked channel's system; an NXDN conventional channel's system or none
	const trunks = r.kind === 1 || r.kind === 3 ? [r.system ?? null] : r.kind === 4 ? [null, r.system ?? null] : [null];
	let list = m.contacts.filter((c) => ["any", cmode].includes(c.mode ?? "any") && trunks.includes(c.trunk ?? null));
	const sys = r.w2sys >= 0 ? (m.w2systems ?? [])[r.w2sys] : null;
	const groups = sys ? (m.folders ?? []).filter((f) => f.kind === "tg" && (f.systems ?? []).includes(sys)) : [];
	if (groups.length) list = list.filter((c) => groups.includes(c.folder));
	if (all || list.length >= m.contacts.length) return refOptions(m.contacts, t);
	if (r.contact && typeof r.contact === "object" && !list.includes(r.contact)) list = [...list, r.contact];
	return [...refOptions(list, t), [SHOW_ALL, t("editor.contact.show_all", { n: m.contacts.length })]];
}

// --- Columns per table ---

// The columns Bulk Edit can set: every editable one but the name and number, which must differ per record. None on a
// table whose members are edited in its own dialog (zones, RX lists): Bulk Edit isn't offered there
export const bulkColumns = (table, m, t, opts) => columns(table, m, t, opts).filter((c) => c.readOnly !== true && c.key !== "name" && c.key !== "number");

export function columns(table, m, t, { features = null } = {}) {
	const col = (key, label, type, parse, extra = {}) => ({
		key, label: t(label), type,
		get: (r) => r[key],
		set: parse ? (r, v) => parse(r, key, v) : undefined,
		readOnly: !parse,
		...extra,
	});
	// a column of one mode only: blank and locked on a channel of the other mode (its value is kept), and on a
	// channel of a kind that doesn't use the record's field
	const only = (mode, c) => {
		const format = c.format;
		const off = (r) => r.mode !== mode || !recordField(r, c.key);
		return { ...c, readOnly: off, format: (v, r) => (off(r) ? "" : format ? format(v, r) : c.type === "select" ? c.options(r).find(([k]) => k === v)?.[1] ?? "" : v) };
	};
	const own = (c) => ({ ...c, readOnly: (r) => !ownFreqs(r) });
	// a transmit field on an RX only channel: blank, grayed and locked like a field that doesn't apply (the value is
	// kept, and shows again when RX Only is cleared). A TX frequency in a receive-only band (an import) is what made
	// the channel RX only (followListen): that cell stays shown and open, so the frequency can be corrected
	const tx = (c) => {
		const ro = c.readOnly, format = c.format;
		const off = (r) => !!rxOnlyGet(r) && !(c.key === "txHz" && !listenBand(r.rxHz) && listenBand(r.txHz));
		return {
			...c, readOnly: (r) => off(r) || (typeof ro === "function" ? ro(r) : !!ro),
			format: (v, r) => (off(r) ? "" : format ? format(v, r) : c.type === "select" ? c.options(r).find(([k]) => k === v)?.[1] ?? "" : v),
		};
	};
	const num = { key: "number", label: "#", type: "number", get: (r) => r.number, readOnly: true, width: "3.5rem", format: (v) => v ?? "–" };
	switch (table) {
	case "channels":
		return [
			num,
			col("name", "editor.col.name", "text", name(LIMITS.name)(t)),
			{ ...col("mode", "editor.col.mode", "select", pick), ...modeColumn(m, t, features), readOnly: false, format: (v, r) => modeText(r, t) },
			own(col("rxHz", "editor.col.rx", "text", (r, k, v) => {
				// a simplex channel stays simplex: TX follows RX when they were the same
				const was = r.rxHz;
				const err = rxFreq(t)(r, k, v);
				if (!err && r.txHz === was) r.txHz = r.rxHz;
				return err;
			}, { format: mhz, numeric: true })),
			tx(own(col("txHz", "editor.col.tx", "text", txFreq(t), { format: mhz, numeric: true }))),
			tx(col("power", "editor.col.power", "select", pick, { options: (r) => powerOptions(t, r?.power) })),
			only("fm", col("bw", "editor.col.bw", "select", pick, { options: () => [[12.5, "12.5 N"], [25, "25 W"]] })),
			only("fm", col("rxTone", "editor.col.rx_tone", "text", tone(t), { format: (v) => toneText(v, t), editValue: (v) => v, combo: toneCombo(t) })),
			tx(only("fm", col("txTone", "editor.col.tx_tone", "text", tone(t), { format: (v) => toneText(v, t), editValue: (v) => v, combo: toneCombo(t) }))),
			// W2WFP (mdc1200.md 2): the channel's MDC-1200 setting; the ID its burst carries is the radio's one
			only("fm", col("mdc", "editor.col.mdc", "select", pick, { options: () => mdcOptions(t) })),
			only("dmr", col("colorCode", "editor.col.cc", "select", pick, { options: () => [...Array(16).keys()].map((n) => [n, String(n)]) })),
			only("dmr", col("timeslot", "editor.col.ts", "select", (r, k, v) => tsSet(r, v), { options: (r) => tsOptions(r, t), get: tsGet })),
			only("dmr", col("contact", "editor.col.contact", "select", (r, k, v) => {
				if (v === SHOW_ALL) gridAll = true;	// the cell again lists every contact
				else r[k] = v;
			}, { options: (r) => contactOptions(m, r, t, gridAll), format: (v) => refLabel(v, t), sortValue: (r) => refLabel(r.contact, t) })),
			// W2WFP (w2wfp.md 9): a Group ID scan channel hears every group, so it has no list to choose
			((c) => ({ ...c, readOnly: (r) => c.readOnly(r) || !!r.groupScan }))(only("dmr", col("rxList", "editor.col.rx_list", "select", pick,
				{ options: () => refOptions(m.rxLists, t), format: (v) => refLabel(v, t), sortValue: (r) => refLabel(r.rxList, t) }))),
			only("dmr", col("groupScan", "editor.col.group_scan", "bool", bool)),
			{ ...col("rxOnly", "editor.col.rx_only", "bool", bool), get: rxOnlyGet, set: (r, v) => rxOnlySet(r, v) },
			col("zoneSkip", "editor.col.zone_skip", "bool", bool),
			// W2WFP P2.1: the zones a channel is in, read only; a channel in none is marked, so it isn't lost
			{ key: "inZones", label: t("editor.col.zones"), type: "text", readOnly: true,
				get: (r) => m.zones.filter((z) => z.channels.includes(r)).map((z) => z.name).join(", ") || t("editor.allch.no_zone") },
		];
	case "zones":
		return [
			col("name", "editor.col.name", "text", name(LIMITS.name)(t)),
			{ key: "count", label: t("editor.col.channels"), type: "number", readOnly: true, get: (r) => r.channels.length, width: "7rem" },
			{ key: "list", label: t("editor.col.members"), type: "text", readOnly: true, get: (r) => r.channels.map((c) => refLabel(c, t)).join(", ") },
		];
	case "contacts":
		return [
			num,
			col("name", "editor.col.name", "text", name(LIMITS.name)(t)),
			col("id", "editor.col.id", "text", int(1, 0xFFFFFF)(t), { numeric: true, readOnly: false }),
			col("type", "editor.col.call_type", "select", pick, { options: () => [["group", t("editor.call.group")], ["private", t("editor.call.private")], ["all", t("editor.call.all")]] }),
			col("timeslot", "editor.col.ts_override", "select", pick, { options: () => [[0, t("editor.none")], [1, "1"], [2, "2"]] }),
			// W2WFP (w2wfp.md 20): the mode the contact names calls in; the filter box finds a mode's contacts
			// W2WFP (mdc1200.md 2): this is the raw contact table, so an MDC unit still reads as one here; it is made in the
			// Contacts tab's MDC-1200 section, not offered among the modes a new contact is given in the tree
			{ ...col("mode", "editor.col.contact_mode", "select", pick, { options: () => [["any", t("editor.w2c.any")], ["dmr", "DMR"], ["nxdn", "NXDN"], ["p25", "P25"], ["mdc", "MDC 1200"]] }),
				get: (r) => r.mode ?? "any" },
			// W2WFP (w2wfp.md 28): the trunked system whose calls the contact names; none: conventional calls
			{ ...col("trunk", "editor.col.contact_trunk", "select", (r, k, v) => { if (v) r.trunk = v; else delete r.trunk; },
				{ options: () => [[null, t("editor.w2c.conventional")], ...(m.w2systems ?? []).filter((s) => s.trunk && m.systems.includes(s.trunk)).map((s) => [s.trunk, s.name])] }),
				get: (r) => r.trunk ?? null },
		];
	case "rxLists":
		return [
			num,
			col("name", "editor.col.name", "text", name(LIMITS.name)(t)),
			{ key: "count", label: t("editor.col.contacts"), type: "number", readOnly: true, get: (r) => r.contacts.length, width: "7rem" },
			{ key: "list", label: t("editor.col.members"), type: "text", readOnly: true, get: (r) => r.contacts.map((c) => refLabel(c, t)).join(", ") },
		];
	case "dtmfContacts":
		return [
			num,
			col("name", "editor.col.name", "text", name(LIMITS.name)(t)),
			col("code", "editor.col.dtmf_code", "text", (r, k, v) => {
				v = String(v ?? "").trim().toUpperCase();
				if (!/^[0-9A-D*#]{1,16}$/.test(v)) return t("editor.err.bad_dtmf");
				r[k] = v;
			}),
		];
	case "aprs":
		return [
			num,
			col("name", "editor.col.name", "text", name(LIMITS.aprsName)(t)),
			col("ssid", "editor.col.ssid", "select", pick, { options: () => [...Array(16).keys()].map((n) => [n, String(n)]) }),
			col("path1", "editor.col.path1", "text", (r, k, v) => setPath(r, k, v, t)),
			col("path2", "editor.col.path2", "text", (r, k, v) => setPath(r, k, v, t)),
			col("comment", "editor.col.comment", "text", (r, k, v) => {
				v = String(v ?? "");
				if (v.length > LIMITS.aprsComment) return t("editor.err.too_long", { max: LIMITS.aprsComment });
				r[k] = v;
			}),
			col("txHz", "editor.col.aprs_freq", "text", (r, k, v) => {
				if (!String(v ?? "").trim()) {
					r[k] = 0;
					return;
				}
				return freq(t)(r, k, v);
			}, { format: (v) => (v ? mhz(v) : t("editor.aprs.radio_freq")), numeric: true }),
		];
	}
	return [];
}

function setPath(r, k, v, t) {
	v = String(v ?? "").trim().toUpperCase();
	if (v && !/^[A-Z0-9]{1,6}(-([0-9]|1[0-5]))?$/.test(v)) return t("editor.err.bad_path");
	r[k] = v;
}

// --- The full form of a record ---

// SFR byte A (open-firmware-cps.md 7.3.3): role bits 0-2, framing 3-4, inbound slot 5, hang time 6-7; byte B: bit 7
// outbound color code set, bits 0-3 the color code
const sfrField = (key, shift, mask, byte = "sfrA") => ({
	get: (r) => (r[byte] >> shift) & mask,
	set: (r, v) => {
		r[byte] = (r[byte] & ~(mask << shift)) | ((Number(v) & mask) << shift);
	},
	key,
});

// The channels a fallback may name (channel-modes.md 7.3): plain ones, but the record being edited (self, or the
// form's copy of it); the current one stays listed when it isn't one of them
export function fallbackOptions(m, t, current, self = null, none = t("editor.modes.fallback_system")) {
	const list = m.channels.filter((c) => !c.kind && c !== self && !(self?.number && c.number === self.number)).sort((a, b) => a.number - b.number);
	const out = [[null, none], ...list.map((c) => [c, `${c.number} · ${c.name}`])];
	if (current != null && !list.includes(current)) out.push([current, typeof current === "number" ? t("editor.missing", { n: current }) : `${current.number} · ${current.name}`]);
	return out;
}

// The systems of a type a channel may name; a number as read stays listed
export function systemOptions(m, t, type, current, optional = false) {
	const out = (m.systems ?? []).filter((s) => s.type === type).sort((a, b) => a.number - b.number).map((s) => [s, s.name]);
	if (optional || current == null) out.unshift([null, t("editor.none")]);
	if (typeof current === "number") out.push([current, t("editor.missing", { n: current })]);
	return out;
}

// features: the connected radio's (null: none), which says the kinds a channel may be made
// W2WFP paging (paging.md 3.1): a channel's page codes, None, one name, or "n page codes", picked from the Paging
// tab's list in the members dialog every other list of records uses. The codes are held on the record copy the dialog
// is editing, so undo keeps its copies apart
function pagerField(m, t) {
	const picked = new WeakMap();	// the record copy, and the codes picked for it
	const name = (i) => (m.pagers ?? [])[i]?.name || t("editor.paging.pager_n", { n: i + 1 });
	return {
		type: "custom", key: "pagers",
		render: (r) => {
			const codes = pagerCodes(r).slice(0, PAGER_CODES_PER_CHANNEL);
			picked.set(r, codes);
			const btn = h("button", { type: "button", class: "btn" });
			const show = () => {
				btn.textContent = !codes.length ? t("editor.paging.none")
					: codes.length === 1 ? name(codes[0]) : t("editor.paging.codes_n", { n: codes.length });
			};
			btn.addEventListener("click", () => membersDialog(t("editor.paging.codes_title"), codes,
				(m.pagers ?? []).map((_, i) => i), PAGER_CODES_PER_CHANNEL, t, name, (list) => {
					codes.splice(0, codes.length, ...list);
					show();
				}, { numeric: true }));
			show();
			return h("div", { class: "form-row" }, h("label", {}, t("editor.col.pager")), btn,
				h("span", { class: "small muted" }, t("editor.paging.codes_help")));
		},
		parse: (r) => {
			const codes = (picked.get(r) ?? []).slice(0, PAGER_CODES_PER_CHANNEL);
			if (codes.length) {
				r.pagers = codes;
				if (codes.length === 1) r.pager = codes[0];
				else delete r.pager;
			} else {
				delete r.pagers;
				delete r.pager;
			}
			return [];
		},
	};
}

export function channelForm(m, t, { features = null } = {}) {
	let formAll = false;	// Show all picked in the TX Contact list
	const sel = (key, label, options, extra = {}) => ({ key, label: t(label), type: "select", options, ...extra });
	const chk = (key, label) => ({ key, label: t(label), type: "bool" });
	const txt = (key, label, parse, format) => ({ key, label: t(label), type: "text", parse, format });
	// the FM and DMR parts show only for a channel of that mode; the other mode's values are kept as they are. A
	// channel of a kind shows the DMR record fields its module uses
	const fm = (f) => ({ ...f, show: (r) => r.mode === "fm" && !r.kind });
	const dmr = (f) => ({ ...f, show: (r) => r.mode === "dmr" && recordField(r, f.key) && (!f.show || f.show(r)) });
	const sfr = (f, label, options) => dmr({ ...sfrField(...f), label: t(label), type: "select", options, show: (r) => r.sfr && !r.kind });
	const kinds = offeredKinds(m, features);
	const mode = modeColumn(m, t, features);
	const kindFields = [];
	for (const k of kinds) {
		const mod = k.module, on = (r) => r.kind === k.id;
		const holder = { on, get: (r) => r.params, put: (r, key, v) => (r.params = { ...r.params, [key]: v }) };
		if (mod.systemType) kindFields.push({ ...sel("system", "editor.modes.system", (r) => systemOptions(m, t, mod.systemType, r.system, mod.optionalSystem)), key: `k${k.id}.system`, get: (r) => r.system, set: (r, v) => on(r) && (r.system = v), show: on });
		if (mod.txKeyOptions) kindFields.push(sel(`k${k.id}.txKeyId`, "editor.nxdn.tx_key", (r) => {
			const ids = mod.txKeyOptions(r);
			const current = r.params?.txKeyId;
			return [[null, t("editor.nxdn.tx_clear")], ...ids.map((id) => [id, String(id)]),
				...(current != null && !ids.includes(current) ? [[current, t("editor.missing", { n: current })]] : [])];
		}, {
			dynamicOptions: true, show: on,
			get: (r) => r.params?.txKeyId ?? null,
			set: (r, id) => {
				if (!on(r)) return;
				const params = { ...r.params };
				if (id == null) delete params.txKeyId;
				else params.txKeyId = id;
				r.params = params;
			},
			help: t("editor.nxdn.tx_key_help"),
		}));
		for (const flag of Object.keys(mod.flags ?? {})) kindFields.push({ ...chk(`k${k.id}.${flag}`, `editor.modes.flag.${flag}`), get: (r) => r[flag], set: (r, v) => on(r) && (r[flag] = !!v), show: on });
		if (mod.fallback) {
			kindFields.push({ ...sel(`k${k.id}.fallback`, "editor.modes.fallback", (r) => fallbackOptions(m, t, r.fallback, r)), get: (r) => r.fallback, set: (r, v) => on(r) && (r.fallback = v), show: (r) => on(r) && !r.noFallback });
		}
		for (const spec of mod.fields()) kindFields.push(specField(spec, t, holder, `k${k.id}`));
	}
	return [
		{ group: t("editor.form.basic") },
		txt("name", "editor.col.name", name(LIMITS.name)(t)),
		sel("mode", "editor.col.mode", mode.options, { get: mode.get, set: mode.set }),
		{ type: "note", key: "kindNote", text: (value, w) => (w?.kind && !ownFreqs(w) ? t("editor.modes.freqs_system") : "") },
		{ ...sel("power", "editor.col.power", (r) => powerOptions(t, r?.power)), disabled: noTx },
		// in a receive-only band TX follows RX, locked (rxFreq); RX Only locks TX where it is
		{ type: "pair", key: "freqs", show: ownFreqs, disabled: noTx,
			fields: [txt("rxHz", "editor.col.rx", rxFreq(t), mhz), { ...txt("txHz", "editor.col.tx", txFreq(t), mhz), disabled: noTx, follows: "rxHz", followsIf: listening }], buttons: [
			["→", t("editor.freq.rx_to_tx"), ([rx]) => [rx, rx]],
			["⇄", t("editor.freq.swap"), ([rx, tx]) => [tx, rx]],
			["←", t("editor.freq.tx_to_rx"), ([, tx]) => [tx, tx]],
		] },
		{ type: "note", key: "band", text: (value) => {
			const band = listenBand(parseFreq(value("rxHz")));
			return band ? t(`editor.band.${band}`) : "";
		} },
		sel("tot", "editor.col.tot", () => totOptions(t), { disabled: noTx }),
		// a receive-only band makes the channel RX only on save (rxFreq): the box shows it as the RX frequency is typed
		{ ...chk("rxOnly", "editor.col.rx_only"), implied: listening, get: rxOnlyGet, set: rxOnlySet },
		{ group: t("editor.form.mode_params"), show: (r) => !!r.kind },
		...kindFields,
		fm({ group: t("editor.form.analog") }),
		fm(sel("bw", "editor.col.bw", () => [[12.5, "Narrow (12.5 kHz)"], [25, "Wide (25 kHz)"]])),
		fm({ ...txt("rxTone", "editor.col.rx_tone", tone(t), (v) => v), combo: toneCombo(t) }),
		fm({ ...txt("txTone", "editor.col.tx_tone", tone(t), (v) => v), combo: toneCombo(t), disabled: noTx }),
		fm(sel("squelch", "editor.col.squelch", () => [[0, t("editor.squelch.default")], ...[...Array(21).keys()].map((n) => [n + 1, String(n + 1)])])),
		fm({ ...chk("vox", "editor.col.vox"), disabled: noTx }),
		fm({ ...chk("toneBurst", "editor.col.tone_burst"), disabled: noTx }),
		// W2WFP (mdc1200.md 2): MDC-1200 on this channel, when its data burst goes out, and the ID it carries (empty:
		// the radio's, on the Radio tab)
		// noTx reads the form's inputs (value, checked), so it is handed them as it is by the fields above
		fm(sel("mdc", "editor.col.mdc", () => mdcOptions(t), { disabled: noTx })),
		// W2WFP (mdc1200.md 2): one ID for the whole radio, set on the Radio tab
		fm({ type: "note", key: "mdcNote", text: (value, w) => (!w?.mdc ? "" : t("editor.mdc.radio_id")) }),
		dmr({ group: t("editor.form.digital") }),
		dmr(sel("colorCode", "editor.col.cc", () => [...Array(16).keys()].map((n) => [n, String(n)]))),
		dmr(sel("timeslot", "editor.col.ts", (r) => tsOptions(r, t), { get: tsGet, set: tsSet })),
		dmr(sel("contact", "editor.col.contact", (r) => contactOptions(m, r, t, formAll), {
			dynamicOptions: true,
			set: (r, v) => {
				if (v === SHOW_ALL) formAll = true;	// the list grows to every contact, the choice kept
				else r.contact = v;
			},
		})),
		dmr(sel("rxList", "editor.col.rx_list", () => refOptions(m.rxLists, t), { disabled: (w) => !!w.groupScan })),
		// W2WFP (w2wfp.md 9): Group ID scan: every group on this channel, with no MONITOR press (the RX group list is
		// then not the way in, so its picker goes)
		dmr(chk("groupScan", "editor.col.group_scan")),
		dmr({ type: "note", key: "groupScanNote", text: (value, w) => (w?.groupScan ? t("editor.col.group_scan_help") : "") }),
		// W2WFP: the channel's own ID, named for its mode (NXDN ID, P25 Unit ID), or the system's / radio's (0)
		dmr({ ...chk("w2useGlobal", "editor.w2.id_global"), key: "w2useGlobal", get: (r) => r.w2useGlobal ?? !r.dmrId,
			set: (r, v) => { r.w2useGlobal = !!v; if (v) r.dmrId = 0; }, show: (r) => recordField(r, "dmrId"),
			label: (w) => t(w.kind === 4 ? "editor.w2.id_global_nxdn" : w.kind === 2 || w.kind === 3 ? "editor.w2.id_global_p25" : "editor.w2.id_global") }),
		dmr({ ...txt("dmrId", "editor.col.channel_id", (r, k, v) => (r.w2useGlobal ? void (r[k] = 0) : dmrId(t)(r, k, v)), (v) => (v ? String(v) : "")),
			label: (w) => t(w.kind === 4 ? "editor.w2.id_nxdn" : w.kind === 2 || w.kind === 3 ? "editor.w2.id_p25" : "editor.col.channel_id"),
			disabled: (w) => !!(w.w2useGlobal ?? !w.dmrId) }),
		dmr({ ...chk("dmo", "editor.col.dmo"), help: t("editor.dmr.dmo_help") }),
		// DMR Tier I (direct) or Tier II (repeater), from the frequencies and Force Direct Mode as they are in the form.
		// It follows the dmo row above, so work.dmo is already the box's new value in sync().
		dmr({ type: "note", key: "dmrTierNote", text: (value, w) => {
			if (w.mode !== "dmr" || w.kind) return "";
			const c = { rxHz: parseFreq(value("rxHz")) ?? w.rxHz, txHz: parseFreq(value("txHz")) ?? w.txHz, dmo: !!w.dmo };
			return `${t(dmrTierKey(c))}: ${t(dmrDirect(c) ? "editor.dmr.tier1_help" : "editor.dmr.tier2_help")}`;
		} }),
		dmr(chk("acceptBadCrc", "editor.col.accept_bad_crc")),
		dmr(sel("aliasTs1", "editor.col.alias_ts1", () => aliasOptions(t))),
		dmr(sel("aliasTs2", "editor.col.alias_ts2", () => aliasOptions(t))),
		dmr(chk("noBeep", "editor.col.no_beep")),
		// W2WFP paging (paging.md 3): the page codes this channel answers, from the Paging tab's list, on every kind of
		// channel. The tones are decoded from the audio the channel plays: FM's receiver (paging.md 2.2), a digital
		// call's voice (2.1), a trunked talk group's calls (2.4). Up to ten of them are a page group (3.1)
		{ group: t("editor.tab.w2pager") },
		pagerField(m, t),
		{ group: t("editor.form.scan") },
		chk("zoneSkip", "editor.col.zone_skip"),
		chk("hideTg", "editor.col.hide_tg"),	// W2WFP: simple mode shows no talkgroup on this channel
		chk("allSkip", "editor.col.all_skip"),
		chk("noEco", "editor.col.no_eco"),
		// roaming hunts DMR repeaters by their own frequencies: a channel of a kind follows its system instead
		{ ...chk("roam", "editor.col.roam"), show: (r) => !r.kind },
		{ group: t("editor.form.location") },
		sel("aprs", "editor.col.aprs", () => refOptions(m.aprs, t)),
		chk("useLocation", "editor.col.use_location"),
		{ ...txt("lat", "editor.col.lat", coord(t, 90), (v) => v.toFixed(4)), show: (r) => r.useLocation },
		{ ...txt("lon", "editor.col.lon", coord(t, 180), (v) => v.toFixed(4)), show: (r) => r.useLocation },
		dmr({ group: t("editor.form.sfr") }),
		dmr(chk("sfr", "editor.col.sfr")),
		sfr(["role", 0, 7], "editor.sfr.role", () => [0, 1, 2, 3, 4].map((n) => [n, t(`editor.sfr.role${n}`)])),
		sfr(["framing", 3, 3], "editor.sfr.framing", () => [0, 1, 2, 3].map((n) => [n, t(`editor.sfr.framing${n}`)])),
		sfr(["inbound", 5, 1], "editor.sfr.inbound", () => [[0, "TS1"], [1, "TS2"]]),
		sfr(["hang", 6, 3], "editor.sfr.hang", () => [[0, "1 s"], [1, "2 s"], [2, "4 s"], [3, t("editor.none")]]),
		sfr(["ccSet", 7, 1, "sfrB"], "editor.sfr.cc_set", () => [[0, t("editor.sfr.cc_channel")], [1, t("editor.sfr.cc_own")]]),
		sfr(["cc", 0, 15, "sfrB"], "editor.sfr.cc", () => [...Array(16).keys()].map((n) => [n, String(n)])),
	];
}

const aliasOptions = (t) => [[0, t("editor.alias.off")], [1, "APRS"], [2, t("editor.alias.text")], [3, t("editor.alias.both")]];

const coord = (t, max) => (r, k, v) => {
	const n = Number(String(v).trim());
	if (!Number.isFinite(n) || Math.abs(n) > max) return t("editor.err.range", { min: -max, max });
	r[k] = n;
};

// A form in a dialog over a working copy of the record; Save hands the copy back
// opts.list: one field per line, for forms whose fields carry help text
export function formDialog(title, fields, record, t, onSave, opts = {}) {
	const work = { ...record };
	const errs = h("p", { class: "notice bad", hidden: true });
	const rows = [];
	const body = h("div", { class: opts.list ? "form-grid form-list" : "form-grid" });
	// One field: its label and input, kept in rows for sync() and save()
	const field = (f) => {
		const id = "f-" + f.key;
		const get = f.get || ((r) => r[f.key]);
		let input;
		if (f.type === "bool") {
			input = h("input", { type: "checkbox", id });
			input.checked = !!get(work);
		} else if (f.type === "select") {
			const opts = f.options(work);
			input = h("select", { id }, ...opts.map(([, label], i) => h("option", { value: String(i) }, label)));
			input.selectedIndex = Math.max(0, opts.findIndex(([v]) => v === get(work)));
			input._opts = opts;
		} else {
			const v = get(work);
			input = h("input", { type: "text", id, value: f.format ? f.format(v ?? "") : v ?? "", spellcheck: "false" });
		}
		const label = h("label", { for: id }, typeof f.label === "function" ? f.label(work) : f.label);
		const row = h("div", { class: "form-row" + (f.type === "bool" ? " form-check" : "") }, label, input, f.help ? h("span", { class: "small muted" }, f.help) : null);
		// a long list of usual values (the tones): a searchable list over the input, which keeps the value
		if (f.combo && input.tagName === "INPUT") combo(input, f.combo(work));
		rows.push({ f, input, row, label });
		return row;
	};
	// a group with collapsed set is a section the user opens: its rows stay hidden until then
	let section = null;
	for (const f of fields) {
		const n0 = rows.length;
		if (f.group) {
			let row;
			if (f.collapsed != null) {
				const sec = { open: !f.collapsed };
				const btn = h("button", { type: "button", class: "form-toggle", "aria-expanded": String(sec.open) }, f.group);
				btn.addEventListener("click", () => {
					sec.open = !sec.open;
					btn.setAttribute("aria-expanded", String(sec.open));
					sync();
				});
				row = h("h3", { class: "form-group" }, btn);
				section = sec;
			} else {
				row = h("h3", { class: "form-group" }, f.group);
				section = null;
			}
			rows.push({ f: { key: null, type: "group", show: f.show }, input: null, row });
			body.append(row);
			continue;
		} else if (f.type === "custom") {
			// a part the caller draws (a table of rows): f.render(work) gives its element, f.parse(work) its errors on save
			const row = f.render(work);
			rows.push({ f, input: null, row });
			body.append(row);
		} else if (f.type === "note") {
			// a line of text from the inputs as they are typed; f.notice (a .notice kind: "bad") draws it as a callout
			const row = h("p", { class: f.notice ? `form-note notice ${f.notice}` : "form-note small muted", hidden: true });
			rows.push({ f, input: null, row });
			body.append(row);
		} else if (f.type === "pair") {
			// two fields side by side with small buttons between them that act on both inputs
			const a = field(f.fields[0]), b = field(f.fields[1]);
			const [ia, ib] = rows.slice(-2).map((r) => r.input);
			const tools = f.buttons.map(([icon, name, fn]) => {
				const btn = h("button", { type: "button", class: "btn pair-btn", title: name, "aria-label": name, onclick: () => {
					const v = fn([ia.value, ib.value]);
					[ia.value, ib.value] = v;
					sync();
				} }, icon);
				return btn;
			});
			const mid = h("div", { class: "pair-tools" }, ...tools);
			const pair = h("div", { class: "form-pair" }, a, mid, b);
			rows.push({ f: { key: f.key, type: "pair", disabled: f.disabled, show: f.show }, input: null, row: pair, tools });
			body.append(pair);
		} else body.append(field(f));
		for (const r of rows.slice(n0)) r.section = section;
	}
	const byKey = (k) => rows.find((r) => r.f.key === k);
	// a row inside a closed section is hidden whatever its own show says
	const shut = (r) => r.section && !r.section.open;
	const value = (k) => byKey(k)?.input?.value;
	const checked = (k) => !!byKey(k)?.input?.checked;
	const sync = () => {
		for (const r of rows) if (r.section) r.row.hidden = false;
		for (const { f, input, row, label, tools } of rows) {
			if (f.type === "pair") {
				for (const b of tools) b.disabled = !!f.disabled?.(work, value, checked);
				if (f.show && row) row.hidden = !f.show(work, value);
				continue;
			}
			if (f.type === "group" || f.type === "custom") {
				// a custom part may redraw itself from the inputs as they are typed
				if (f.type === "custom") f.sync?.(work, value);
				if (f.show) row.hidden = !f.show(work, value);
				continue;
			}
			if (f.type === "note") {
				row.textContent = f.text(value, work);
				row.hidden = !row.textContent;
				continue;
			}
			if (f.type === "select") {
				if (f.dynamicOptions) {
					const current = input._opts[input.selectedIndex]?.[0];
					const options = f.options(work, value);
					if (options.length !== input._opts.length || options.some(([v, l], i) => v !== input._opts[i][0] || l !== input._opts[i][1])) {
						input.replaceChildren(...options.map(([, l], i) => h("option", { value: String(i) }, l)));
						// a choice the list no longer has (Show all) falls back to the record's value
						let k = options.findIndex(([v]) => v === current);
						if (k < 0) k = options.findIndex(([v]) => v === (f.get ? f.get(work) : work[f.key]));
						input.selectedIndex = Math.max(0, k);
						input._opts = options;
					}
				}
				const v = input._opts[input.selectedIndex]?.[0];
				f.set ? f.set(work, v) : (work[f.key] = v);
				// a choice that changes the list itself (Show all): the new list, the record's value kept in it
				if (f.dynamicOptions) {
					const options = f.options(work, value);
					if (options.length !== input._opts.length) {
						input.replaceChildren(...options.map(([, l], i) => h("option", { value: String(i) }, l)));
						const want = f.get ? f.get(work) : work[f.key];
						input.selectedIndex = Math.max(0, options.findIndex(([x]) => x === want));
						input._opts = options;
					}
				}
			}
			if (f.implied) {
				const on = f.implied(value);
				if (on) input.checked = true;
				input.disabled = on;
			}
			if (f.type === "bool") (f.set ? f.set(work, input.checked) : (work[f.key] = input.checked));
			if (f.show) row.hidden = !f.show(work, value);
			if (typeof f.label === "function") label.textContent = f.label(work);
			if (f.disabled) {
				input.disabled = f.disabled(work, value, checked);
				const ts = input.tomselect;
				if (ts && ts.isDisabled !== input.disabled) input.disabled ? ts.disable() : ts.enable();
				if (input.disabled && f.follows && (!f.followsIf || f.followsIf(value))) input.value = byKey(f.follows).input.value;
			}
		}
		for (const r of rows) if (shut(r)) r.row.hidden = true;
	};
	body.addEventListener("change", sync);
	body.addEventListener("input", sync);
	sync();
	const dlg = h("dialog", { class: "confirm editor-dialog" });
	const save = () => {
		const bad = [];
		for (const { f, input } of rows) {
			if (f.type === "custom") {
				if (!f.show || f.show(work, value)) bad.push(...(f.parse?.(work) ?? []));
				continue;
			}
			if (f.type === "bool" || f.type === "pair" || f.type === "group" || f.type === "note") continue;
			if (f.type === "select") {
				const v = input._opts[input.selectedIndex]?.[0];
				f.set ? f.set(work, v) : (work[f.key] = v);
				continue;
			}
			const text = f.combo ? comboText(input) : input.value;
			const err = f.parse ? f.parse(work, f.key, text) : ((work[f.key] = text), null);
			if (err) bad.push(`${typeof f.label === "function" ? f.label(work) : f.label}: ${err}`);
		}
		if (bad.length) {
			errs.hidden = false;
			errs.textContent = bad.join(" · ");
			return;
		}
		onSave(work);
		dlg.close();
	};
	dlg.append(h("h2", {}, title), body, errs, h("div", { class: "confirm-actions" },
		button(t("editor.cancel"), () => dlg.close()), button(t("editor.save_record"), save, { primary: true })));
	dlg.addEventListener("close", () => dlg.remove());
	document.body.append(dlg);
	dlg.showModal();
}

// --- Members of a zone or an RX group list ---

// opts.numeric: the members are plain numbers the label names (a pager's index), not records a number stands in for
export function membersDialog(title, members, pool, max, t, label, onSave, opts = {}) {
	let list = members.slice();
	const filter = h("input", { type: "search", placeholder: t("editor.filter"), "aria-label": t("editor.filter") });
	const avail = h("select", { multiple: true, size: 14, class: "members-list", "aria-label": t("editor.members.available") });
	const chosen = h("select", { multiple: true, size: 14, class: "members-list", "aria-label": t("editor.members.chosen") });
	const count = h("p", { class: "small muted" });
	const limit = h("p", { class: "small w2-err", hidden: true });
	const fill = () => {
		const f = filter.value.toLowerCase();
		const inList = new Set(list);
		avail.replaceChildren(...pool.filter((x) => !inList.has(x) && label(x).toLowerCase().includes(f))
			.map((x) => Object.assign(h("option", {}, label(x)), { _v: x })));
		chosen.replaceChildren(...list.map((x) => Object.assign(h("option", {}, typeof x === "number" && !opts.numeric ? t("editor.missing", { n: x }) : label(x)), { _v: x })));
		count.textContent = opts.countText ? opts.countText(list) : t("editor.members.count", { n: list.length, max });
	};
	const picked = (sel) => [...sel.selectedOptions].map((o) => o._v);
	const add = () => {
		const next = list.slice();
		let groups = opts.isGroup ? next.filter(opts.isGroup).length : 0;
		let over = false;
		for (const x of picked(avail)) {
			if (next.length >= max) break;
			if (opts.isGroup?.(x)) {
				if (groups >= opts.maxGroups) {
					over = true;
					continue;
				}
				groups++;
			}
			next.push(x);
		}
		list = next;
		fill();
		limit.hidden = !over;
		limit.textContent = over ? t("editor.members.group_full", { max: opts.maxGroups }) : "";
	};
	const del = () => {
		const p = new Set(picked(chosen));
		list = list.filter((x) => !p.has(x));
		fill();
	};
	const move = (d) => {
		const p = new Set(picked(chosen));
		const idx = list.map((x, i) => (p.has(x) ? i : -1)).filter((i) => i >= 0);
		if (!idx.length || (d < 0 && idx[0] === 0) || (d > 0 && idx[idx.length - 1] === list.length - 1)) return;
		for (const i of d < 0 ? idx : idx.reverse()) [list[i], list[i + d]] = [list[i + d], list[i]];
		fill();
		for (const o of chosen.options) o.selected = p.has(o._v);
	};
	filter.addEventListener("input", fill);
	avail.addEventListener("dblclick", add);
	chosen.addEventListener("dblclick", del);
	fill();
	const dlg = h("dialog", { class: "confirm editor-dialog" });
	dlg.append(h("h2", {}, title),
		h("div", { class: "members" },
			h("div", {}, h("h3", {}, t("editor.members.available")), filter, avail),
			h("div", { class: "members-actions" }, button(t("editor.members.add"), add), button(t("editor.members.remove"), del),
				button(t("editor.move_up"), () => move(-1)), button(t("editor.move_down"), () => move(1))),
			h("div", {}, h("h3", {}, t("editor.members.chosen")), chosen, count, limit)),
		h("div", { class: "confirm-actions" }, button(t("editor.cancel"), () => dlg.close()),
			button(t("editor.save_record"), () => {
				onSave(list);
				dlg.close();
			}, { primary: true })));
	dlg.addEventListener("close", () => dlg.remove());
	document.body.append(dlg);
	dlg.showModal();
}

export { refNumber, refLabel };

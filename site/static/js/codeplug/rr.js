// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 17): RadioReference tables into the codeplug. Two sources, the same rows:
//   - a table copied from a RadioReference page and pasted (the browser copies it as tab-separated lines; a section's
//     heading, "2m Ham", is a line of its own before the table's header row)
//   - a CSV file, the database's own download or a spreadsheet saved from a copy
// Conventional frequency tables (Frequency, Input, Tone, Tone In, Alpha Tag, Description, Mode, Tag) become channels,
// one zone per section (or per Agency/Category column); talkgroup tables (DEC, Alpha Tag, Mode) become group contacts,
// and talkgroup channels of a trunked system when one is given. Nothing is replaced: the rows are added.
//
// Transmit: an imported channel is receive only unless RadioReference tags it amateur (Ham), it is in an amateur band,
// outside 420-430 MHz (land mobile near the Canadian border), and the caller allows that; anything else is a scanner
// entry until its owner says otherwise.
//
// A whole trunked system page (parseRrSystem, importRrSystem): a P25 page's identity (System ID, WACN, NAC), a DMR
// Tier III page's sites, with its control channels, or a Capacity Plus page's repeaters make a trunked system, and its
// talkgroup tables that system's receive-only talkgroup channels, a zone per category. A Connect Plus or XPT page is a
// protocol the radio can't track: its sites' frequencies can come in as plain DMR channels. Other trunking (Motorola
// Type II, EDACS, LTR) is refused. P25 Phase 1 (FDMA) voice and, since the firmware's Phase 2 receive (upstream #1711),
// Phase II (TDMA) voice are both heard: a TDMA talkgroup (mode T) comes in like any other, receive only. PHASE2_RX false
// goes back to leaving TDMA talkgroups out, for firmware without Phase 2.
import { parse as parseCsv, stringify as toCsv, detect as detectTable, importTable } from "./csv.js";
import { parseTone } from "./fields.js";
import { LIMITS, ZONE_EXT_CH, zoneLayout } from "./records.js";
import { encode, extRxBand, listenBand, newChannel, newContact, numberAll, radioBandOk, isTalkGroupChannel } from "./model.js";
import { decodeArea, KV_ROOM } from "./kv.js";
import { MODE_LIMITS, newSystem, setKind, syncModes } from "./channelmodes.js";
import { NAC_ANY } from "./mode_p25.js";
import { T3_CHANS, T3_CTRL } from "./mode_t3.js";
import { dmrDirect, fits, protoFor, SYSTEMS_MAX, TRUNK } from "./kpg.js";
import { CP_REPS, CP_SITES, newCpSystem } from "./mode_cp.js";
import { CN_SITES, CN_LCNS, CN_TGS, newCnSystem } from "./mode_cn.js";

// The firmware receives P25 Phase 2 (TDMA) voice on trunked systems (CONFIG_P25_PHASE2): TDMA talkgroups are imported
export const PHASE2_RX = true;	// the default; opts.phase2Rx overrides it (false: TDMA left out, as before)

export class RrError extends Error {
	constructor(code, params = {}) {
		super(code);
		this.code = code;
		this.params = params;
	}
}

// Header names, lower case, each column's: RadioReference's page, its CSV download, and the obvious spreadsheet names
const COLS = {
	freq: ["frequency", "frequency output", "output", "freq", "rx freq", "receive frequency"],
	input: ["input", "frequency input", "tx freq", "transmit frequency"],
	tone: ["tone", "pl tone", "ctcss", "pl", "tone out", "rx tone"],
	toneIn: ["tone in", "input tone", "tx tone"],
	alpha: ["alpha tag", "alpha", "name", "channel name"],
	desc: ["description", "desc"],
	mode: ["mode"],
	tag: ["tag", "service tag"],
	category: ["agency/category", "category", "agency", "subcategory"],
	dec: ["dec", "decimal", "tgid", "talkgroup", "tg"],
};
const AMATEUR = [[28e6, 29.7e6], [50e6, 54e6], [144e6, 148e6], [219e6, 225e6], [420e6, 450e6], [902e6, 928e6], [1240e6, 1300e6]];
export const isAmateur = (hz) => AMATEUR.some(([a, b]) => hz >= a && hz <= b);

const clean = (s) => String(s ?? "").replace(/[☰ ]/g, " ").replace(/\s+/g, " ").trim();

// The columns of a header row ({field: index}), or null when the row isn't one
function header(cells) {
	const low = cells.map((c) => clean(c).toLowerCase());
	const map = {};
	for (const [k, names] of Object.entries(COLS)) {
		const i = low.findIndex((c) => names.includes(c));
		if (i >= 0) map[k] = i;
	}
	if (map.freq != null && (map.mode != null || map.alpha != null || map.tone != null)) return { kind: "conv", map };
	if (map.dec != null && (map.alpha != null || map.mode != null)) return { kind: "tg", map };
	return null;
}

// A copied page breaks a talkgroup row where a badge sits in a cell: "218" / "ONLINE\t0da\tD\t…" (a live feed),
// "221\t0dd\tD " / "ENC\tNC LE Ops 1\t…" (encrypted). The rows mended: ONLINE dropped, ENC kept in the mode cell
function joinRows(lines) {
	const out = [];
	for (const l of lines) {
		const n = out.length - 1, prev = out[n];
		if (prev != null && /^\d+\s*$/.test(prev) && /^(ONLINE|OFFLINE)\t/i.test(l)) out[n] = prev.trim() + l.slice(l.indexOf("\t"));
		else if (prev != null && /\t[A-Za-z]{1,2} $/.test(prev) && /^enc\t/i.test(l)) out[n] = prev + l;
		else out.push(l);
	}
	return out;
}

const linesOf = (text) => joinRows(String(text ?? "").replace(/^﻿/, "").split(/\r?\n/));

// Lines of cells: tab-separated when the text has tabs (a paste), else CSV
function rowsOf(text) {
	text = String(text ?? "").replace(/^﻿/, "");
	if (text.includes("\t")) return linesOf(text).map((l) => l.split("\t"));
	return parseCsv(text);
}

// A talkgroup row with no header above it, as the page's newer layout copies (2026-11): DEC, HEX, Mode, Alpha Tag,
// Description, Tag. A DMR page's table has no HEX column: DEC, Mode, Alpha Tag, Description, Tag
const TG_BARE = { dec: 0, mode: 2, alpha: 3, desc: 4, tag: 5 };
const TG_BARE5 = { dec: 0, mode: 1, alpha: 2, desc: 3, tag: 4 };
const TG_MODE = /^[DTA][Ee]?(?: (?:enc|ENC|Enc))?$/;
const tgBare = (cells) => {
	if (cells.length >= 5 && /^\d{1,8}$/.test(cells[0]) && /^[0-9a-f]{1,6}$/i.test(cells[1]) && TG_MODE.test(cells[2])) return TG_BARE;
	if (cells.length >= 4 && /^\d{1,8}$/.test(cells[0]) && TG_MODE.test(cells[1]) && cells[2]) return TG_BARE5;
	return null;
};

// {kind, sections: [{name, rows: [{...fields}]}]}: the table's rows under the heading they came after. A CSV with a
// category column sorts its rows into sections by it. Throws RrError("not_rr") when no header row is found
export function parseRr(text) {
	const lines = rowsOf(text);
	let head = null, kind = null;
	let heading = "", lastHeading = "", locked = "";
	const sections = [];
	let cur = null;
	for (const raw of lines) {
		const cells = raw.map(clean);
		const filled = cells.filter((c) => c !== "");
		if (!filled.length) continue;
		const h = header(cells);
		if (h) {
			if (kind && h.kind !== kind) continue;	// one kind per import: the first table's
			kind = h.kind;
			head = h.map;
			cur = { name: locked || heading || lastHeading, rows: [] };
			sections.push(cur);
			lastHeading = cur.name;
			heading = locked = "";
			continue;
		}
		// A line of one cell (a section's heading) outside a table, or between two
		if (filled.length === 1 && !/^\d+(\.\d+)?$/.test(filled[0])) {
			// the page's Copy button follows a table's heading: a note after it ("Fire command for interop") isn't one
			if (/^copy$/i.test(filled[0])) {
				locked = heading;
				continue;
			}
			// ... on the heading's own line in the newer layout ("Law Enforcement Copy")
			const named = /^(.*\S)\s+copy$/i.exec(filled[0]);
			if (named) {
				heading = locked = named[1];
				if (cur && cur.rows.length) cur = null;
				continue;
			}
			if (!locked) heading = filled[0];	// the last of several ("Amateur Radio", then "2m Ham") names the section
			if (cur && cur.rows.length) cur = null;
			continue;
		}
		// The newer layout's talkgroup rows come without a header: each table under its heading takes the fixed columns
		const bare = tgBare(cells);
		if (bare && (kind == null || kind === "tg") && (!head || head === bare) && !cur) {
			kind = "tg";
			head = bare;
			cur = { name: locked || heading || lastHeading, rows: [] };
			sections.push(cur);
			lastHeading = cur.name;
			heading = locked = "";
		}
		if (!head) continue;
		const get = (k) => (head[k] != null ? cells[head[k]] ?? "" : "");
		const row = Object.fromEntries(Object.keys(COLS).map((k) => [k, get(k)]));
		if (!cur) {
			cur = { name: heading || lastHeading, rows: [] };
			sections.push(cur);
			heading = "";
		}
		cur.rows.push(row);
	}
	if (!kind) throw new RrError("not_rr");
	// A file with a category column and no headings: a section per category
	let out = sections.filter((s) => s.rows.length);
	if (out.length === 1 && !out[0].name && out[0].rows.some((r) => r.category)) {
		const by = new Map();
		for (const r of out[0].rows) {
			const k = r.category || "";
			if (!by.has(k)) by.set(k, []);
			by.get(k).push(r);
		}
		out = [...by].map(([name, rows]) => ({ name, rows }));
	}
	return { kind, sections: out };
}

// "146.835" (MHz) to Hz; null for anything else
function mhz(s) {
	const m = /^(\d{1,4}(?:\.\d+)?)$/.exec(clean(s));
	if (!m) return null;
	const hz = Math.round(Number(m[1]) * 1e6 / 10) * 10;
	return hz > 1e6 && hz < 1.3e9 ? hz : null;
}

// RadioReference's tone column: {tone (a channel tone), nac, cc, ran}; an empty object for none (CSQ) or one we
// can't read. "114.8 PL", "023 DPL", "D023N", "NAC 293", "293 NAC", "$293", "CC 1", "ColorCode 1", "RAN 5"
export function parseRrTone(s) {
	const t = clean(s).toUpperCase();
	if (!t || t === "CSQ") return {};
	let m = /^(?:NAC\s*\$?([0-9A-F]{3})|\$?([0-9A-F]{3})\s*NAC|\$([0-9A-F]{3}))$/.exec(t);
	if (m) return { nac: parseInt(m[1] || m[2] || m[3], 16) };
	m = /^(?:CC|COLOR\s*CODE|COLORCODE)\s*(\d{1,2})$/.exec(t);
	if (m && Number(m[1]) <= 15) return { cc: Number(m[1]) };
	m = /^RAN\s*(\d{1,2})$/.exec(t);
	if (m && Number(m[1]) <= 63) return { ran: Number(m[1]) };
	m = /^(\d{2,3}(?:\.\d)?)\s*(?:PL|HZ)?$/.exec(t);
	if (m) {
		const v = parseTone(m[1]);
		return v ? { tone: v } : {};
	}
	m = /^D?([0-7]{3})\s*([NI])?\s*(?:DPL|DCS)?$/.exec(t);
	if (m) return { tone: `D${m[1]}${m[2] === "I" ? "I" : "N"}` };
	return {};
}

// What a mode column means here: {mode: "fm" | "dmr", kind, bw, rate9600} or null for one the radio can't do.
// AM is the air band's receive mode: there the channel is stored as FM and heard in AM (the frequency decides, not the
// channel's mode), and it is receive only
export function rrMode(s, hz = 0) {
	const raw = clean(s).toUpperCase().replace(/\s+/g, "");
	if (raw === "FM" || raw === "FMW" || raw === "") return { mode: "fm", kind: 0, bw: 25 };
	if (raw === "FMN" || raw === "NFM") return { mode: "fm", kind: 0, bw: 12.5 };
	if ((raw === "AM" || raw === "AMW") && listenBand(hz) === "air") return { mode: "fm", kind: 0, bw: 25 };
	if (raw === "P25" || raw === "P25E" || raw === "APCO25" || raw === "APCO-25") return { mode: "dmr", kind: 2 };
	if (/^NXDN/.test(raw)) return { mode: "dmr", kind: 4, rate9600: /96/.test(raw) };
	// DMR conventional: the pages say DMR or MOTOTRBO, and tables or CPS exports may name the tier: DMR Tier I
	// (direct), DMR Tier II (repeater), DMR Conventional, Tier 1/2. Parentheses are ignored ("DMR Tier II (repeater)").
	const t = clean(s).toUpperCase().replace(/[()]/g, " ").replace(/[\s_-]+/g, " ").trim();
	if (t === "DMR" || t === "MOTOTRBO") return { mode: "dmr", kind: 0 };
	const m = /^(?:DMR\s+)?(?:(?:CONVENTIONAL|CONV)(?:\s+(?:TIER\s*)?(II|2|I|1))?|(?:TIER\s*)?(II|2|I|1))(?:\s+(DIRECT|REPEATER))?$/.exec(t);
	if (!m) return null;
	const n = m[1] ?? m[2];
	const tier = n === "II" || n === "2" ? 2 : n === "I" || n === "1" ? 1 : 0;
	if ((m[3] === "DIRECT" && tier === 2) || (m[3] === "REPEATER" && tier === 1)) return null;
	return { mode: "dmr", kind: 0, ...(tier ? { tier } : {}) };
}

// A talkgroup's mode column: {tdma, enc}. Letters D (digital), T (TDMA: Phase II voice), A (analog), then E encrypted
// or e partly encrypted ("DE", "Te"); the page shows the encryption as a badge instead, ENC or enc ("D ENC")
export function tgMode(s) {
	const t = clean(s), letters = t.split(" ")[0] ?? "";
	const full = /E/.test(letters.slice(1)) || letters === "E" || /\b(?:ENC|Enc)\b/.test(t);
	const part = !full && (/e/.test(letters.slice(1)) || /\benc\b/.test(t));
	return { tdma: /^T/i.test(letters), enc: full ? 2 : part ? 1 : 0 };
}

const shorten = (s, n) => (s.length > n ? s.slice(0, n) : s);

// Counts of what a parse would make, for the dialog's preview. A talkgroup table's also counts its encrypted
// (encrypted, and skipped with opts.skipEncrypted), partly encrypted and Phase II (TDMA, skipped with opts.skipPhase2)
// talkgroups
export function previewRr(p, opts = {}) {
	let rows = 0, skipped = 0, encrypted = 0, partial = 0, phase2 = 0, sections = 0;
	for (const s of p.sections) {
		const before = rows;
		for (const r of s.rows) {
			if (opts.skipDeprecated !== false && /deprecated/i.test(r.tag)) {
				skipped++;
				continue;
			}
			if (p.kind === "tg") {
				const md = tgMode(r.mode);
				// TDMA (Phase II) voice: counted for a P25 table, and with skipPhase2 not imported at all
				if (md.tdma) {
					if (opts.phase2 !== false) phase2++;
					if (opts.skipPhase2) continue;
				}
				if (md.enc === 2) encrypted++;
				if (md.enc === 1) partial++;
				if (md.enc === 2 && opts.skipEncrypted) continue;
			}
			rows++;
		}
		if (rows > before) sections++;	// a section all of whose rows are skipped makes no zone
	}
	return { kind: p.kind, sections, rows, skipped, encrypted, partial, phase2 };
}

// The trunked system a talkgroup table most likely belongs to (an index of m.w2systems, -1 when none fits): the only
// one, else one named like the zone or file the rows come from. What the dialog picks before the user chooses
export function pickTrunk(m, name = "") {
	const list = (m.w2systems ?? []).map((s, i) => [s, i]).filter(([s]) => TRUNK[s.proto] && s.trunk);
	if (list.length === 1) return list[0][1];
	const want = String(name ?? "").trim().toLowerCase();
	const hit = want && list.find(([s]) => s.name.trim().toLowerCase() === want);
	return hit ? hit[1] : -1;
}

// Add a parse to the model. opts: {skipDeprecated (true), hamTx (true: amateur channels may transmit), zones (true:
// a zone per section), zoneName (one zone's name, and the stem of a section without one), trunk (a KPG system index of
// a trunked system: talkgroups become its channels, a zone per section), skipEncrypted (false: encrypted talkgroups
// are added, and counted)}. Returns {counts, notes: [{code, n}]}
export function importRr(m, p, opts = {}) {
	const o = { skipDeprecated: true, hamTx: true, zones: true, zoneName: "RadioReference", trunk: -1, skipEncrypted: false, ...opts };
	const notes = new Map();
	const note = (code, n = 1) => notes.set(code, (notes.get(code) ?? 0) + n);
	const result = (counts) => ({ counts, notes: [...notes].map(([code, n]) => ({ code, n })) });
	m.w2systems ??= [];
	if (p.kind === "tg") {
		// a P25 system's TDMA talkgroups can't be heard: skipped, as on a system page
		const tr = m.w2systems[o.trunk];
		return result(importTalkgroups(m, p, { ...o, skipPhase2: !(o.phase2Rx ?? PHASE2_RX) && !!tr && tr.proto === "p25t" }, note));
	}

	const made = [];	// [{section, c}]
	for (const s of p.sections) {
		for (const r of s.rows) {
			if (o.skipDeprecated && /deprecated/i.test(r.tag)) {
				note("deprecated");
				continue;
			}
			const rx = mhz(r.freq);
			if (!rx) {
				note("bad_frequency");
				continue;
			}
			const md = rrMode(r.mode, rx);
			// An explicit Tier I table row is direct mode: no repeater input, TX on RX. A Tier II/generic DMR row uses
			// its Input as the repeater's TX frequency (no Input: simplex, direct mode).
			const tx = md?.tier === 1 ? rx : (mhz(r.input) || rx);
			// W2WFP (w2wfp.md 17): a frequency outside the radio's bands is no channel at all (an air band that isn't
			// the radio's, military air, 700/800 MHz): the whole row goes, counted for the end
			if (extRxBand(rx)) {
				note("ext_rx");	// W2WFP P2.1: 700/800 MHz, experimental receive (the row comes in receive only)
			} else if (!radioBandOk(rx) || !radioBandOk(tx)) {
				note("out_of_band");
				continue;
			}
			if (!md) {
				note("mode_unsupported");
				continue;
			}
			if (m.channels.length + made.length >= LIMITS.channels) {
				note("too_many_channels");
				break;
			}
			const out = parseRrTone(r.tone), inp = r.toneIn ? parseRrTone(r.toneIn) : out;
			// W2WFP (w2wfp.md 17): transmit only where RadioReference itself says amateur, never on the frequency alone,
			// and never 420-430 MHz, land mobile near the Canadian border (Line A)
			const lineA = (hz) => hz >= 420e6 && hz < 430e6;
			const ham = /\bham\b|amateur/i.test(r.tag) && isAmateur(rx) && isAmateur(tx) && !lineA(rx) && !lineA(tx);
			let name = r.alpha || r.desc || (rx / 1e6).toFixed(4);
			if (name.length > LIMITS.name) {
				name = shorten(name, LIMITS.name);
				note("shortened");
			}
			const c = newChannel({ name, rxHz: rx, txHz: tx, mode: md.mode, bw: md.bw ?? 12.5, power: 0, rxOnly: !(o.hamTx && ham) });
			if (md.kind === 0 && md.mode === "fm") {
				c.rxTone = out.tone ?? "";
				c.txTone = inp.tone ?? "";
			} else if (md.kind === 0) {
				c.colorCode = out.cc ?? inp.cc ?? 1;
				if (md.mode === "dmr") {
					if (md.tier === 1) c.dmo = true;
					// No timeslot column on a RadioReference frequency table: a Tier II repeater channel finds its own
					if (!dmrDirect(c)) {
						c.tsAuto = 1;
						note("ts_auto");
					}
				}
			} else {
				setKind(m, c, md.kind);
				c.tagTx = !c.rxOnly;
				if (md.kind === 2) {
					const nac = out.nac ?? inp.nac;
					c.params = { ...c.params, rxNac: nac ?? NAC_ANY, txNac: (inp.nac ?? out.nac) ?? c.params.txNac };
				} else if (md.kind === 4) {
					const ran = out.ran ?? inp.ran;
					c.params = { ...c.params, rate9600: !!md.rate9600, ...(ran != null ? { rxRan: ran, txRan: ran } : {}) };
				}
			}
			if (!o.hamTx || !ham) note("receive_only");
			made.push({ section: s.name, c });
		}
	}
	if (!made.length) throw new RrError("empty", { notes: [...notes].map(([code, n]) => ({ code, n })) });
	for (const { c } of made) m.channels.push(c);
	placeSystems(m, made.map((x) => x.c), o);
	syncModes(m);
	numberAll(m);

	const zones = makeZones(m, made, o, note);
	numberAll(m);
	return result({ channels: made.length, zones, contacts: 0 });
}

// Channels a zone of this codeplug holds: the stock record's 80 (or the older layout's 16) plus the extension, never more
// than the editor's 100. The model's validation refuses a longer zone, and the write with it, so an import must not make
// one: a codeplug that came from a radio with the older zone records holds 36
const zoneMax = (m) => (m.base ? Math.min(zoneLayout(m.base.bytes) + ZONE_EXT_CH, LIMITS.zoneChannels) : LIMITS.zoneChannels);

// How many of list fit a zone with room for `per` channels and `groups` talk group channels already: a zone holds at
// most LIMITS.zoneGroups (64) talk group channels, the rest of its capacity conventional channels (w2wfp.md 7, 17)
function zoneRoomTake(list, per, groups) {
	let n = 0, g = groups;
	while (n < list.length && n < per) {
		if (isTalkGroupChannel(list[n])) {
			if (g >= LIMITS.zoneGroups) return { take: n, byGroups: true };
			g++;
		}
		n++;
	}
	return { take: n, byGroups: false };
}

// Zones for new channels ([{section, c}]): one per section (split at the zone's capacity and at 64 talk groups per zone), or
// one. With o.mergeZones a zone of the section's name takes them first (a system imported again adds to its zones), up
// to both limits; the rest go to the next zone. Returns how many were made
function makeZones(m, made, o, note) {
	const groups = new Map();
	for (const { section, c } of made) {
		const k = o.zones ? section || o.zoneName : o.zoneName;
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k).push(c);
	}
	let zones = 0, groupsNoted = false;
	const per = zoneMax(m);
	const noteGroups = () => {
		if (!groupsNoted) {
			note("zone_groups_split");
			groupsNoted = true;
		}
	};
	for (const [name, all] of groups) {
		let list = all, part = 1;
		const have = o.mergeZones ? m.zones.find((z) => z.name === shorten(name || o.zoneName, LIMITS.name)) : null;
		if (have) {
			const g = have.channels.filter(isTalkGroupChannel).length;
			const fit = zoneRoomTake(list, Math.max(0, per - have.channels.length), g);
			have.channels.push(...list.slice(0, fit.take));
			list = list.slice(fit.take);
			if (fit.byGroups) noteGroups();
			part = 2;
		}
		while (list.length) {
			if (m.zones.length >= LIMITS.zones) {
				note("too_many_zones");
				return zones;
			}
			const fit = zoneRoomTake(list, per, 0);
			if (!fit.take) break;
			if (fit.byGroups) noteGroups();
			const suffix = part > 1 ? ` ${part}` : "";
			m.zones.push({ name: shorten(name || o.zoneName, LIMITS.name - suffix.length) + suffix, channels: list.slice(0, fit.take), slot: null });
			zones++;
			list = list.slice(fit.take);
			part++;
		}
	}
	return zones;
}

// The new channels into one KPG system (w2wfp.md 17): the table's protocol, or mixed when it has more than one digital
// mode. Named for the zone name given ("Erie County"), else "RR <protocol>"; a conventional system of that name takes
// them, made mixed when they don't all fit it
function placeSystems(m, list, o) {
	const sys = m.w2systems;
	const STEM = { fm: "RR FM", dmr: "RR DMR", nxdn: "RR NXDN", p25: "RR P25", mixed: "RR Mixed" };
	// A county's page lists DMR, NXDN and P25 side by side; a system per protocol scattered one table over several
	const digital = new Set(list.map(protoFor).filter((p) => p !== "fm"));
	const proto = digital.size > 1 ? "mixed" : digital.size ? [...digital][0] : "fm";
	const given = o.zoneName && o.zoneName !== "RadioReference" ? shorten(o.zoneName, 16) : "";
	const name = given || STEM[proto];
	let i = sys.findIndex((s) => s.name === name && !TRUNK[s.proto] && (given || s.proto === proto));
	if (i < 0) {
		if (sys.length >= SYSTEMS_MAX) return;
		sys.push({ name, proto, squelch: null, tot: null, bw: null, rxList: null });
		i = sys.length - 1;
	} else if (!list.every((c) => fits(sys[i], c))) sys[i].proto = "mixed";
	for (const c of list) c.w2sys = i;
}

function importTalkgroups(m, p, o, note) {
	const s = m.w2systems[o.trunk];
	const tr = s && TRUNK[s.proto] && s.trunk ? s : null;
	let contacts = 0, full = false;
	const fresh = [];	// the contacts made here
	const made = [];	// [{section, c}]
	for (const sec of p.sections) {
		for (const r of sec.rows) {
			if (full) break;
			if (o.skipDeprecated && /deprecated/i.test(r.tag)) {
				note("deprecated");
				continue;
			}
			const id = Number(clean(r.dec));
			if (!Number.isInteger(id) || id <= 0 || id > 0xFFFFFF) {
				note("bad_talkgroup");
				continue;
			}
			// a protocol whose addresses are narrower (Capacity Plus's 8-bit group address) can't follow the rest
			if (o.maxId != null && id > o.maxId) {
				note("addr_range", 1);
				continue;
			}
			// TDMA (Phase II) voice can't be decoded: skipped, not imported as a channel that would stay silent
			const md = tgMode(r.mode);
			if (md.tdma && o.skipPhase2) {
				note("phase2_skipped");
				continue;
			}
			// encrypted talkgroups are heard as silence; a partly encrypted one only when it is
			if (md.enc === 2 && o.skipEncrypted) {
				note("encrypted_skipped");
				continue;
			}
			if (md.enc === 2) note("encrypted");
			if (md.enc === 1) note("partly_encrypted");
			const name = shorten(r.alpha || r.desc || `TG ${id}`, LIMITS.name);
			// W2WFP (w2wfp.md 20): the group of this mode, or one of any mode; a new one gets the import's mode
			const cm = o.contactMode ?? "any";
			// W2WFP (w2wfp.md 28): a trunked system's talkgroups are its own contacts, apart from conventional ones
			const own = tr ? s.trunk : null;
			let g = m.contacts.find((x) => x.type === "group" && x.id === id && (x.trunk ?? null) === own &&
				((x.mode ?? "any") === cm || (x.mode ?? "any") === "any"));
			if (!g) {
				if (m.contacts.length >= LIMITS.contacts) {
					note("too_many_contacts");
					full = true;
					break;
				}
				g = newContact({ name, id, type: "group", ...(cm !== "any" ? { mode: cm } : {}), ...(own ? { trunk: own } : {}) });
				m.contacts.push(g);
				contacts++;
				fresh.push(g);
			}
			if (!tr || o.tgChannels === false) continue;
			if (m.channels.some((c) => c.w2sys === o.trunk && c.contact === g)) continue;
			if (m.channels.length >= LIMITS.channels) {
				note("too_many_channels");
				full = true;
				break;
			}
			const c = newChannel({ name, w2sys: o.trunk });
			setKind(m, c, TRUNK[s.proto].kind);
			c.tagTx = false;	// a scanner's talkgroup listens until its owner says otherwise
			c.system = s.trunk;
			c.contact = g;
			m.channels.push(c);
			made.push({ section: sec.name, c });
		}
	}
	if (!contacts && !made.length) throw new RrError("empty", { notes: [] });
	syncModes(m);
	numberAll(m);
	const zones = made.length && !o.deferZones ? makeZones(m, made, o, note) : 0;
	numberAll(m);
	return { channels: made.length, zones, contacts, made, fresh };
}

// The settings area (kv.js) holds the trunked system's sites and control channels and a record per talkgroup channel.
// What a save would use of it (null: more than it holds, the save would fail), and the most it holds
const AREA_MAX = KV_ROOM;	// the area and its continuation (codeplug-settings.md 2.4)
function areaUse(m) {
	try {
		return decodeArea(encode(m).bytes).entries.reduce((n, e) => n + 4 + e.value.length, 0);
	} catch (e) {
		if (e instanceof RangeError) return null;
		throw e;
	}
}
// About what a site, a control channel and a talkgroup channel take of it (measured), to share it out before trying
const COST = { site: 28, control: 18, tg: 11 };

// The most of n things (0..n) for which fits() holds, keep(k) having left the first k: a binary search, a save each try
function keepMost(n, keep, fits) {
	let lo = 0, hi = n;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		keep(mid);
		if (fits()) lo = mid;
		else hi = mid - 1;
	}
	keep(lo);
	return lo;
}

// --- A trunked system's page ---

// The info block's labels (lower case, without the colon) and what they are
const INFO = { "system name": "name", location: "location", county: "county", "system type": "type", "system voice": "voice",
	"system id": "id", sysid: "sysid", wacn: "wacn", nac: "nac" };
// A frequency of the sites table: "851.0125", a control channel "851.0125c" (the older page) or "851.0125 CTRL",
// and a color code where a page gives one beside it: "451.1125c (CC 3)" or "451.1125 CC3"
const FREQ = /^(\d{2,4}\.\d{1,6})\s*(c|ctrl)?(?:\s*\(?\s*cc\s*(\d{1,2})\s*\)?)?$/i;
const hexIn = (s, re, max) => {
	const x = re.exec(clean(s));
	const v = x ? parseInt(x[1], 16) : NaN;
	return v >= 0 && v <= max ? v : null;
};
// "002 (2)", "1 (1)", "001": the number before the hex in brackets
const numIn = (s) => {
	const x = /^(\d{1,4})\b/.exec(clean(s));
	return x ? Number(x[1]) : null;
};

// DMR's standard trunking (Tier III, and Capacity Max, which is Tier III): "dmrt"; Capacity Plus and Linked Capacity
// Plus: "capplus", which the radio follows (mode_cp.js); the manufacturers' other own protocols (Connect Plus, Hytera
// XPT, a non-standard Tier III): "dmr", refused; P25 by its system type: "p25"; the rest (Motorola Type II, EDACS,
// LTR, NXDN): "other". A Type II system with P25 voice is still Type II: the type decides
function trunkProto(type, voice) {
	const t = `${type} ${voice}`;
	if (/connect\s*plus/i.test(t)) return "cnplus";
	if (/capacity\s*plus/i.test(t)) return "capplus";
	if (/\bDMR\b|\bxpt\b|capacity\s*(max|plus)|connect\s*plus|linked\s*capacity|tier\s*(3|iii)\b|\bTRBO\b/i.test(t)) {
		const standard = /tier\s*(3|iii)\b|capacity\s*max/i.test(t) &&
			!/non[- ]?standard|\bxpt\b|capacity\s*plus|connect\s*plus|linked\s*capacity/i.test(t);
		return standard ? "dmrt" : "dmr";
	}
	if (/project\s*25|\bP25\b|APCO[- ]?25/i.test(type)) return "p25";
	return "other";
}

// A RadioReference trunked system page, copied whole (Ctrl+A, Ctrl+C): {name, location, type, proto ("p25", "dmrt",
// "dmr", "other"), phase2, colorCode (null: none given or several), wacn, sysid, ccNac (null: any), nacs (how many
// site NACs differ), sites: [{rfss, site, name, nac, freqs: [{hz, ctl, cc}], marked, control: [hz]}], talkgroups
// (parseRr's, or null)}. Null when the text has no info block with a System Type: not a system page
// The brand a trunked page names, as the pages spell it: DMR Tier III, Capacity Plus, Connect Plus, XPT
export function trunkVariant(type) {
	const t = clean(type ?? "").toLowerCase();
	if (/capacity\s*plus/.test(t)) return "capplus";
	if (/connect\s*plus/.test(t)) return "conplus";
	if (/\bxpt\b/.test(t)) return "xpt";
	if (/capacity\s*max/.test(t)) return "capmax";
	if (/tier\s*(iii|3)\b/.test(t)) return "t3";
	if (/\bdmr\b/.test(t)) return "dmr";
	return null;
}

export function parseRrSystem(text) {
	const lines = linesOf(text).map((l) => l.split("\t").map(clean));
	const filled = (j) => lines[j].filter((c) => c !== "");
	let tgAt = lines.findIndex((l) => header(l)?.kind === "tg");
	if (tgAt < 0) tgAt = lines.length;
	// The info block: "Label:\tValue", or the value on the next line
	const info = {};
	let after = -1;
	for (let i = 0; i < tgAt; i++) {
		const cells = filled(i);
		const x = cells.length ? /^([A-Za-z ]+):\s*(.*)$/.exec(cells[0]) : null;
		const k = x && INFO[x[1].trim().toLowerCase()];
		if (!k || info[k] != null) continue;
		let v = [x[2], ...cells.slice(1)].filter(Boolean).join(" ");
		if (!v) {
			let j = i + 1;
			while (j < tgAt && !filled(j).length) j++;
			if (j < tgAt && !/^[A-Za-z ]+:/.test(filled(j)[0])) {
				v = filled(j).join(" ");
				i = j;
			}
		}
		info[k] = v;
		after = i;
	}
	if (!info.type) return null;

	// The sites: a table (RFSS, Site, NAC, Name, County, Frequencies) or one site's card ("RFSS 1", "SITE 001", "NAC
	// 2A3"); each frequency on a line of its own, a control channel's followed by "CTRL", or in the row's cells
	const sites = [];
	let cur = null, cols = null, rfss = null, pageNac = null, named = "", numbered = null;
	const site = (s) => sites.push((cur = { rfss: null, site: null, name: "", nac: null, freqs: [], ...s }));
	// A frequency of the site being read. `lcn` is the page's channel number for it, `cc` its colour code
	const addFreq = (hz, lcn = null, ctl = false, cc = null) => {
		if (!hz) return false;
		if (!cur) site({});
		// a channel number on a line of its own ("02") is the next frequency's LCN
		numbered = lcn ?? numbered;
		const n = numbered;
		numbered = null;
		const have = cur.freqs.find((x) => x.hz === hz);
		if (have) {
			have.ctl ||= ctl;
			have.cc ??= cc;
			if (n != null) have.lcn = n;
		} else cur.freqs.push({ hz, ctl, cc, lcn: n });
		return true;
	};
	const ctlMark = () => {
		const last = cur?.freqs[cur.freqs.length - 1];
		if (last) last.ctl = true;
	};
	// A site's frequencies as one run: the page lists "5 freqs · 2 control", then each carrier's channel number where
	// it gives one ("02 424.425"), its frequency, and "Ctrl" after a control channel. The copy may split them one a
	// cell or run them together, so either reads. Returns how many frequencies it took
	const freqRun = (cells) => {
		let rest = cells.map(clean).filter(Boolean).join(" ");
		// the count of the site's frequencies ("5 freqs · 2 control"), which may come after the county's cell
		const head = /\d{1,4}\s*freqs?\b[^0-9]*/i.exec(rest);
		if (head) rest = rest.slice(head.index + head[0].length);
		let n = 0;
		for (;;) {
			rest = rest.replace(/^\s+/, "");
			if (!rest) return n;
			if (/^ctrl\b/i.test(rest)) {
				ctlMark();
				rest = rest.slice(4);
				continue;
			}
			// "424.8625": a frequency on its own. "02 424.425", "02424.425": the page's channel number first. An LCN is
			// 1 or 2 digits before a 3-digit MHz, so a plain frequency is tried first (424.8625 is not 42 + 4.8625)
			// A frequency has five decimals at most. The page's chips are inline elements: a copy can run them together
			// with no space at all ("460.3625Ctrl460.425", "453.150453.2375"), so the number ends where the next chip's
			// whole MHz begins, or where its Ctrl tag's letter does
			const FREQ_END = "(?=$|[^\\d.]|\\d{3,4}\\.)";
			let hz = null, lcn = null, len = 0, x;
			if ((x = new RegExp(`^(\\d{3,4}\\.\\d{1,5})${FREQ_END}`).exec(rest))) {
				hz = mhz(x[1]);
				len = x[0].length;
			} else if ((x = new RegExp(`^(\\d{1,4})\\s*(\\d{3}\\.\\d{1,5})${FREQ_END}`).exec(rest))) {
				hz = mhz(x[2]);
				lcn = Number(x[1]);
				len = x[0].length;
			} else if ((x = new RegExp(`^(\\d{2}\\.\\d{1,5})${FREQ_END}`).exec(rest))) {
				hz = mhz(x[1]);
				len = x[0].length;
			}
			if (!hz) {
				// another column of the row (a site's county, say): the next word
				const gap = rest.search(/\s/);
				if (gap < 0) return n;
				rest = rest.slice(gap + 1);
				continue;
			}
			// an older copy marks a control channel on the frequency itself ("852.1125c", "852.1125 CTRL"); a copy
			// that ran the chips together has the tag right against the next one ("460.3625Ctrl460.425")
			const marked = /^\s*(?:ctrl|c)(?=\s|\d|$)/i.exec(rest.slice(len));
			if (marked) len += marked[0].length;
			// its colour code, where the page gives one ("(CC 3)"): kept, else the field takes any
			const ccx = /^\s*\(?\s*cc\s*(\d{1,2})\s*\)?/i.exec(rest.slice(len));
			const cc = ccx && Number(ccx[1]) <= 15 ? Number(ccx[1]) : null;
			if (cc != null) len += ccx[0].length;
			if (addFreq(hz, lcn, !!marked, cc)) n++;
			rest = rest.slice(len);
		}
	};
	// Today's page copies a site as one row of its own: the RFSS and site numbers ("1 (1)", "001 (1)"), the NAC, the
	// site's name and county. There is no table header over it, so that row is the only sign a site starts
	const siteCard = (c) => {
		const rfssNo = /^(\d{1,3})\s*(?:\(\d{0,3}\))?$/.exec(clean(c[0] ?? ""));
		const siteNo = /^(\d{1,3})\s*(?:\(\d{0,3}\))?$/.exec(clean(c[1] ?? ""));
		const nac = /^([0-9A-F]{3})$/i.exec(clean(c[2] ?? ""));
		if (!rfssNo || !siteNo || !nac) return null;
		return { rfss: Number(rfssNo[1]), site: Number(siteNo[1]), nac: parseInt(nac[1], 16), name: clean(c[3] ?? "") };
	};
	// A DMR page's site row: the site's number ("001 (1)"), its name and its county. There is no NAC to tell the row
	// by: a DMR site is its own colour code, if anything
	const dmrRow = (c) => {
		const m = /^(\d{1,3})\s*\(\s*[0-9A-Za-z]{1,3}\s*\)$/.exec(clean(c[0] ?? ""));
		if (!m || /^[0-9A-F]{3}$/i.test(clean(c[2] ?? ""))) return null;	// a P25 row's NAC: its own reader's
		return { site: Number(m[1]), name: clean(c[1] ?? "") };
	};
	for (let j = after + 1; j < tgAt; j++) {
		const cells = lines[j], one = filled(j);
		if (!one.length) continue;
		// Some copies split a site's number into two cells ("001", "(1)"): one again, so the columns line up
		if (cells.length > 2 && /^\d{1,3}$/.test(clean(cells[0])) && /^\(\s*[0-9A-Za-z]{1,3}\s*\)$/.test(clean(cells[1]))) {
			cells[0] = `${clean(cells[0])} ${clean(cells[1])}`;
			cells.splice(1, 1);
		}
		// A copy can break the table into one cell a line: the site's RFSS and its number on a line each, then its NAC
		// ("1 (1)", "001 (1)", "2A0"). That is a site's card, its name on the next line and its frequencies after it
		if (!cols && one.length === 1) {
			const pair = /^(\d{1,3})\s*(?:\(\s*[0-9A-Za-z]{1,3}\s*\))?$/;
			const lone = (n) => {
				const x = lines[n]?.filter((c) => c !== "");
				return x?.length === 1 ? x[0] : null;
			};
			const a = pair.exec(one[0]), b = pair.exec(lone(j + 1) ?? ""), c = lone(j + 2);
			if (a && b && c && /^[0-9A-F]{3}$/i.test(c)) {
				const name = lone(j + 3);
				const hasName = name != null && !/^\d/.test(name) && !/freqs?\b/i.test(name);
				site({ rfss: Number(a[1]), site: Number(b[1]), nac: parseInt(c, 16), name: hasName ? name : "" });
				j += hasName ? 3 : 2;	// the name and county lines after the card are the next loop's
				continue;
			}
		}
		const low = cells.map((c) => c.toLowerCase());
		if (one.length >= 3 && low.includes("site") && low.some((c) => /^freq/.test(c))) {
			const at = (n) => low.indexOf(n);
			cols = { rfss: at("rfss"), site: at("site"), nac: at("nac"), name: at("name"), freq: low.findIndex((c) => /^freq/.test(c)) };
			continue;
		}
		if (!cols && one.length >= 3) {
			const card = siteCard(cells);
			if (card) {
				site(card);
				continue;
			}
			const d = dmrRow(cells);
			if (d) {
				site(d);
				freqRun(cells.slice(3));
				continue;
			}
		}
		// A DMR site's card, its name and number in a few cells ("JMA Wireless Dome", "Site", "001", "· 1")
		if (!cols && one.length > 1 && !/freqs?\b/i.test(one[0])) {
			const x = /^(.*?)\s*\bSite\s+(\d{1,3})\b/i.exec(one.join(" "));
			if (x) {
				site({ rfss, site: Number(x[2]), name: clean(x[1]) });
				continue;
			}
		}
		// A DMR site's frequencies on a line of their own ("3 freqs 01 463.725 02 464.525"), under its card's heading
		if (!cols && /^\d{1,4}\s*freqs?\b/i.test(one.join(" "))) {
			freqRun(cells);
			continue;
		}
		if (one.length === 1) {
			const t = one[0];
			let x;
			if (/^ctrl$/i.test(t)) {
				const last = cur?.freqs[cur.freqs.length - 1];
				if (last) last.ctl = true;
			} else if (freqRun([t])) {
				// a frequency, or a DMR line of them
			} else if (/^\d{1,2}$/.test(t)) {
				numbered = Number(t);	// a DMR page's channel number, on a line of its own
			} else if ((x = /^(.*?)\s*\bSite\s+(\d{1,3})\b/i.exec(t))) {
				// a DMR site's card heading, which names the site too ("JMA Wireless Dome Site 001 · 1"); its name may be
				// the line before (the pages copy those two apart)
				site({ rfss, site: Number(x[2]), name: clean(x[1]) || named });
			} else if (/^[^\d]+$/.test(t)) {
				named = t;	// a site's name, waiting for the line that numbers it
			} else if ((x = /^RFSS\s+(\d+)/i.exec(t))) {
				rfss = Number(x[1]);
			} else if ((x = /^SITE\s+(\d+)/i.exec(t))) {
				site({ rfss, site: Number(x[1]) });
			} else if ((x = /^NAC\s*:?\s*([0-9A-F]{3})$/i.exec(t))) {
				if (cur) cur.nac = parseInt(x[1], 16);
				else pageNac = parseInt(x[1], 16);
			}
			continue;	// the rest: a channel number, "8 FREQS · 2 CONTROL", the page's buttons
		}
		if (cols && cols.site >= 0 && numIn(cells[cols.site]) != null) {
			site({
				rfss: cols.rfss >= 0 ? numIn(cells[cols.rfss]) : null, site: numIn(cells[cols.site]),
				nac: cols.nac >= 0 ? hexIn(cells[cols.nac], /^([0-9A-F]{3})$/i, 0xFFF) : null, name: cols.name >= 0 ? cells[cols.name] : "",
			});
			freqRun(cells.slice(Math.max(cols.freq, 0)));
		} else if (cols && cur) {
			freqRun(cells);	// an older table's next line of the same site's frequencies
		}
	}
	// A site with marked control channels: those; without: all its frequencies, for the radio to hunt through
	for (const s of sites) {
		s.marked = s.freqs.some((f) => f.ctl);
		s.control = s.freqs.filter((f) => !s.marked || f.ctl).map((f) => f.hz);
	}

	// The identity: each on a line of its own ("WACN:\tBEE00"), or together ("System ID:\tSysid: 1A2 WACN: BEE00")
	const ids = [info.id, info.sysid, info.wacn, info.nac].filter(Boolean).join(" ");
	const own = (k, digits, max) => hexIn(info[k], new RegExp(`^\\$?(?:0x)?([0-9A-F]{${digits}})\\b`, "i"), max);
	const nacs = new Set(sites.map((s) => s.nac).filter((v) => v != null));
	const nac = own("nac", 3, 0xFFF) ?? hexIn(ids, /\bNAC\s*:?\s*([0-9A-F]{3})\b/i, 0xFFF) ?? pageNac;
	let talkgroups = null;
	try {
		const p = parseRr(text);
		if (p.kind === "tg") talkgroups = p;
	} catch (e) {
		if (!(e instanceof RrError)) throw e;
	}
	const ccs = [...new Set(sites.flatMap((s) => s.freqs.map((f) => f.cc)).filter((v) => v != null))];
	const proto = trunkProto(info.type, info.voice ?? "");
	return {
		name: info.name ?? "", location: info.location ?? "", type: info.type, proto,
		capmax: proto === "dmrt" && /capacity\s*max/i.test(`${info.type} ${info.voice ?? ""}`),
		phase2: /phase\s*(ii|2)\b/i.test(info.type), colorCode: ccs.length === 1 ? ccs[0] : null,
		variant: trunkVariant(info.type),
		wacn: own("wacn", 5, 0xFFFFF) ?? hexIn(ids, /\bWACN\s*:?\s*([0-9A-F]{5})\b/i, 0xFFFFF),
		sysid: own("sysid", "1,3", 0xFFF) ?? hexIn(ids, /\bSysid\s*:?\s*([0-9A-F]{1,3})\b/i, 0xFFF) ?? hexIn(info.id, /^([0-9A-F]{1,3})$/i, 0xFFF),
		sysdec: (() => { const d = /\bDEC\s*:\s*(\d{1,4})\b/i.exec(info.id ?? ""); return d ? Number(d[1]) : null; })(),
		// one NAC for the system's control channels: the sites' when they agree, else any
		ccNac: nacs.size === 1 ? [...nacs][0] : nacs.size ? null : nac,
		nacs: nacs.size, sites, talkgroups,
	};
}

// A system's name in the radio's 16 characters: before a colon ("Ohio MARCS-IP: Multi-Agency…"), without a trailing
// "System", cut at a word ("Lake County Public Safety System": "Lake County")
export function systemName(s, fallback = "RR P25") {
	let n = clean(s).split(":")[0]
		.replace(/\s*\(\s*(?:DMR\s*)?Tier\s*(?:III|3)\s*\)$/i, "")
		.replace(/\s+(trunking\s+|trunked\s+)?(radio\s+)?system$/i, "").trim() || fallback;
	if (n.length > LIMITS.name) {
		const cut = n.slice(0, LIMITS.name + 1).lastIndexOf(" ");
		n = (cut >= 4 ? n.slice(0, cut) : n.slice(0, LIMITS.name)).trim();
	}
	return n;
}

// Counts of what importRrSystem would make, for the dialog's preview (opts as importRrSystem's). A P25 page's TDMA
// talkgroups are counted as Phase II; a DMR page's T talkgroups are all two-slot by nature and never counted as Phase II
export function previewRrSystem(sp, opts = {}) {
	const live = sp.sites.filter((s) => s.control.length);
	const tg = sp.talkgroups ? previewRr(sp.talkgroups, { skipEncrypted: true, ...opts, phase2: sp.proto === "p25", skipPhase2: !(opts.phase2Rx ?? PHASE2_RX) && sp.proto === "p25" }) :
		{ rows: 0, sections: 0, encrypted: 0, partial: 0, phase2: 0, skipped: 0 };
	const controls = live.reduce((n, s) => n + s.control.length, 0);
	return {
		sites: live.length, controls, unmarked: live.filter((s) => !s.marked).length,
		talkgroups: tg.rows, categories: tg.sections, encrypted: tg.encrypted, partial: tg.partial, phase2: tg.phase2, deprecated: tg.skipped,
		// Capacity Plus: the repeaters the page's sites give, of the pool the radio keeps
		capplus: sp.proto === "capplus",
		repeaters: sp.proto === "capplus" ? Math.min(cpRepeaters(sp).length, CP_REPS) : 0,
		repsLeft: sp.proto === "capplus" ? Math.max(0, cpRepeaters(sp).length - CP_REPS) : 0,
		// Connect Plus (beta): programmed sites with LCN/control rows, 24-bit talkgroups
		cnplus: sp.proto === "cnplus",
		cnSites: sp.proto === "cnplus" ? Math.min(live.length, CN_SITES) : 0,
		cnSitesLeft: sp.proto === "cnplus" ? Math.max(0, live.length - CN_SITES) : 0,
		// about whether all of it fits the radio's settings area (an empty codeplug's): else the import says what it left out
		// (a DMR system has no site entries: its sites are their control channels)
		// a DMR system runs from its first T3_CHANS channels, T3_CTRL of them control channels: what the radio scans
		t3: sp.proto === "dmrt",
		capmax: sp.proto === "dmrt" && !!sp.capmax,
		keptControls: sp.proto === "dmrt" ? Math.min(controls, T3_CTRL) : controls,
		// sites whose control channels the page gives no channel number for: the radio learns them from the carrier
		noLcn: sp.proto === "dmrt" ? live.filter((s) => s.control.length && s.freqs.filter((f) => s.control.includes(f.hz)).every((f) => f.lcn == null)).length : 0,
		fits: live.length * (sp.proto === "dmrt" ? 0 : COST.site) + Math.min(controls, sp.proto === "dmrt" ? T3_CTRL : Infinity) * (sp.proto === "dmrt" ? 0 : COST.control) + tg.rows * COST.tg <= AREA_MAX,
	};
}

// A system page into the model: the KPG system (p25t, dmrt for a DMR Tier III page, capplus for a Capacity Plus page) and the trunked system behind it,
// made or, when the same one (WACN and System ID; else the name) is there, updated: its identity, and its sites and
// control channels replaced (a band plan and other entries kept). The talkgroups become its receive-only channels, a
// zone per category. opts: {skipDeprecated (true), skipEncrypted (true), zones (true)}. Returns importRr's {counts
// (+ sites, controls, system), notes}; throws RrError("trunk_dmr" / "trunk_other") for a system whose trunking this
// radio doesn't follow, and RrError("phase2_only") for a P25 system whose every talkgroup is TDMA
export function importRrSystem(m, sp, opts = {}) {
	if (sp.proto === "cnplus") return importCnSystem(m, sp, opts);
	if (sp.proto === "dmrt") return importDmrSystem(m, sp, opts);
	if (sp.proto === "p25") return importP25System(m, sp, opts);
	if (sp.proto === "capplus") return importCpSystem(m, sp, opts);
	// A TMR brand page (Connect Plus, XPT): the radio doesn't track its protocol, but its sites' carriers are DMR
	// channels, and those it can hold. Without the user's say-so (the dialog's checkbox), the page is refused
	if (sp.sites.some((s) => s.freqs.length)) {
		if (!opts.frequencies) throw new RrError("trunk_dmr");
		return importSystemFreqs(m, sp, opts);
	}
	throw new RrError(sp.proto === "dmr" ? "trunk_dmr" : "trunk_other");
}

// A P25 system page. The type says Phase 1 or Phase 2; the talkgroups say what each one really is: a Phase II system
// carries Phase 1 (FDMA) talkgroups too, and those the radio hears. TDMA ones are left out, and a system whose every
// talkgroup is TDMA is refused: nothing of it could be heard (RrError("phase2_only"))
function importP25System(m, sp, opts) {
	const name = systemName(sp.name);
	const o = { skipDeprecated: true, skipEncrypted: true, zones: true, zoneName: name, mergeZones: true, ...opts };
	const notes = new Map();
	const note = (code, n = 1) => notes.set(code, (notes.get(code) ?? 0) + n);
	m.w2systems ??= [];
	m.systems ??= [];
	// What the radio can hear, decided by the talkgroups' mode column (D FDMA, T TDMA) and not by the page's System
	// Type: a Phase II system's Phase 1 talkgroups are heard, its TDMA ones not at all
	const tgAll = sp.talkgroups ? previewRr(sp.talkgroups, { skipDeprecated: o.skipDeprecated }) : null;
	const p2rx = o.phase2Rx ?? PHASE2_RX;
	if (!p2rx && sp.phase2 && tgAll?.rows && !previewRr(sp.talkgroups, { skipDeprecated: o.skipDeprecated, skipPhase2: true }).rows) {
		throw new RrError("phase2_only", { n: tgAll.phase2 });
	}
	o.skipPhase2 = !p2rx;
	const same = (s) => s.proto === "p25t" && s.trunk && m.systems.includes(s.trunk) &&
		(sp.wacn != null && sp.sysid != null ? s.trunk.fields?.wacn === sp.wacn && s.trunk.fields?.sysid === sp.sysid : s.name === name);
	let k = m.w2systems.findIndex(same);
	if (k < 0) {
		if (m.w2systems.length >= SYSTEMS_MAX || m.systems.length >= MODE_LIMITS.systems) throw new RrError("too_many_systems");
		const x = newSystem(m, TRUNK.p25t.type, name);	// listen only (the type's default): never transmit from an import
		m.systems.push(x);
		numberAll(m);
		m.w2systems.push({ name, proto: "p25t", squelch: null, tot: null, bw: null, rxList: null, trunk: x });
		k = m.w2systems.length - 1;
	} else {
		note("updated");
	}
	const x = m.w2systems[k].trunk;
	Object.assign(x.fields, { wacn: sp.wacn ?? x.fields.wacn, sysid: sp.sysid ?? x.fields.sysid, ccNac: sp.ccNac });

	// Sites and control channels, as many as the radio's mode entries hold (all systems share them), and of the
	// settings area at most half when the talkgroups need the rest: a statewide system's hundreds of sites would
	// leave no room for a talkgroup
	const kept = x.entries.filter((e) => e.cls !== 1 && !(e.cls === 0 && e.control));
	x.entries = kept;
	const free = AREA_MAX - (areaUse(m) ?? AREA_MAX);
	const tgWant = sp.talkgroups ? previewRr(sp.talkgroups, o).rows : 0;
	const siteRoom = Math.max(free / 2, free - tgWant * COST.tg);
	let room = MODE_LIMITS.entries - kept.length - m.systems.reduce((n, y) => n + (y === x ? 0 : y.entries.length), 0);
	const bySite = [];	// each site's entries
	let cost = 0, left = 0;
	for (const s of sp.sites) {
		if (!s.control.length) continue;
		// a site's number on the radio is its group: the classes allow 0 to 254
		const more = COST.site + s.control.length * COST.control;
		if (bySite.length > 254 || 1 + s.control.length > room || cost + more > siteRoom) {
			left++;
			continue;
		}
		const group = bySite.length, byte = (v) => (v != null && v <= 254 ? v : null);
		bySite.push([{ cls: 1, group, control: false, flags: 0, rxHz: 0, txHz: 0, rfss: byte(s.rfss), site: byte(s.site), raw: null, marked: s.marked },
			...s.control.map((hz) => ({ cls: 0, group, control: true, flags: 0, iden: 0, chanNo: 0, rxHz: hz, txHz: 0, raw: null }))]);
		room -= 1 + s.control.length;
		cost += more;
	}
	const useSites = (n) => {
		x.entries = [...bySite.slice(0, n).flat(), ...kept];
	};
	useSites(bySite.length);
	if (sp.phase2) note(sp.talkgroups ? "phase2_system" : "phase2_label");

	let tg = { channels: 0, zones: 0, contacts: 0, made: [] };
	if (sp.talkgroups) {
		try {
			tg = importTalkgroups(m, sp.talkgroups, { ...o, trunk: k, deferZones: true, contactMode: "p25" }, note);
		} catch (e) {
			if (!(e instanceof RrError)) throw e;	// none left to add: the system alone
		}
	}
	// What doesn't fit the settings area after all (the estimate was off, or it was nearly full): the last
	// talkgroups out first, then the last sites
	let sites = bySite.length, made = tg.made;
	if (areaUse(m) == null) {
		const all = m.channels.slice(), ours = made;
		const n = keepMost(ours.length, (k2) => {
			const gone = new Set(ours.slice(k2).map((x2) => x2.c));
			m.channels = all.filter((c) => !gone.has(c));
		}, () => areaUse(m) != null);
		if (n < ours.length) note("area_full", ours.length - n);
		made = ours.slice(0, n);
		if (!n) {
			sites = keepMost(bySite.length, useSites, () => areaUse(m) != null);
			left += bySite.length - sites;
		}
		// the talkgroups left out take their new contacts with them
		const used = new Set(m.channels.map((c) => c.contact));
		const drop = new Set((tg.fresh ?? []).filter((g) => !used.has(g)));
		m.contacts = m.contacts.filter((g) => !drop.has(g));
		tg.contacts -= drop.size;
		if (drop.size) notes.delete("too_many_contacts");	// the settings area ran out first: that's the note
	}
	if (left) note("too_many_sites", left);
	if (!sites) note("no_sites");
	const unmarked = bySite.slice(0, sites).filter((e) => !e[0].marked).length;
	if (unmarked) note("unmarked", unmarked);
	for (const e of x.entries) delete e.marked;
	const zones = made.length ? makeZones(m, made, o, note) : 0;
	syncModes(m);
	numberAll(m);
	const controls = x.entries.filter((e) => e.cls === 0 && e.control).length;
	return {
		counts: { channels: made.length, zones, contacts: tg.contacts, sites, controls, system: m.w2systems[k].name },
		notes: [...notes].map(([code, n]) => ({ code, n })),
	};
}

// A DMR Tier III (or Capacity Max, which is Tier III) system page: its sites' control channels and its talkgroups.
// RadioReference's system page doesn't publish the network's DMRLA (model, NET and site numbers) or a site's color
// code, so the system is made to learn its network from the air (`learnSystem`, listen only) and its control channels
// take any color code: the radio camps on the first site it hears and learns the channel numbers the site broadcasts
// (`dmr_learn`). Connect Plus, Hytera XPT and a non-standard Tier III are recognized as DMR but not as the standard's
// trunking: importRrSystem refuses them (Capacity Plus has its own importCpSystem path)
function importDmrSystem(m, sp, opts) {
	const name = systemName(sp.name || "RR DMR");
	const o = { skipDeprecated: true, skipEncrypted: true, zones: true, zoneName: name, mergeZones: true, ...opts };
	const notes = new Map();
	const note = (code, n = 1) => notes.set(code, (notes.get(code) ?? 0) + n);
	m.w2systems ??= [];
	m.systems ??= [];
	const same = (s) => s.proto === "dmrt" && s.trunk && m.systems.includes(s.trunk) && s.name === name;
	let k = m.w2systems.findIndex(same);
	if (k < 0) {
		if (m.w2systems.length >= SYSTEMS_MAX || m.systems.length >= MODE_LIMITS.systems) throw new RrError("too_many_systems");
		const x = newSystem(m, TRUNK.dmrt.type, name);
		x.tx = false;	// listen only: an import never registers or transmits
		m.systems.push(x);
		numberAll(m);
		m.w2systems.push({ name, proto: "dmrt", squelch: null, tot: null, bw: null, rxList: null, trunk: x });
		k = m.w2systems.length - 1;
	} else {
		note("updated");
	}
	const x = m.w2systems[k].trunk;
	// The network is learned from the control channel; a color code the page gives is kept, else the field is only a
	// stand-in (each channel takes any, and the TSCC's heard one is used)
	Object.assign(x.fields, { learnSystem: true, capacityMax: !!sp.capmax, ...(sp.colorCode != null ? { colorCode: sp.colorCode } : {}) });
	if (sp.capmax) {
		x.tx = false;	// Capacity Max imports stay listen only until standard Tier III registration is proven on air
		note("dmr_capmax");
	}

	// The sites' control channels, in site order, replacing those of the last import; an entry the user added that
	// isn't a control channel stays. RadioReference gives no LCN here: the site's broadcasts teach them
	const kept = x.entries.filter((e) => !(e.cls === 0 && e.control));
	let room = MODE_LIMITS.entries - kept.length - m.systems.reduce((n, y) => n + (y === x ? 0 : y.entries.length), 0);
	const bySite = [];	// each site's control channel entries
	const unmarkedSites = [];
	let left = 0;
	for (const s of sp.sites) {
		const ctl = s.control.map((hz) => s.freqs.find((f) => f.hz === hz)).filter(Boolean);
		if (!ctl.length) continue;
		if (ctl.length > room) {
			left++;
			continue;
		}
		bySite.push(ctl.map((f) => ({ cls: 0, group: 0xFF, control: true, flags: 0, chan: f.lcn ?? 0, rxHz: f.hz, txHz: 0, cc: f.cc ?? null, raw: null })));
		if (!s.marked) unmarkedSites.push(bySite.length - 1);
		room -= ctl.length;
	}
	// The radio scans a DMR system's first T3_CHANS channels, and tracks at most T3_CTRL channels at once: a page with
	// more control channels than that is cut to them, in site order
	const useControls = (n) => {
		x.entries = [...bySite.slice(0, n).flat(), ...kept].slice(0, T3_CHANS);
	};
	let ctrlLeft = 0;
	{
		let used = 0;
		const fits3 = [];
		for (const c of bySite) {
			const take = c.slice(0, Math.max(0, T3_CTRL - used));
			if (take.length < c.length) ctrlLeft++;
			if (take.length) fits3.push(take);
			used += take.length;
		}
		bySite.length = 0;
		bySite.push(...fits3);
	}
	useControls(bySite.length);

	// Its talkgroups: contacts and receive-only channels of this system, a zone per category
	let tg = { channels: 0, zones: 0, contacts: 0, made: [], fresh: [] };
	if (sp.talkgroups) {
		try {
			tg = importTalkgroups(m, sp.talkgroups, { ...o, trunk: k, deferZones: true, contactMode: "dmr" }, note);
		} catch (e) {
			if (!(e instanceof RrError)) throw e;	// none left to add: the system alone
		}
	}
	// What doesn't fit the settings area after all (the estimate was off, or it was nearly full): the last
	// talkgroups out first, then the last sites
	let sites = bySite.length, made = tg.made;
	if (areaUse(m) == null) {
		const all = m.channels.slice(), ours = made;
		const n = keepMost(ours.length, (k2) => {
			const gone = new Set(ours.slice(k2).map((y) => y.c));
			m.channels = all.filter((c) => !gone.has(c));
		}, () => areaUse(m) != null);
		if (n < ours.length) note("area_full", ours.length - n);
		made = ours.slice(0, n);
		if (!n) {
			sites = keepMost(bySite.length, useControls, () => areaUse(m) != null);
			left += bySite.length - sites;
		}
		// the talkgroups left out take their new contacts with them
		const used = new Set(m.channels.map((c) => c.contact));
		const drop = new Set((tg.fresh ?? []).filter((g) => !used.has(g)));
		m.contacts = m.contacts.filter((g) => !drop.has(g));
		tg.contacts -= drop.size;
		if (drop.size) notes.delete("too_many_contacts");
	}
	if (left) note("too_many_sites", left);
	if (ctrlLeft) note("t3_ctrl_left", ctrlLeft);
	if (!sites) note("no_sites");
	const unmarked = unmarkedSites.filter((i) => i < sites).length;
	if (unmarked) note("unmarked", unmarked);
	const zones = made.length ? makeZones(m, made, o, note) : 0;
	syncModes(m);
	numberAll(m);
	note("dmr_learn");
	const controls = x.entries.filter((e) => e.cls === 0 && e.control).length;
	return {
		counts: { channels: made.length, zones, contacts: tg.contacts, sites, controls, system: m.w2systems[k].name },
		notes: [...notes].map(([code, n]) => ({ code, n })),
	};
}

// A Capacity Plus page's repeaters: each site's frequencies in the order the page lists them, two to a repeater (the
// RX, then the TX); an odd one left over is that repeater's RX alone. A pair never joins two sites' frequencies: a
// multi-site page's sites are separate pools. The same pair repeated across sites is kept once. A page that gives a
// system colour code gives it to every repeater (RadioReference's site table has none), else each takes any
// (docs/spec/dmr-capacity-plus.md, stage-2 contract 1)
export function cpRepeaters(sp) {
	const out = [], seen = new Set();
	for (const s of sp.sites) {
		const hz = [];
		for (const f of s.freqs) if (!hz.includes(f.hz)) hz.push(f.hz);
		for (let i = 0; i < hz.length; i += 2) {
			const rxHz = hz[i], txHz = hz[i + 1] ?? 0, key = `${rxHz}:${txHz}`;
			if (seen.has(key)) continue;
			seen.add(key);
			out.push({ rxHz, txHz, cc: sp.colorCode ?? null });
		}
	}
	return out;
}

// The radio's repeater pool and explicit site list from a Capacity Plus page: the first CP_REPS unique pairs (as
// cpRepeaters orders them), and for each page site whose pairs form one contiguous slice of that pool, one site entry
// numbered with the page's site number (1..15). Sites that would overlap or share a repeater, or that fall past the
// pool, are counted in dropped instead. One site needs no site list: the whole pool is that site.
export function cpSitePlan(sp) {
	const all = [], index = new Map(), sites = [], used = new Set();
	let dropped = 0;
	for (const s of sp.sites) {
		const hz = [];
		for (const f of s.freqs) if (!hz.includes(f.hz)) hz.push(f.hz);
		const idxs = [];
		for (let i = 0; i < hz.length; i += 2) {
			const rxHz = hz[i], txHz = hz[i + 1] ?? 0, key = `${rxHz}:${txHz}`;
			if (!index.has(key)) {
				if (all.length < CP_REPS) {
					all.push({ rxHz, txHz, cc: sp.colorCode ?? null });
					index.set(key, all.length);
				} else index.set(key, 0);
			}
			const idx = index.get(key);
			if (idx) idxs.push(idx);
		}
		if (!idxs.length) continue;
		const first = Math.min(...idxs), last = Math.max(...idxs);
		const n = Number(s.site);
		const contiguous = idxs.length === last - first + 1 && new Set(idxs).size === idxs.length;
		const overlap = idxs.some((x) => used.has(x));
		if (!contiguous || overlap || !(Number.isInteger(n) && n >= 1 && n <= 15) || sites.some((x) => x.site === n) || sites.length >= CP_SITES) {
			dropped++;
			continue;
		}
		for (const x of idxs) used.add(x);
		sites.push({ site: n, first, nrep: idxs.length });
	}
	return { reps: all, sites, dropped };
}

// A Capacity Plus (or Linked Capacity Plus) system page: the radio follows a site with no control channel, so the page
// makes one system holding the repeater pool its sites give and the 8-bit group addresses of its talkgroups, each a
// receive-only channel of the system. The pool is the radio's (CP_REPS): more repeaters than that are left out, counted.
// A multi-site page also writes the explicit site list so the engine roams only to listed neighbour sites.
// (mode_cp.js, docs/spec/dmr-capacity-plus.md)
function importCpSystem(m, sp, opts) {
	const name = systemName(sp.name || "RR Cap+", "RR Cap+");
	const o = { skipDeprecated: true, skipEncrypted: true, zones: true, zoneName: name, mergeZones: true, ...opts };
	const notes = new Map();
	const note = (code, n = 1) => notes.set(code, (notes.get(code) ?? 0) + n);
	m.w2systems ??= [];
	m.systems ??= [];
	const all = cpRepeaters(sp);
	if (!all.length) throw new RrError("empty", { notes: [] });
	const same = (s) => s.proto === "capplus" && s.trunk && m.systems.includes(s.trunk) && s.name === name;
	let k = m.w2systems.findIndex(same);
	if (k < 0) {
		if (m.w2systems.length >= SYSTEMS_MAX || m.systems.length >= MODE_LIMITS.systems) throw new RrError("too_many_systems");
		const x = newSystem(m, TRUNK.capplus.type, name);
		x.tx = false;	// listen only: a follower never transmits
		m.systems.push(x);
		numberAll(m);
		m.w2systems.push({ name, proto: "capplus", squelch: null, tot: null, bw: null, rxList: null, trunk: x });
		k = m.w2systems.length - 1;
	} else note("updated");
	const x = m.w2systems[k].trunk;
	const plan = cpSitePlan(sp);
	const reps = plan.reps;
	const sites = plan.sites.length > 1 ? plan.sites : [];
	if (all.length > reps.length) note("cp_reps_left", all.length - reps.length);
	if (plan.dropped) note("cp_sites_left", plan.dropped);
	// the pool, site list, and whatever else the system already carried (the options): the import replaces the repeaters
	// and sites only
	x.fields = { ...newCpSystem(), ...(x.fields ?? {}), repeaters: reps, sites };

	let tg = { channels: 0, zones: 0, contacts: 0, made: [], fresh: [] };
	if (sp.talkgroups) {
		try {
			// its addresses are 8-bit: a talkgroup above 255 can't be followed, and is counted, not clamped
			tg = importTalkgroups(m, sp.talkgroups, { ...o, trunk: k, deferZones: true, contactMode: "dmr", maxId: 255 }, note);
		} catch (e) {
			if (!(e instanceof RrError)) throw e;	// none left to add: the system alone
		}
	}
	if (!tg.made.length) note("cp_no_tgs");
	const zones = tg.made.length ? makeZones(m, tg.made, o, note) : 0;
	syncModes(m);
	numberAll(m);
	note("cp_follow");
	return {
		counts: { channels: tg.channels, zones, contacts: tg.contacts, sites: sp.sites.length, controls: 0, repeaters: reps.length, system: m.w2systems[k].name },
		notes: [...notes].map(([code, n]) => ({ code, n })),
	};
}

// A RadioReference Connect Plus page (beta, sid 7720 layout): multiple site cards with LCN/Ctrl rows, a 24-bit group
// address for each T / T Enc talkgroup, encrypted rows (T Enc) skipped by default. Sites become programmed Connect
// Plus sites (up to CN_SITES), each with up to CN_LCNS ordered LCN rows; control rows keep the Ctrl mark. The 24-bit
// talkgroups become kind 7 channels, split at the zone limits (64 talkgroups / 100 channels). No transmit is ever set.
function importCnSystem(m, sp, opts) {
	const name = systemName(sp.name || "RR Con+", "RR Con+");
	const o = { skipDeprecated: true, skipEncrypted: true, zones: true, zoneName: name, mergeZones: true, ...opts };
	const notes = new Map();
	const note = (code, n = 1) => notes.set(code, (notes.get(code) ?? 0) + n);
	m.w2systems ??= [];
	m.systems ??= [];
	const live = sp.sites.filter((s) => s.freqs.length);
	if (!live.length) throw new RrError("empty", { notes: [] });
	const same = (s) => s.proto === "cnplus" && s.trunk && m.systems.includes(s.trunk) && s.name === name;
	let k = m.w2systems.findIndex(same);
	if (k < 0) {
		if (m.w2systems.length >= SYSTEMS_MAX || m.systems.length >= MODE_LIMITS.systems) throw new RrError("too_many_systems");
		const x = newSystem(m, TRUNK.cnplus.type, name);
		x.tx = false;
		m.systems.push(x);
		numberAll(m);
		m.w2systems.push({ name, proto: "cnplus", squelch: null, tot: null, bw: null, rxList: null, trunk: x });
		k = m.w2systems.length - 1;
	} else note("updated");
	const x = m.w2systems[k].trunk;
	const net = Math.max(1, Math.min(4095, sp.sysdec ?? sp.sysid ?? 1));
	const sites = [];
	let left = live.length > CN_SITES ? live.length - CN_SITES : 0;
	for (let i = 0; i < live.length && sites.length < CN_SITES; i++) {
		const s = live[i];
		const no = Number.isInteger(s.site) && s.site >= 1 && s.site <= 250 ? s.site : i + 1;
		const lcns = [];
		for (const f of s.freqs.slice(0, CN_LCNS)) lcns.push({ lcn: lcns.length + 1, ctrl: !!f.ctl, hz: f.hz });
		if (!lcns.length) { left++; continue; }
		if (!lcns.some((r) => r.ctrl)) lcns[0].ctrl = true;
		sites.push({ site: no, net, cc: sp.colorCode ?? null, lcns });
		if (s.freqs.length > CN_LCNS) note("cn_lcns_left", s.freqs.length - CN_LCNS);
	}
	if (left) note("cn_sites_left", left);
	x.fields = { ...newCnSystem(), ...(x.fields ?? {}), sites };
	x.tx = false;
	let tg = { channels: 0, zones: 0, contacts: 0, made: [], fresh: [] };
	if (sp.talkgroups) {
		try {
			tg = importTalkgroups(m, sp.talkgroups, { ...o, trunk: k, deferZones: true, contactMode: "dmr", maxId: 0xFFFFFF }, note);
		} catch (e) {
			if (!(e instanceof RrError)) throw e;
		}
	}
	if (!tg.made.length) note("cn_no_tgs");
	if (tg.made.length > 64) note("zone_groups_split");
	const zones = tg.made.length ? makeZones(m, tg.made, o, note) : 0;
	syncModes(m);
	numberAll(m);
	note("cn_follow");
	if (sites.length) note("cn_sites", sites.length);
	return {
		counts: { channels: tg.channels, zones, contacts: tg.contacts, sites: sites.length, controls: sites.reduce((n, s) => n + s.lcns.filter((r) => r.ctrl).length, 0), system: m.w2systems[k].name },
		notes: [...notes].map(([code, n]) => ({ code, n })),
	};
}

// A TMR brand page's sites' frequencies, as plain DMR channels: the radio can't follow the protocol, but it hears
// the carriers. One zone per site, numbered channels where a site has several
function importSystemFreqs(m, sp, opts = {}) {
	const o = { zones: true, hamTx: false, skipDeprecated: false, zoneName: systemName(sp.name, "RR DMR"), ...opts };
	const sections = [];
	for (const s of sp.sites) {
		if (!s.freqs.length) continue;
		const base = shorten(clean(s.name) || `Site ${s.site ?? ""}` || o.zoneName, LIMITS.name);
		sections.push({
			name: base,
			rows: s.freqs.map((f, i) => ({
				freq: (f.hz / 1e6).toFixed(4), input: "", tone: "", toneIn: "",
				// a site of several carriers: numbered apart, with room for the number kept
				alpha: s.freqs.length > 1 ? `${shorten(base, LIMITS.name - 3).trim()} ${i + 1}` : base,
				desc: "", mode: "DMR", tag: "", category: "",
			})),
		});
	}
	if (!sections.length) throw new RrError("empty", { notes: [] });
	const r = importRr(m, { kind: "conv", sections }, o);
	return { counts: { ...r.counts, sites: sections.length, system: o.zoneName, freqs: r.counts.channels }, notes: r.notes };
}

// --- The EZ Importer's spreadsheets (w2wfp.md 17.2) ---

// A spreadsheet saved as CSV (or copied from one) with the editor's own channel or contact columns (csv.js): {kind:
// "sheet", table, text, rows}, or null. Added to what is there, never replacing a table as Open File's CSV does
export function parseSheet(text) {
	text = String(text ?? "").replace(/^\uFEFF/, "");
	if (!text.trim()) return null;
	const table = detectTable(text);
	if (table !== "channels" && table !== "contacts") return null;
	const rows = parseCsv(text).slice(1).filter((r) => r.some((v) => String(v).trim())).length;
	return rows ? { kind: "sheet", table, text, rows } : null;
}

const norm = (s) => clean(s).toLowerCase().replace(/\s*\(.*\)$/, "");
const colOf = (head, names) => head.findIndex((c) => names.includes(norm(c)));
const SHEET = {
	contact: ["tx contact", "contact"],
	tg: ["talkgroup", "talkgroup id", "tg", "tg id", "tgid", "dec", "contact id"],
	zone: ["zone", "zone name"],
	rxOnly: ["rx only"],
	name: ["name", "channel name", "channel"],
	ts: ["timeslot", "ts", "time slot", "slot", "timeslot auto", "ts auto", "auto timeslot"],
};

export function importSheet(m, sp, opts = {}) {
	const o = { zones: true, zoneName: "Spreadsheet", ...opts };
	const notes = new Map();
	const note = (code, n = 1) => notes.set(code, (notes.get(code) ?? 0) + n);
	const result = (counts) => ({ counts, notes: [...notes].map(([code, n]) => ({ code, n })) });
	m.w2systems ??= [];
	if (sp.table === "contacts") {
		const tmp = { ...m, contacts: [] };
		const r = importTable(tmp, sp.text, "contacts");
		if (r.problems.length) note("sheet_problem", r.problems.length);
		let add = tmp.contacts.filter((c) => !m.contacts.some((x) => x.id === c.id && x.type === c.type));
		if (add.length < tmp.contacts.length) note("duplicate", tmp.contacts.length - add.length);
		const room = LIMITS.contacts - m.contacts.length;
		if (add.length > room) {
			note("too_many_contacts");
			add = add.slice(0, Math.max(0, room));
		}
		if (!add.length) throw new RrError("empty", { notes: [...notes].map(([code, n]) => ({ code, n })) });
		for (const c of add) c.number = null;
		m.contacts.push(...add);
		numberAll(m);
		return result({ channels: 0, zones: 0, contacts: add.length });
	}

	// Channels. A talkgroup column (or a TX Contact named "TG 5000") names a group the codeplug may not have yet: made
	// first, so the channel finds it
	const rows = parseCsv(sp.text);
	const head = rows[0] ?? [];
	let ci = colOf(head, SHEET.contact);
	const ti = colOf(head, SHEET.tg), zi = colOf(head, SHEET.zone), ri = colOf(head, SHEET.rxOnly), ni = colOf(head, SHEET.name);
	const si = colOf(head, SHEET.ts);
	if (ci < 0 && ti >= 0) {
		ci = head.length;
		head.push("TX Contact");
	}
	let made = 0;
	const groupFor = (id, name) => {
		let g = m.contacts.find((x) => x.type === "group" && x.id === id);
		if (!g && m.contacts.length < LIMITS.contacts) {
			g = newContact({ name: shorten(name || `TG ${id}`, LIMITS.name), id, type: "group" });
			m.contacts.push(g);
			made++;
		}
		return g;
	};
	for (const r of rows.slice(1)) {
		if (ci < 0) break;
		const named = clean(r[ci] ?? "");
		const tg = ti >= 0 ? Number(clean(r[ti] ?? "")) : NaN;
		let g = null;
		if (Number.isInteger(tg) && tg > 0 && tg <= 0xFFFFFF) g = groupFor(tg, named);
		else if (named && !m.contacts.some((x) => x.name === named)) {
			const n = /^tg\s*(\d{1,8})$/i.exec(named);
			if (n) g = groupFor(Number(n[1]), named);
		}
		if (g) {
			numberAll(m);
			r[ci] = `#${g.number}`;
		}
	}
	const tmp = { ...m, channels: [] };
	const r = importTable(tmp, toCsv(rows), "channels");
	if (r.problems.length) note("sheet_problem", r.problems.length);
	// As a RadioReference table (17): a row whose frequency is outside the radio's bands is left out whole. A channel
	// without one (a trunked system's) stays: its frequency is the site's
	let list = tmp.channels.filter((c) => {
		if (!c.rxHz || (radioBandOk(c.rxHz) && radioBandOk(c.txHz || c.rxHz))) return true;
		if (extRxBand(c.rxHz)) {
			note("ext_rx");
			c.rxOnly = true;	// W2WFP P2.1: experimental receive, never transmit
			return true;
		}
		note("out_of_band");
		return false;
	});
	const room = LIMITS.channels - m.channels.length;
	if (list.length > room) {
		note("too_many_channels");
		list = list.slice(0, Math.max(0, room));
	}
	if (!list.length) throw new RrError("empty", { notes: [...notes].map(([code, n]) => ({ code, n })) });
	// Transmit as the sheet's own RX Only column says; a sheet without one comes in receive only, as a RadioReference
	// table does
	const zoneOf = new Map();
	for (const row of rows.slice(1)) if (ni >= 0 && zi >= 0) zoneOf.set(clean(row[ni] ?? ""), clean(row[zi] ?? ""));
	const out = [];
	for (const c of list) {
		c.number = null;
		c.w2sys = -1;
		c.w2link = null;
		if (ri < 0) {
			c.rxOnly = true;
			note("receive_only");
		}
		// W2WFP (w2wfp.md 39): a sheet that doesn't say the timeslot: a DMR repeater channel finds its own (Auto)
		if (si < 0 && c.mode === "dmr" && !c.kind && c.txHz && c.txHz !== c.rxHz && !c.dmo) {
			c.tsAuto = 1;
			note("ts_auto");
		}
		m.channels.push(c);
		out.push({ section: zoneOf.get(c.name) || "", c });
	}
	placeSystems(m, list, o);
	syncModes(m);
	numberAll(m);
	const zones = makeZones(m, out, { ...o, zones: o.zones && zi >= 0 }, note);
	numberAll(m);
	return result({ channels: list.length, zones, contacts: made });
}


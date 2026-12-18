// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The editing model: a whole codeplug as plain objects. Records keep their number (channel 1..1024, contact
// 1..1024, list 1..76, DTMF contact 1..63, APRS configuration 1..8) so an edit rewrites only what changed. References
// are the referenced objects themselves, so deleting or renumbering a record can't leave a reference pointing at the
// wrong one; a reference to a record that isn't stored stays a plain number, as read. encode() writes the model onto
// the image it came from and touches only records whose fields changed, so an unedited codeplug round-trips byte for
// byte.

import { CodeplugImage } from "./image.js";
import { PAGERS_MAX, PAGER_QCII, PAGER_ALERT_MAX, PAGER_ALERT_DEFAULT, PAGER_CODES_PER_CHANNEL, PAGER_GROUPS_MAX, PAGER_GROUP_LEN, pagerCodes, alertSoundError } from "./pagers.js";
import {
	LIMITS, CH_SIZE, bankBitmap, channelAddr, decodeChannel, encodeChannel, zoneLayout, decodeZone, encodeZone,
	ZONE_EXT, ZONE_EXT_CH, ZONE_EXT_SIZE,
	ZONE_BITMAP, ZONE_DATA, ZONE_LAYOUT, CONTACTS, CONTACT_SIZE, decodeContact, encodeContact, LIST_COUNTS, LISTS,
	LIST_SIZE, decodeList, encodeList, DTMF_CONTACTS, decodeDtmf, encodeDtmf, validDtmf, APRS_BASE, APRS_SIZE,
	decodeAprs, encodeAprs, decodeGeneral, encodeGeneral, VFO, LUCZ,
} from "./records.js";
import { parseTone, nameBytes } from "./fields.js";
import { readHeader } from "./iddb.js";
import { decodeKpg, encodeKpg, syncKpg } from "./kpg.js";
import { decodeContactModes, encodeContactModes, idOutOfRange, decodeContactSystems, encodeContactSystems, decodeContactColors, encodeContactColors } from "./contactmodes.js";
import { decodeNxdnAlias, encodeNxdnAlias } from "./nxdnalias.js";
import { decodeIdent, encodeIdent, validateIdent } from "./ident.js";
import { decodeFolders, encodeFolders } from "./contactfolders.js";
import { decodeScans, encodeScans, scanEntries, tidyScanLists, LISTS_MAX as SCAN_LISTS_MAX, CHANNELS_MAX as SCAN_CHANNELS_MAX } from "./scanlists.js";
import { decodeArea, keyValid, recordValid, KEYS, RECORD_KEYS, getValue, setValue, deleteValue, dedupe, putArea } from "./kv.js";
import { decodeModes, encodeModes, syncModes, removeModes, validateModes, modeAreaUse, MODE_LIMITS } from "./channelmodes.js";

const REFS = ["contact", "rxList", "aprs"];

// W2WFP (w2wfp.md 7): a talk group channel is a trunked kind (P25 trunk 3, DMR Tier III 1, Capacity Plus 5); every other
// kind is conventional. A zone holds at most LIMITS.zoneGroups (64) talk group channels, the rest of its LIMITS.zoneChannels
// (100) conventional ones; a stored zone over the limit still loads, and its scan follows the first 64
export const TALK_GROUP_KINDS = [1, 3, 5, 7];
export const isTalkGroupChannel = (c) => {
	const k = c?.kind || c?.w2link?.kind || 0;
	return TALK_GROUP_KINDS.includes(k);
};
export const zoneTalkGroups = (z) => (z?.channels ?? []).filter(isTalkGroupChannel).length;

export function decode(image) {
	const b = image.bytes;
	const m = {
		general: decodeGeneral(b),
		channels: [], vfo: [], zones: [], contacts: [], rxLists: [], dtmfContacts: [], aprs: [], systems: [], scanLists: [],
		iddb: readHeader(b),
		base: image,
	};
	for (let n = 1; n <= LIMITS.contacts; n++) {
		const c = decodeContact(b.subarray(CONTACTS + (n - 1) * CONTACT_SIZE, CONTACTS + n * CONTACT_SIZE));
		// W2WFP: a talkgroup has no timeslot of its own; the channel's decides (a stock override is dropped, and
		// cleared in the image on the next write)
		if (c) m.contacts.push({ number: n, ...c, ...(c.type === "private" ? {} : { timeslot: 0 }) });
	}
	for (let n = 1; n <= LIMITS.rxLists; n++) {
		const count = b[LIST_COUNTS + n - 1];
		if (count === 0 || count === 0xFF) continue;
		const l = decodeList(b.subarray(LISTS + (n - 1) * LIST_SIZE, LISTS + n * LIST_SIZE), count);
		m.rxLists.push({ number: n, name: l.name, contacts: l.contacts.map((x) => find(m.contacts, x)) });
	}
	for (let n = 1; n <= LIMITS.aprs; n++) {
		const a = decodeAprs(b.subarray(APRS_BASE + (n - 1) * APRS_SIZE, APRS_BASE + n * APRS_SIZE));
		if (a) m.aprs.push({ number: n, ...a });
	}
	for (let n = 1; n <= LIMITS.dtmfContacts; n++) {
		const d = decodeDtmf(b.subarray(DTMF_CONTACTS + (n - 1) * 32, DTMF_CONTACTS + n * 32));
		if (d) m.dtmfContacts.push({ number: n, ...d });
	}
	for (let n = 1; n <= LIMITS.channels; n++) {
		if (!channelUsed(b, n)) continue;
		const c = decodeChannel(b.subarray(channelAddr(n), channelAddr(n) + CH_SIZE));
		if (c) m.channels.push(followListen(linkRefs(m, { number: n, ...c })));
	}
	decodeModes(m, b);
	for (const a of VFO) {
		const c = decodeChannel(b.subarray(a, a + CH_SIZE));
		m.vfo.push(c ? linkRefs(m, c) : null);
	}
	const per = zoneLayout(b);
	const rec = 16 + 2 * per;
	for (let slot = 0; slot < LIMITS.zones; slot++) {
		if (!(b[ZONE_BITMAP + (slot >> 3)] & (1 << (slot & 7)))) continue;
		const r = b.subarray(ZONE_DATA + slot * rec, ZONE_DATA + (slot + 1) * rec);
		if (r[0] === 0x00 || r[0] === 0xFF) continue;
		const ea = ZONE_EXT + slot * ZONE_EXT_SIZE;
		const z = decodeZone(r, per, b.subarray(ea, ea + 2 * ZONE_EXT_CH));
		m.zones.push({ name: z.name, channels: z.channels.map((x) => find(m.channels, x)), slot });
	}
	decodeHideTg(m, b);	// W2WFP
	decodeTsAuto(m, b);	// W2WFP
	decodeMdc(m, b);	// W2WFP
	decodePagers(m, b);	// W2WFP: the Paging tab's pagers, and the channel each is given to
	decodeKpg(m, b);	// W2WFP: systems, personalities, linked copies
	decodeScans(m, b);	// W2WFP: scan lists, and the list each zone scans
	decodeContactModes(m, b);	// W2WFP: each contact's mode
	decodeContactSystems(m, b);	// W2WFP: each contact's trunked system
	decodeContactColors(m, b);	// W2WFP: each contact's color (w2wfp.md 38)
	decodeFolders(m, b);	// W2WFP: talkgroup and contact folders, radios' zones, channels' contact lists
	decodeNxdnAlias(m, b);	// W2WFP: the NXDN alias
	decodeIdent(m, b);	// W2WFP: the identity per zone (w2wfp.md 50)
	// W2WFP (w2wfp.md 47): the broadcast band is the radio's FM radio, not a channel. Channels there are dropped, so the
	// next write leaves them out; bcastRemoved says how many, for the editor's notice
	const bcast = m.channels.filter((c) => listenBand(c.rxHz) === "bcast");
	if (bcast.length) {
		remove(m, "channels", bcast);
		m.bcastRemoved = bcast.length;
	}
	return m;
}

export function empty() {
	return decode(CodeplugImage.blank());
}

// The names of the channels an image stores, by number
function channelNames(b) {
	const out = new Map();
	for (let n = 1; n <= LIMITS.channels; n++) {
		if (!channelUsed(b, n)) continue;
		const c = decodeChannel(b.subarray(channelAddr(n), channelAddr(n) + CH_SIZE));
		if (c) out.set(n, c.name);
	}
	return out;
}

function channelUsed(b, n) {
	const bank = Math.floor((n - 1) / 128), k = (n - 1) % 128;
	return (b[bankBitmap(bank) + (k >> 3)] & (1 << (k & 7))) !== 0;
}

function find(list, n) {
	return list.find((x) => x.number === n) || n;
}

function linkRefs(m, c) {
	c.contact = c.contact ? find(m.contacts, c.contact) : null;
	c.rxList = c.rxList ? find(m.rxLists, c.rxList) : null;
	c.aprs = c.aprs ? find(m.aprs, c.aprs) : null;
	return c;
}

// The number a reference stands for: the object's, a dangling number as read, or 0
export function refNumber(x) {
	return x == null ? 0 : typeof x === "number" ? x : x.number || 0;
}

// Every record of a table without a number, or with one another record already has, gets the lowest free number
export function assignNumbers(list, max) {
	const taken = new Set();
	const todo = [];
	for (const x of list) {
		if (Number.isInteger(x.number) && x.number >= 1 && x.number <= max && !taken.has(x.number)) taken.add(x.number);
		else todo.push(x);
	}
	let n = 1;
	for (const x of todo) {
		while (taken.has(n)) n++;
		x.number = n <= max ? n : null;
		taken.add(n);
	}
}

export function numberAll(m) {
	assignNumbers(m.channels, LIMITS.channels);
	assignNumbers(m.contacts, LIMITS.contacts);
	assignNumbers(m.rxLists, LIMITS.rxLists);
	assignNumbers(m.dtmfContacts, LIMITS.dtmfContacts);
	assignNumbers(m.aprs, LIMITS.aprs);
	assignNumbers(m.systems ??= [], MODE_LIMITS.systems);
	assignNumbers(m.scanLists ??= [], SCAN_LISTS_MAX);	// W2WFP: a new scan list's number (w2wfp.md 18.2)
}

function same(a, b, keys) {
	if (!a) return false;
	return keys.every((k) => a[k] === b[k] || (typeof a[k] === "number" && Math.abs(a[k] - b[k]) < 0.00005));
}

const CHANNEL_KEYS = [
	"name", "rxHz", "txHz", "mode", "power", "tot", "rxTone", "txTone", "bw", "rxOnly", "allSkip", "zoneSkip", "vox",
	"squelch", "colorCode", "timeslot", "contact", "rxList", "aprs", "dmrId", "noBeep", "noEco", "dmo", "groupScan", "roam",
	"aliasTs1", "aliasTs2", "useLocation", "lat", "lon", "sfr", "sfrA", "sfrB", "toneBurst",
	"acceptBadCrc",
];

function flatChannel(c) {
	const out = { ...c };
	for (const k of REFS) out[k] = refNumber(c[k]);
	return out;
}

function putChannel(r, c) {
	const flat = flatChannel(c);
	if (!same(decodeChannel(r), flat, CHANNEL_KEYS)) encodeChannel(flat, r);
}

// The model written onto a copy of the image it was decoded from: the new image
export function encode(m) {
	numberAll(m);
	const img = m.base.clone();
	const b = img.bytes;

	// Channels: records first, then the in-use bitmaps. A channel of a kind keeps its safe stand-in record
	syncKpg(m);	// W2WFP: linked copies follow their personalities, systems' shared settings
	syncModes(m);
	const bits = new Uint8Array(LIMITS.channels / 8);
	for (const c of m.channels) {
		if (!c.number) continue;
		bits[(c.number - 1) >> 3] |= 1 << ((c.number - 1) & 7);
		putChannel(b.subarray(channelAddr(c.number), channelAddr(c.number) + CH_SIZE), c);
	}
	for (let bank = 0; bank < 8; bank++) b.set(bits.subarray(bank * 16, bank * 16 + 16), bankBitmap(bank));
	encodeHideTg(m, b);
	encodeTsAuto(m, b);
	encodeMdc(m, b);	// W2WFP
	encodePagers(m, b);	// W2WFP: the pagers, after the channels have their numbers
	encodeKpg(m, b);
	encodeScans(m, b);	// W2WFP: scan lists, after the channels have their numbers
	encodeContactModes(m, b);	// W2WFP: each contact's mode, after the contacts have their numbers
	encodeContactSystems(m, b);	// W2WFP: each contact's trunked system
	encodeContactColors(m, b);	// W2WFP: each contact's color (w2wfp.md 38)
	encodeFolders(m, b, LIMITS);	// W2WFP: folders, zones, contact lists
	encodeNxdnAlias(m, b);	// W2WFP: the NXDN alias
	encodeIdent(m, b, LIMITS.zones);	// W2WFP: the identity per zone (w2wfp.md 50)
	m.vfo.forEach((c, i) => c && putChannel(b.subarray(VFO[i], VFO[i] + CH_SIZE), c));

	// Zones: packed into slots 0..n-1 in model order. A record is 0xB0 (80 channels) or 0x30 (the 16-channel layout),
	// and the slots are spaced by that record: writing them 0xB0 apart in a 0x30 table lands every zone after the first
	// in the wrong record and scrambles the codeplug. The layout is not converted: a 16-channel table is rewritten whole
	const per = zoneLayout(b);
	const zrec = 16 + 2 * per;
	if (per !== 80 && m.zones.length) b.fill(0, ZONE_DATA, ZONE_DATA + LIMITS.zones * zrec);
	const zones = m.zones.slice(0, LIMITS.zones);
	zones.forEach((z, slot) => {
		const r = b.subarray(ZONE_DATA + slot * zrec, ZONE_DATA + (slot + 1) * zrec);
		const ea = ZONE_EXT + slot * ZONE_EXT_SIZE;
		const ext = b.subarray(ea, ea + 2 * ZONE_EXT_CH);
		const want = { name: z.name, channels: z.channels.map(refNumber).filter((n) => n) };
		const have = decodeZone(r, per, ext);
		if (!have || have.name !== want.name || have.channels.join() !== want.channels.join()) encodeZone(want, r, ext);
		z.slot = slot;
	});
	// 0x806F is the second zone's last name byte in the 16-channel layout, and the marker the layout is read from: it
	// stays 0xFF there, whatever that name held (its 16th byte has no room of its own in that layout)
	if (per !== 80) b[ZONE_LAYOUT] = 0xFF;
	for (let slot = 0; slot < LIMITS.zones; slot++) {
		const a = ZONE_BITMAP + (slot >> 3), bit = 1 << (slot & 7);
		b[a] = slot < zones.length ? b[a] | bit : b[a] & ~bit;
	}

	// Contacts: a number without a contact is erased, as the radio deletes one
	const contacts = new Map(m.contacts.filter((c) => c.number).map((c) => [c.number, c]));
	for (let n = 1; n <= LIMITS.contacts; n++) {
		const r = b.subarray(CONTACTS + (n - 1) * CONTACT_SIZE, CONTACTS + n * CONTACT_SIZE);
		const c = contacts.get(n), have = decodeContact(r);
		if (c && c.type !== "private") c.timeslot = 0;	// W2WFP: the channel's timeslot, never a talkgroup's
		if (c && !same(have, c, ["name", "id", "type", "timeslot"])) encodeContact(c, r);
		else if (!c && have) r.fill(0xFF);
	}

	// RX group lists: the record, then the count that makes it visible
	const lists = new Map(m.rxLists.filter((l) => l.number).map((l) => [l.number, l]));
	for (let n = 1; n <= LIMITS.rxLists; n++) {
		const r = b.subarray(LISTS + (n - 1) * LIST_SIZE, LISTS + n * LIST_SIZE);
		const l = lists.get(n), count = b[LIST_COUNTS + n - 1];
		if (!l) {
			if (count !== 0 && count !== 0xFF) b[LIST_COUNTS + n - 1] = 0;
			continue;
		}
		const want = { name: l.name, contacts: l.contacts.map(refNumber).filter((x) => x).slice(0, 32) };
		const have = count !== 0 && count !== 0xFF ? decodeList(r, count) : null;
		if (!have || have.name !== want.name || have.contacts.join() !== want.contacts.join()) {
			encodeList(want, r);
			b[LIST_COUNTS + n - 1] = want.contacts.length + 1;
		}
	}

	const dtmf = new Map(m.dtmfContacts.filter((d) => d.number).map((d) => [d.number, d]));
	for (let n = 1; n <= LIMITS.dtmfContacts; n++) {
		const r = b.subarray(DTMF_CONTACTS + (n - 1) * 32, DTMF_CONTACTS + n * 32);
		const d = dtmf.get(n), have = decodeDtmf(r);
		if (d && !same(have, d, ["name", "code"])) encodeDtmf(d, r);
		else if (!d && have) r[0] = 0xFF;
	}

	const aprs = new Map(m.aprs.filter((a) => a.number).map((a) => [a.number, a]));
	for (let n = 1; n <= LIMITS.aprs; n++) {
		const r = b.subarray(APRS_BASE + (n - 1) * APRS_SIZE, APRS_BASE + n * APRS_SIZE);
		const a = aprs.get(n), have = decodeAprs(r);
		const keys = ["name", "ssid", "lat", "lon", "path1", "path2", "symTable", "symCode", "comment", "txHz", "baud300",
			"useFixed", "qsy", "silent", "ambiguity"];
		if (a && !same(have, a, keys)) encodeAprs(a, r);
		else if (!a && have) r[0] = 0xFF;
	}

	encodeGeneral(m.general, b);
	// the modes' records after the records they name (channel-modes.md 2.4: the record first, then its tag)
	encodeModes(m, b, () => channelNames(m.base.bytes));
	fixLucz(b, m);
	return img;
}

// The last used channel of each zone (7.3.10) must stay inside the zone; All Channels' must be a stored channel
function fixLucz(b, m) {
	if (String.fromCharCode(...b.subarray(LUCZ, LUCZ + 4)) !== "LUCZ") return;
	m.zones.forEach((z, slot) => {
		if (b[LUCZ + 4 + slot] >= z.channels.length) b[LUCZ + 4 + slot] = 0;
	});
	const all = b[LUCZ + 72] | (b[LUCZ + 73] << 8);
	if (!m.channels.some((c) => c.number === all + 1)) {
		b[LUCZ + 72] = 0;
		b[LUCZ + 73] = 0;
	}
}

// --- Editing helpers ---

export function newChannel(fields = {}) {
	return {
		number: null, name: "", rxHz: 446006250, txHz: 446006250, mode: "fm", power: 0, tot: 0, rxTone: "",
		txTone: "", bw: 12.5, rxOnly: false, allSkip: false, zoneSkip: false, hideTg: false, tsAuto: 0, mdc: 0, vox: false, squelch: 0, colorCode: 1,
		timeslot: 1, contact: null, rxList: null, aprs: null, dmrId: 0, noBeep: false, noEco: false, dmo: false, groupScan: false,
		roam: false, aliasTs1: 0, aliasTs2: 0, useLocation: false, lat: 0, lon: 0, sfr: false, sfrA: 0, sfrB: 0,
		toneBurst: false, acceptBadCrc: false, kind: 0, w2sys: -1, w2link: null, ...fields,
	};
}

export function newContact(fields = {}) {
	return { number: null, name: "", id: 0, type: "group", timeslot: 0, ...fields };
}

// Remove records and every reference to them
export function remove(m, table, items) {
	const gone = new Set(items);
	m[table] = m[table].filter((x) => !gone.has(x));
	removeModes(m, table, gone);
	if (table === "channels") {
		for (const z of m.zones) z.channels = z.channels.filter((c) => !gone.has(c));
		tidyScanLists(m, gone);	// W2WFP: and from every scan list
	} else if (table === "contacts") {
		for (const c of [...m.channels, ...m.vfo]) if (c && gone.has(c.contact)) c.contact = null;
		for (const l of m.rxLists) l.contacts = l.contacts.filter((c) => !gone.has(c));
	} else if (table === "rxLists") {
		for (const c of [...m.channels, ...m.vfo]) if (c && gone.has(c.rxList)) c.rxList = null;
	} else if (table === "aprs") {
		for (const c of [...m.channels, ...m.vfo]) if (c && gone.has(c.aprs)) c.aprs = null;
	}
}

// W2WFP (w2wfp.md 45): the channels that carry exactly the same information. Every stored field but the number has to
// match — frequency, mode, tones, contact, bandwidth, power, name — so two channels on one frequency that differ in
// anything at all are two channels and both stay. Returns the copies to drop; the first of each set is the one kept
export function duplicateChannels(m) {
	const seen = new Set();
	const dup = [];
	for (const c of m.channels) {
		const k = channelFingerprint(c);
		if (seen.has(k)) dup.push(c);
		else seen.add(k);
	}
	return dup;
}

// Everything a channel stores but its number, in one string, field order fixed so the same channel always gives the same
function channelFingerprint(c) {
	const out = [];
	for (const k of Object.keys(c).sort()) {
		if (k === "number") continue;
		const v = c[k];
		out.push(k, v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
	}
	return out.join("\u0001");
}

// --- Receive-only bands ---

// W2WFP P2.1 (radio-features.md 6.2): the experimental receive range for 700/800 MHz public safety, past the rated
// bands, heard only once RX past bands is on in the radio's Settings > Advanced (after its disclaimer). The US cellular
// bands are left out. Receive only: the radio never transmits there
export const EXT_RX_HZ = [[740000000, 823999999], [849000001, 868999999]];
export const extRxBand = (hz) => EXT_RX_HZ.some(([lo, hi]) => hz >= lo && hz <= hi);

// The bands an FM channel only listens on (docs/spec/airband-and-broadcast.md): the air band, received in AM, and
// broadcast FM, played on the broadcast receiver. The frequency decides; the codeplug stores an FM channel. A radio
// without the receiver for one hears nothing there, and none transmits there. "air", "bcast" or null
export const AIR_HZ = [108000000, 137000000], BCAST_HZ = [65000000, 108000000];
export function listenBand(hz) {
	if (hz >= AIR_HZ[0] && hz < AIR_HZ[1]) return "air";
	if (hz >= BCAST_HZ[0] && hz < BCAST_HZ[1]) return "bcast";
	return null;
}

// W2WFP P line (w2wfp.md 53): the FRS/GMRS frequencies of 47 CFR Part 95, which transmit in FM only. The radio
// refuses a DMR, P25 or NXDN PTT there, so the editor refuses to write such a channel unless it is RX only
export const PART95_HZ = [[462550000, 462725000], [467550000, 467725000]];
export const part95Band = (hz) => PART95_HZ.some(([lo, hi]) => hz >= lo && hz <= hi);

// The bands a channel tunes (boards/dm32/board.c): the two transmit bands and the air band. A channel outside them is
// one the radio could never tune, so an import leaves its row out instead of adding a channel that can only sit there
// out of band. The broadcast band (BCAST_HZ) is the radio's FM radio, never a channel (w2wfp.md 47)
export const RADIO_BANDS_HZ = [[108000000, 137000000], [136000000, 174000000], [400000000, 480000000]];
export const radioBandOk = (hz) => RADIO_BANDS_HZ.some(([lo, hi]) => hz >= lo && hz <= hi);

// A channel whose RX is in a listen band is RX only with TX on RX, as the radio's channel editor saves it: no stray TX
// frequency from before (a channel read, imported or edited elsewhere) is shown, exported or written. A TX frequency
// in a listen band makes the channel RX only too. Returns c
export function followListen(c) {
	if (listenBand(c.rxHz)) {
		c.rxOnly = true;
		c.txHz = c.rxHz;
	} else if (listenBand(c.txHz)) c.rxOnly = true;	// no radio transmits there: the channel is RX only
	return c;
}

// --- Validation ---

// Problems as {level: "error" | "warning", table, item, field, code, params}; the page words them
export function validate(m, { bands = null, features = null } = {}) {
	const out = [];
	const err = (table, item, field, code, params = {}) => out.push({ level: "error", table, item, field, code, params });
	const warn = (table, item, field, code, params = {}) => out.push({ level: "warning", table, item, field, code, params });
	const g = m.general;
	if (!g.dmrId) warn("general", null, "dmrId", "no_dmr_id");
	else if (g.dmrId > 0xFFFFFF) err("general", null, "dmrId", "id_range");
	if (g.radioName.length > LIMITS.radioName) err("general", null, "radioName", "too_long", { max: LIMITS.radioName });
	validateIdent(m, err);	// W2WFP (w2wfp.md 50)
	// the settings area's keys (codeplug-settings.md 3): null is an absent key
	const areaKeys = KEYS.filter((row) => g[row.name] != null);
	for (const row of areaKeys) {
		if (!keyValid(row, g[row.name])) err("general", null, row.name, "range", { min: row.min, max: row.max });
	}
	const recKeys = RECORD_KEYS.filter((row) => g[row.name] != null);
	for (const row of recKeys) {
		if (!recordValid(row, g[row.name])) err("general", null, row.name, "sig_range", { hz: 3400, ms: 900 });
	}
	// an area of a version the editor doesn't know reads as empty and is never written: a value set here is lost
	if ((areaKeys.length || recKeys.length) && m.base && decodeArea(m.base.bytes).state === "newer") warn("general", null, (areaKeys[0] || recKeys[0]).name, "settings_area_newer");

	const counts = [["channels", LIMITS.channels], ["contacts", LIMITS.contacts], ["rxLists", LIMITS.rxLists],
		["zones", LIMITS.zones], ["dtmfContacts", LIMITS.dtmfContacts], ["aprs", LIMITS.aprs]];
	for (const [t, max] of counts) if (m[t].length > max) err(t, null, null, "too_many", { max, count: m[t].length });

	for (const c of m.channels) {
		if (!c.name) err("channels", c, "name", "no_name");
		if (nameBytes(c.name) > LIMITS.name) err("channels", c, "name", "too_long", { max: LIMITS.name });
		for (const f of ["rxHz", "txHz"]) {
			if (!(c[f] > 0 && c[f] < 1e9)) err("channels", c, f, "bad_freq");
			else if (bands && !bands.some(([lo, hi]) => c[f] >= lo && c[f] <= hi) && !extRxBand(c[f])) warn("channels", c, f, "out_of_band");
		}
		// W2WFP P2.1: experimental receive (700/800 MHz): heard only with RX past bands on, never transmitted on
		if (extRxBand(c.rxHz)) warn("channels", c, "rxHz", "ext_rx");
		for (const f of ["rxTone", "txTone"]) if (parseTone(c[f]) === null) err("channels", c, f, "bad_tone");
		if (c.colorCode < 0 || c.colorCode > 15) err("channels", c, "colorCode", "range", { min: 0, max: 15 });
		if (c.mode === "dmr" && !c.kind && !c.contact && !c.rxOnly) warn("channels", c, "contact", "no_contact");
		const band = listenBand(c.rxHz);
		if (band && c.mode === "dmr") warn("channels", c, "mode", `listen_dmr_${band}`);
		if (c.mode !== "fm" && !c.kind && !c.rxOnly && part95Band(c.txHz)) err("channels", c, "mode", "part95_fm_only");
		for (const k of REFS) if (typeof c[k] === "number") warn("channels", c, k, "dangling", { number: c[k] });
		if (c.dmrId > 0xFFFFFF) err("channels", c, "dmrId", "id_range");
	}
	// W2WFP pagers (paging.md 3): the radio arms a channel's tone decoder only for the pager that channel is given, so a
	// pager no channel answers is one whose tones are typed and never heard
	(m.pagers ?? []).forEach((p, i) => {
		if (!m.channels.some((c) => pagerCodes(c).includes(i))) warn("w2pager", null, null, "pager_unused", { n: i + 1, name: p.name ? ` \u201c${p.name}\u201d` : "" });
	});

	const names = new Map();
	for (const c of m.channels) names.set(c.name, (names.get(c.name) || 0) + 1);
	for (const c of m.channels) if (c.name && names.get(c.name) > 1) warn("channels", c, "name", "duplicate");

	for (const z of m.zones) {
		if (!z.name) err("zones", z, "name", "no_name");
		if (nameBytes(z.name) > LIMITS.name) err("zones", z, "name", "too_long", { max: LIMITS.name });
		// A zone holds what its stock record takes (80 channels, or 16 in the older layout) plus the extension's 20, up to
		// LIMITS.zoneChannels (records.js zoneLayout, ZONE_EXT)
		const zoneMax = m.base ? Math.min(zoneLayout(m.base.bytes) + ZONE_EXT_CH, LIMITS.zoneChannels) : LIMITS.zoneChannels;
		if (z.channels.length > zoneMax) err("zones", z, "channels", "too_many", { max: zoneMax, count: z.channels.length });
		const groups = zoneTalkGroups(z);
		if (groups > LIMITS.zoneGroups) err("zones", z, "channels", "too_many_groups", { max: LIMITS.zoneGroups, count: groups });
		if (!z.channels.length) warn("zones", z, "channels", "empty");
	}
	for (const c of m.contacts) {
		if (!c.name) err("contacts", c, "name", "no_name");
		if (nameBytes(c.name) > LIMITS.name) err("contacts", c, "name", "too_long", { max: LIMITS.name });
		if (c.type !== "all" && !(c.id >= 1 && c.id <= 0xFFFFFF)) err("contacts", c, "id", "id_range");
		else {
			const r = idOutOfRange(c);	// W2WFP: an NXDN or P25 contact's ID in its mode's range (w2wfp.md 20)
			if (r) err("contacts", c, "id", "id_mode_range", { min: r[0], max: r[1], mode: (c.mode ?? "any").toUpperCase() });
		}
	}
	for (const l of m.rxLists) {
		if (!l.name) err("rxLists", l, "name", "no_name");
		if (l.contacts.length > LIMITS.rxListContacts) err("rxLists", l, "contacts", "too_many", { max: LIMITS.rxListContacts, count: l.contacts.length });
	}
	for (const d of m.dtmfContacts) {
		if (!d.name) err("dtmfContacts", d, "name", "no_name");
		if (!validDtmf(d.code)) err("dtmfContacts", d, "code", "bad_dtmf");
	}
	for (const a of m.aprs) {
		if (!a.name) err("aprs", a, "name", "no_name");
		if (nameBytes(a.name) > LIMITS.aprsName) err("aprs", a, "name", "too_long", { max: LIMITS.aprsName });
		if (nameBytes(a.comment) > LIMITS.aprsComment) err("aprs", a, "comment", "too_long", { max: LIMITS.aprsComment });
	}
	// W2WFP (docs/spec/w2wfp.md 18): scan lists. A priority channel outside its list is never checked, and a reference to
	// a channel the codeplug doesn't store (another tool's) is never scanned
	for (const l of m.scanLists ?? []) {
		if (!l.name) err("scanLists", l, "name", "no_name");
		if (nameBytes(l.name) > LIMITS.name) err("scanLists", l, "name", "too_long", { max: LIMITS.name });
		if (!l.channels.length) err("scanLists", l, "channels", "scan_empty");
		if (l.channels.length > SCAN_CHANNELS_MAX) err("scanLists", l, "channels", "too_many", { max: SCAN_CHANNELS_MAX, count: l.channels.length });
		for (const c of l.channels) if (typeof c === "number") err("scanLists", l, "channels", "scan_gone", { number: c });
		// W2WFP (w2wfp.md 18.3): the radio tunes a stop by its zone, so a channel no zone holds is passed over
		for (const c of l.channels) {
			if (typeof c !== "number" && !m.zones.some((z) => z.channels.includes(c))) {
				warn("scanLists", l, "channels", "scan_no_zone", { name: c.name });
			}
		}
		for (const [field, p] of [["p1", l.p1], ["p2", l.p2]]) {
			if (!p || p.kind === "none" || p.kind === undefined) continue;
			if (p.kind !== "channel") continue;	// the selected channel: whatever the radio is on
			if (!p.ch) err("scanLists", l, field, "scan_priority");
			else if (typeof p.ch === "number") err("scanLists", l, field, "scan_gone", { number: p.ch });
			else if (!l.channels.includes(p.ch)) err("scanLists", l, field, "scan_priority");
		}
	}
	for (const z of m.zones) {
		if (z.scanList && !(m.scanLists ?? []).includes(z.scanList)) err("zones", z, "scanList", "scan_list_gone");
	}
	validateModes(m, err, warn, { features, baseNames: () => (m.base ? channelNames(m.base.bytes) : new Map()) });
	// The settings area's size (kv.js encodeArea throws "codeplug settings area full"): the lists' keys are counted with
	// every other family's, so a codeplug that grew past its sector is a Problem before the save fails
	if (m.base && decodeArea(m.base.bytes).state !== "newer") {
		const use = modeAreaUse(m, m.base.bytes, () => channelNames(m.base.bytes), (entries) => scanEntries(m, entries));
		if (use.used > use.max) warn("general", null, null, "settings_area_full", { used: use.used, max: use.max });
	}
	return out;
}

// W2WFP (docs/spec/w2wfp.md 4): the channels that hide the talkgroup in simple mode, a bitmap in the settings area
// (key 0x8006): bit n - 1 is channel n. Read into each channel's hideTg; written only when it changed, and removed when
// no channel hides it
export const W2_HIDE_TG = 0x8006;

export function decodeHideTg(m, b) {
	const v = getValue(decodeArea(b).entries, W2_HIDE_TG);
	for (const c of m.channels) {
		const i = c.number - 1;
		c.hideTg = !!v && i >= 0 && (i >> 3) < v.length && ((v[i >> 3] >> (i & 7)) & 1) === 1;
	}
}

function encodeHideTg(m, b) {
	const bits = new Uint8Array(LIMITS.channels / 8);
	for (const c of m.channels) if (c.number && c.hideTg) bits[(c.number - 1) >> 3] |= 1 << ((c.number - 1) & 7);
	let n = bits.length;
	while (n > 0 && bits[n - 1] === 0) n--;
	const want = bits.slice(0, n);
	const area = decodeArea(b);
	const have = getValue(area.entries, W2_HIDE_TG);
	if ((have == null && n === 0) || (have != null && have.length === n && have.every((x, i) => x === want[i]))) return;
	if (area.state === "newer") return;
	const entries = dedupe(area.entries);
	putArea(b, n === 0 ? deleteValue(entries, W2_HIDE_TG) : setValue(entries, W2_HIDE_TG, want));
}

// W2WFP (docs/spec/w2wfp.md 39): Auto timeslot, key 0x8039, two bits a channel (channel n at bits 2(n-1)): 0 as
// programmed, 1 Auto with no slot learned, 2 Auto on TS1, 3 Auto on TS2. The radio writes 2 or 3 when a call shows the
// slot, so reading the radio back shows what it learned. Read into each channel's tsAuto; written only when it
// changed, and removed when no channel is Auto
export const W2_TS_AUTO = 0x8039;

export function decodeTsAuto(m, b) {
	const v = getValue(decodeArea(b).entries, W2_TS_AUTO);
	for (const c of m.channels) {
		const i = c.number - 1;
		c.tsAuto = v && i >= 0 && (i >> 2) < v.length ? (v[i >> 2] >> (2 * (i & 3))) & 3 : 0;
	}
}

function encodeTsAuto(m, b) {
	const bits = new Uint8Array(LIMITS.channels / 4);
	for (const c of m.channels) {
		const a = c.mode === "dmr" && !c.kind ? (c.tsAuto ?? 0) & 3 : 0;
		if (c.number && a) bits[(c.number - 1) >> 2] |= a << (2 * ((c.number - 1) & 3));
	}
	let n = bits.length;
	while (n > 0 && bits[n - 1] === 0) n--;
	const want = bits.slice(0, n);
	const area = decodeArea(b);
	const have = getValue(area.entries, W2_TS_AUTO);
	if ((have == null && n === 0) || (have != null && have.length === n && have.every((x, i) => x === want[i]))) return;
	if (area.state === "newer") return;
	const entries = dedupe(area.entries);
	putArea(b, n === 0 ? deleteValue(entries, W2_TS_AUTO) : setValue(entries, W2_TS_AUTO, want));
}

// W2WFP (docs/spec/mdc1200.md 4): MDC-1200 on an FM channel. One settings-area key, a byte a channel: 0x803D the mode
// (0 off, 1 on PTT press, 2 on release, 3 both). A burst carries the radio's own ID, one for the whole radio (0x803C),
// so a channel no longer keeps one: 0x803E is the per-channel ID of earlier versions, read as absent and dropped by the
// next save. A channel that isn't plain FM keeps no mode
export const W2_MDC = 0x803D;
export const W2_MDC_CHID = 0x803E;

export function decodeMdc(m, b) {
	const area = decodeArea(b);
	const mode = getValue(area.entries, W2_MDC);
	for (const c of m.channels) {
		const i = c.number - 1;
		c.mdc = mode && i >= 0 && i < mode.length ? mode[i] & 3 : 0;
	}
}

// W2WFP (docs/spec/paging.md 3): the codeplug's pagers, built on the Paging tab and given to channels. Pager i is key
// 0x0B00 + i, the fourteen byte record core/radio/pager.h documents (a page of two, three or four tones); their names are key 0x8044 (a count, then a length and
// the UTF-8 bytes each), and the channel that uses one is key 0x8045's byte n - 1, pager + 1 (0: none). The list is
// contiguous: the first absent record ends it, and every key past the list is deleted
export const W2_PAGER = 0x0B00;
export const W2_PAGER_NAMES = 0x8044;
export const W2_PAGER_CH = 0x8045;
// A channel of two or more page codes names a page group (paging.md 3.1): key 0x804B's byte n - 1 is the group + 1, and
// group g is an eleven byte record at 0x8060 + g (a count, then up to ten pager indexes + 1)
export const W2_PAGER_CHG = 0x804B;
export const W2_PAGER_GROUP = 0x8060;
// The alert sound (docs/spec/paging.md 5): a count of tones (1-3), then each tone's frequency and length, u16 LE each
export const W2_PAGER_ALERT = 0x8046;

function pagerOfRecord(v) {
	const u16 = (i) => (v[i] ?? 0) | ((v[i + 1] ?? 0) << 8);
	// byte 1 says how many tones past A the page has: 0 for two (a ten byte record reads as this), 1 for three, 2 for four
	const extra = (v[1] ?? 0) & 3;
	// A twenty-two byte record (pager.h version 3) carries each length in sixteen bits, so a tone may run 60 s: a zero
	// there keeps what bytes 8 and 9 said, or the standard, as an older record has it
	const v3 = v.length >= 22;
	const len16 = (i, older) => (v3 && u16(i) ? u16(i) : older);
	// A cap code belongs to a QCII page: on a two-tone page that byte pair is a leftover (the editor's default), and the
	// tones are the page, so it reads as none
	// A version 4 record names the tones it is sent with (a Kenwood's Encode tones) past the lengths: 0 is the pair
	// the page listens for, which is what every older record means
	const v4 = v.length >= 26;
	return { kind: (v[0] >> 1) & 3, cap: ((v[0] >> 1) & 3) === PAGER_QCII ? u16(2) : 0, aHz10: u16(4), bHz10: u16(6),
		aLen: len16(14, v[8] ?? 0), bLen: len16(16, v[9] ?? 0), cLen: v3 ? u16(18) : 0, dLen: v3 ? u16(20) : 0,
		cHz10: extra >= 1 ? u16(10) : 0, dHz10: extra >= 2 ? u16(12) : 0,
		encAHz10: v4 ? u16(22) : 0, encBHz10: v4 ? u16(24) : 0, name: "" };
}

function pagerRecord(p) {
	// pager.h PAGER_REC_LEN (26, version 4): tones C and D after the two a version 1 record held, the four lengths,
	// then the encode pair a Kenwood's Encode section sets
	const out = new Uint8Array(26);
	out[0] = ((Number(p.kind) & 3) << 1) | 1;	// on, and the kind
	const extra = p.dHz10 ? 2 : p.cHz10 ? 1 : 0;
	out[1] = extra;
	// Only a QCII page carries a cap code: a two-tone page writes 0 there, so the record never leaves the radio a cap code
	// to ignore (an older editor's leftover is dropped the next time the codeplug is written)
	out[2] = Number(p.kind) === PAGER_QCII ? p.cap & 0xFF : 0;
	out[3] = Number(p.kind) === PAGER_QCII ? (p.cap >> 8) & 0xFF : 0;
	out[4] = (p.aHz10 ?? 0) & 0xFF;
	out[5] = ((p.aHz10 ?? 0) >> 8) & 0xFF;
	out[6] = (p.bHz10 ?? 0) & 0xFF;
	out[7] = ((p.bHz10 ?? 0) >> 8) & 0xFF;
	out[8] = Math.min(p.aLen ?? 0, 255);	// 25.5 s, what a record's first fourteen bytes can say
	out[9] = Math.min(p.bLen ?? 0, 255);
	if (extra >= 1 && p.cHz10) {
		out[10] = p.cHz10 & 0xFF;
		out[11] = (p.cHz10 >> 8) & 0xFF;
	}
	if (extra >= 2 && p.dHz10) {
		out[12] = p.dHz10 & 0xFF;
		out[13] = (p.dHz10 >> 8) & 0xFF;
	}
	// The four lengths as version 3 holds them (100 ms units, sixteen bits each): bytes 8 and 9 keep what an older
	// firmware reads, 25.5 s at most, and 0 is the standard for A and B and tone B's length for C and D
	const w16 = (at, v) => { out[at] = v & 0xFF; out[at + 1] = (v >> 8) & 0xFF; };
	const units = (v, max) => Math.min(Number(v) || 0, max);
	w16(14, units(p.aLen, 600));
	w16(16, units(p.bLen, 600));
	w16(18, extra >= 1 && p.cHz10 ? units(p.cLen, 600) : 0);
	w16(20, extra >= 2 && p.dHz10 ? units(p.dLen, 600) : 0);
	// The tones the page is sent with, where they are its own (0: the tones it listens for). A tone off the band is not
	// written, so the record never asks the radio for something it will not play
	const hz = (v) => (v >= 2000 && v <= 30000 ? v : 0);
	w16(22, hz(Number(p.encAHz10) || 0));
	w16(24, hz(Number(p.encBHz10) || 0));
	return out;
}

export function decodePagers(m, b) {
	const entries = decodeArea(b).entries;
	m.pagers = [];
	for (let i = 0; i < PAGERS_MAX; i++) {
		const v = getValue(entries, W2_PAGER + i);
		if (!v || !v.length || !(v[0] & 1)) break;
		m.pagers.push(pagerOfRecord(v));
	}
	const names = getValue(entries, W2_PAGER_NAMES);
	if (names && names.length) {
		let at = 1;
		for (let i = 0; i < names[0] && i < m.pagers.length; i++) {
			const n = names[at++] ?? 0;
			m.pagers[i].name = new TextDecoder().decode(names.subarray(at, at + n));
			at += n;
		}
	}
	// the alert sound: a record the radio can play, else the radio's own
	m.pagerAlert = [];
	const snd = getValue(entries, W2_PAGER_ALERT);
	if (snd && snd.length >= 1) {
		const list = [];
		for (let i = 0; i < Math.min(snd[0], PAGER_ALERT_MAX); i++) {
			const at = 1 + 4 * i;
			if (at + 3 >= snd.length) break;
			list.push({ hz: snd[at] | (snd[at + 1] << 8), ms: snd[at + 2] | (snd[at + 3] << 8) });
		}
		if (snd[0] >= 1 && snd[0] <= PAGER_ALERT_MAX && !alertSoundError(list)) m.pagerAlert = list;
	}
	const assign = getValue(entries, W2_PAGER_CH);
	const chg = getValue(entries, W2_PAGER_CHG);
	// The group records, read once: a channel's byte picks one
	const groups = [];
	if (chg) {
		for (let i = 0; i < PAGER_GROUPS_MAX; i++) {
			const v = getValue(entries, W2_PAGER_GROUP + i);
			if (!v || !v.length) break;
			groups.push(v);
		}
	}
	for (const c of m.channels) {
		delete c.pager;
		delete c.pagers;
		const codes = [];
		const g = chg && c.number ? (chg[c.number - 1] ?? 0) : 0;
		const rec = g >= 1 ? groups[g - 1] : null;
		if (rec) {
			const n = Math.min(rec[0] ?? 0, PAGER_CODES_PER_CHANNEL);
			for (let i = 0; i < n && 1 + i < rec.length; i++) {
				const k = rec[1 + i] - 1;
				if (k >= 0 && k < m.pagers.length && !codes.includes(k)) codes.push(k);
			}
		}
		// A group wins over the single byte, which is what the firmware does too
		if (!codes.length && assign && c.number) {
			const k = (assign[c.number - 1] ?? 0) - 1;
			if (k >= 0 && k < m.pagers.length) codes.push(k);
		}
		if (codes.length) {
			c.pagers = codes;
			if (codes.length === 1) c.pager = codes[0];
		}
	}
}

function encodePagers(m, b) {
	const area = decodeArea(b);
	if (area.state === "newer") return;
	const have = dedupe(area.entries);
	let entries = have;
	const list = m.pagers ?? [];
	// the definitions: the keys past the list go
	const stale = [];
	for (const e of have) if (e.key >= W2_PAGER && e.key < W2_PAGER + PAGERS_MAX && e.key - W2_PAGER >= list.length) stale.push(e.key);
	for (const k of stale) entries = deleteValue(entries, k);
	list.forEach((p, i) => (entries = setValue(entries, W2_PAGER + i, pagerRecord(p))));
	// names, and the channel each pager is given to
	if (list.length) {
		const out = [list.length];
		for (const p of list) {
			const text = [...new TextEncoder().encode(String(p.name ?? "").slice(0, 16))];
			out.push(text.length, ...text);
		}
		entries = setValue(entries, W2_PAGER_NAMES, Uint8Array.from(out));
	} else {
		entries = deleteValue(entries, W2_PAGER_NAMES);
	}
	// the alert sound: default (or nothing) means no key, so the radio plays its own
	const snd = m.pagerAlert ?? [];
	if (snd.length && !alertSoundError(snd)) {
		const out = [snd.length];
		for (const t of snd) out.push(t.hz & 0xFF, (t.hz >> 8) & 0xFF, t.ms & 0xFF, (t.ms >> 8) & 0xFF);
		entries = setValue(entries, W2_PAGER_ALERT, Uint8Array.from(out));
	} else {
		entries = deleteValue(entries, W2_PAGER_ALERT);
	}
	// The codes each channel carries: one is its own byte in 0x8045, two or more name a page group. The groups are
	// handed out in the order the channels use them, and two channels with the same codes share one record
	const codesOf = (c) => pagerCodes(c).filter((i) => i >= 0 && i < list.length).slice(0, PAGER_CODES_PER_CHANNEL);
	const groups = [];
	const groupOf = (codes) => {
		const key = codes.join(",");
		const at = groups.findIndex((x) => x.join(",") === key);
		if (at >= 0) return at;
		groups.push(codes);
		return groups.length - 1;
	};
	const assign = new Uint8Array(LIMITS.channels);
	const chg = new Uint8Array(LIMITS.channels);
	let hi = 0, ghi = 0;
	for (const c of m.channels) {
		if (!c.number) continue;
		const codes = codesOf(c);
		if (!codes.length) continue;
		if (codes.length === 1) {
			assign[c.number - 1] = codes[0] + 1;
			hi = Math.max(hi, c.number);
		} else {
			chg[c.number - 1] = groupOf(codes) + 1;
			ghi = Math.max(ghi, c.number);
		}
	}
	entries = hi ? setValue(entries, W2_PAGER_CH, assign.slice(0, hi)) : deleteValue(entries, W2_PAGER_CH);
	entries = ghi ? setValue(entries, W2_PAGER_CHG, trimZeros(chg.slice(0, ghi))) : deleteValue(entries, W2_PAGER_CHG);
	// The group records, and the keys past the last one used
	for (let i = 0; i < PAGER_GROUPS_MAX; i++) {
		if (i < groups.length) {
			const rec = new Uint8Array(PAGER_GROUP_LEN);
			rec[0] = groups[i].length;
			groups[i].forEach((k, j) => (rec[1 + j] = k + 1));
			entries = setValue(entries, W2_PAGER_GROUP + i, rec);
			continue;
		}
		for (const e of have) {
			if (e.key >= W2_PAGER_GROUP + i && e.key < W2_PAGER_GROUP + PAGER_GROUPS_MAX) entries = deleteValue(entries, e.key);
		}
	}
	const same = entries.length === have.length &&
		entries.every((e, i) => e.key === have[i].key && e.value.length === have[i].value.length && e.value.every((x, j) => x === have[i].value[j]));
	if (!same) putArea(b, entries);
}

// A trailing run of zero bytes trimmed: a key that is absent and one holding only zeros read the same
function trimZeros(bytes) {
	let n = bytes.length;
	while (n > 0 && bytes[n - 1] === 0) n--;
	return bytes.slice(0, n);
}

function putArrayKey(b, key, want) {
	const area = decodeArea(b);
	if (area.state === "newer") return;
	const have = getValue(area.entries, key);
	if ((have == null && want.length === 0) || (have != null && have.length === want.length && have.every((x, i) => x === want[i]))) return;
	const entries = dedupe(area.entries);
	putArea(b, want.length === 0 ? deleteValue(entries, key) : setValue(entries, key, want));
}

function encodeMdc(m, b) {
	const mode = new Uint8Array(LIMITS.channels);
	for (const c of m.channels) {
		if (!c.number) continue;
		const i = c.number - 1;
		mode[i] = c.mode === "fm" && !c.kind ? (c.mdc ?? 0) & 3 : 0;
	}
	putArrayKey(b, W2_MDC, trimZeros(mode));
	putArrayKey(b, W2_MDC_CHID, new Uint8Array(0));	// a channel's own ID: retired, never written (2)
}

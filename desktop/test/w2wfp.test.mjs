// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP build (docs/spec/w2wfp.md): the key assignment slots and the build's settings keys
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CodeplugImage } from "../cps/static/js/codeplug/image.js";
import { decodeKeys, encodeKeys, KEY_FNS, QUICK_KEYS, KEY_ROLES } from "../cps/static/js/codeplug/records.js";
import { KEYS } from "../cps/static/js/codeplug/kv.js";
import { empty, newChannel, duplicateChannels, remove, decode, encode, validate, part95Band } from "../cps/static/js/codeplug/model.js";

test("keys: the editor's functions are keyassign.h's keyfn_t, in order", () => {
	const h = readFileSync(new URL("../../core/input/keyassign.h", import.meta.url), "utf8");
	const body = h.slice(h.indexOf("typedef enum {"), h.indexOf("} keyfn_t;"));
	const names = [...body.matchAll(/^\s*(KEYFN_[A-Z_]+)/gm)].map((m) => m[1]).filter((n) => n !== "KEYFN_COUNT");
	assert.equal(names.length, KEY_FNS.length);
	const snake = (s) => s.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()).toUpperCase();
	const map = { talkTarget: "TALK_TARGET", zoneUp: "ZONE_UP", zoneDown: "ZONE_DOWN", hearAll: "HEAR_ALL", monitorLatch: "MONITOR_LATCH",
		keyLock: "KEY_LOCK", callBack: "CALL_BACK", homeZone: "HOME_ZONE", copyVfo: "COPY_VFO", dualWatch: "DUAL_WATCH", ab: "AB",
		vfoToggle: "VFO_TOGGLE", toneBurst: "TONE_BURST", talkLabel: "TALK_LABEL", nightMode: "NIGHT" };
	KEY_FNS.forEach((f, i) => assert.equal(names[i], "KEYFN_" + (map[f] || snake(f)), f));
});

test("keys: a blank image reads all Default and is left alone; a change writes the marker and slots", () => {
	const img = CodeplugImage.blank();
	const before = img.bytes.slice(QUICK_KEYS, QUICK_KEYS + 20);
	const roles = decodeKeys(img.bytes);
	assert.equal(roles.length, KEY_ROLES);
	assert.ok(roles.every((r) => r.press === 0 && r.hold === 0));
	encodeKeys(roles, img.bytes);
	assert.deepEqual(img.bytes.slice(QUICK_KEYS, QUICK_KEYS + 20), before, "untouched");
	roles[0] = { press: 11, hold: 0 };	// SK1: Key lock
	roles[2] = { press: 5, hold: 6 };	// P1: Zone +, held Zone -
	encodeKeys(roles, img.bytes);
	const b = img.bytes;
	assert.equal(b[QUICK_KEYS] | (b[QUICK_KEYS + 1] << 8), 0x4B02);
	assert.deepEqual([b[QUICK_KEYS + 2], b[QUICK_KEYS + 3]], [11, 0]);
	assert.deepEqual([b[QUICK_KEYS + 6], b[QUICK_KEYS + 7]], [5, 6]);
	assert.deepEqual(decodeKeys(b).slice(0, 3), [{ press: 11, hold: 0 }, { press: 0, hold: 0 }, { press: 5, hold: 6 }]);
});

test("keys: layout 1 and retired functions read as keyassign.c does", () => {
	const b = new Uint8Array(0x10000);
	const put = (i, v) => { b[QUICK_KEYS + 2 * i] = v & 0xFF; b[QUICK_KEYS + 2 * i + 1] = v >> 8; };
	put(0, 0x4B01);
	put(1, 7); put(2, 8);	// role 0: Scan, held Emergency
	put(3, 9);		// role 1: Hear all, retired: Default
	const r = decodeKeys(b);
	assert.deepEqual(r[0], { press: 7, hold: 8 });
	assert.deepEqual(r[1], { press: 0, hold: 0 });
	put(0, 0x4B02);
	put(1, 16 | (15 << 8));	// role 0: A/B, held Dual watch: no dual watch in RadioWorks (w2wfp.md 52), Default
	assert.deepEqual(decodeKeys(b)[0], { press: 0, hold: 0 });
	put(0, 0x1234);	// no marker: another firmware's slots
	assert.ok(decodeKeys(b).every((x) => x.press === 0 && x.hold === 0));
});

test("w2wfp: the build's keys sit in 0x8001-0x8FFF", () => {
	for (const name of ["pttDelay", "updownHome", "autoLock", "homeLayout", "splash", "tgShow"]) {
		const row = KEYS.find((k) => k.name === name);
		assert.ok(row && row.key >= 0x8001 && row.key <= 0x8FFF, name);
	}
});

test("hide talkgroup: the channels' bitmap (key 0x8006) round-trips, and is removed when no channel hides it", async () => {
	const { decode, encode, empty, newChannel, W2_HIDE_TG } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	m.channels.push(newChannel({ number: 1, name: "A" }), newChannel({ number: 10, name: "B", hideTg: true }));
	let img = encode(m);
	assert.deepEqual([...getValue(decodeArea(img.bytes).entries, W2_HIDE_TG)], [0, 2]);	// channel 10: byte 1, bit 1
	const d = decode(img);
	assert.deepEqual(d.channels.map((c) => [c.number, c.hideTg]), [[1, false], [10, true]]);
	d.channels[1].hideTg = false;
	img = encode(d);
	assert.equal(getValue(decodeArea(img.bytes).entries, W2_HIDE_TG), null);
});

test("KPG systems: systems, membership and linked copies survive a save and a read; copies follow their personality", async () => {
	const { decode, encode, empty, newChannel, remove } = await import("../cps/static/js/codeplug/model.js");
	const m = empty();
	m.w2systems = [{ name: "MHB", proto: "dmr", squelch: 3, tot: 60 }, { name: "SCH-SJC", proto: "nxdn", squelch: null, tot: null }];
	const sec = newChannel({ number: 1, name: "SECURITY", mode: "dmr", rxHz: 461800000, txHz: 466800000, w2sys: 0 });
	const per = newChannel({ number: 2, name: "Per 1", mode: "dmr", rxHz: 460000000, txHz: 460000000, w2sys: 1 });
	const tac = newChannel({ number: 3, name: "SEC TAC", w2link: sec, w2sys: 0 });	// a zone's own name for SECURITY
	m.channels.push(sec, per, tac);
	m.zones.push({ name: "MHB", channels: [sec, per] }, { name: "test", channels: [tac] });
	let d = decode(encode(m));
	assert.deepEqual(d.w2systems, m.w2systems.map((x) => ({ ...x, bw: null, rxList: null, ...(x.proto === "nxdn" ? { trunk: null } : {}) })));
	const [a, b, c] = d.channels;
	assert.deepEqual([a.w2sys, b.w2sys, c.w2sys], [0, 1, 0]);
	assert.equal(c.w2link, a, "the copy points at its personality");
	assert.equal(c.name, "SEC TAC");
	assert.equal(c.rxHz, 461800000, "the copy took the personality's frequencies");
	assert.equal(a.tot, 60, "the system's TOT went onto its personality");
	// a change to the personality carries over to the copy at the next save
	a.rxHz = 462000000;
	d = decode(encode(d));
	assert.equal(d.channels[2].rxHz, 462000000);
	assert.equal(d.channels[2].name, "SEC TAC");
	// the personality gone: the copy stands alone, no link left
	remove(d, "channels", [d.channels[0]]);
	d = decode(encode(d));
	assert.equal(d.channels.find((x) => x.name === "SEC TAC").w2link, null);
	// no systems: the keys go
	d.w2systems = [];
	for (const x of d.channels) x.w2sys = -1;
	const img = encode(d);
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	assert.equal(getValue(decodeArea(img.bytes).entries, 0x8008), null);
	assert.equal(getValue(decodeArea(img.bytes).entries, 0x8009), null);
});

test("KPG trunked systems: a P25 trunked system keeps its trunking system, control channels and talkgroups", async () => {
	const { decode, encode, empty, newChannel, newContact, numberAll } = await import("../cps/static/js/codeplug/model.js");
	const { newSystem, setKind } = await import("../cps/static/js/codeplug/channelmodes.js");
	const m = empty();
	const tr = newSystem(m, 3, "County P25");
	tr.entries.push({ cls: 0, group: 0, control: true, flags: 0, iden: 0, chanNo: 0, rxHz: 453450000, txHz: 0, raw: null });
	m.systems.push(tr);
	m.w2systems = [{ name: "Conv", proto: "nxdn", squelch: null, tot: null }, { name: "County P25", proto: "p25t", squelch: null, tot: null, trunk: tr }];
	const g = newContact({ name: "FIRE DISP", id: 1201, type: "group" });
	m.contacts.push(g);
	const fire = newChannel({ name: "FIRE DISP", w2sys: 1 });
	const all = newChannel({ name: "SCAN ALL", w2sys: 1 });
	for (const c of [fire, all]) {
		setKind(m, c, 3);
		c.system = tr;
	}
	fire.contact = g;
	all.params = { followAll: true };
	m.channels.push(fire, all);
	m.zones.push({ name: "County", channels: [fire, all] });
	numberAll(m);
	const d = decode(encode(m));
	const s = d.w2systems[1];
	assert.equal(s.proto, "p25t");
	assert.ok(s.trunk && d.systems.includes(s.trunk), "the trunked system is linked to its system");
	assert.equal(s.trunk.entries.find((e) => e.control).rxHz, 453450000);
	assert.ok(!d.w2systems[0].trunk, "a conventional system without a radio ID has none");
	const [a, b] = d.channels;
	assert.deepEqual([a.kind, b.kind], [3, 3]);
	assert.equal(a.system, s.trunk);
	assert.equal(a.contact.id, 1201);
	assert.equal(b.params.followAll, true);
	// the link survives a rename of the system behind it (stored by number, not name)
	s.trunk.name = "Renamed";
	const d2 = decode(encode(d));
	assert.equal(d2.w2systems[1].trunk?.name, "Renamed");
});

test("KPG systems: a channel's RX Group List survives a save, an old system list no longer sets one; protocols keep their modes", async () => {
	const { decode, encode, empty, newChannel, newContact } = await import("../cps/static/js/codeplug/model.js");
	const { fits, protoFor } = await import("../cps/static/js/codeplug/kpg.js");
	const m = empty();
	const g = newContact({ name: "OPS", id: 2, type: "group" });
	m.contacts.push(g);
	const list = { number: null, name: "MHB", contacts: [g] };
	m.rxLists.push(list);
	m.w2systems = [{ name: "MHB", proto: "dmr", squelch: null, tot: null, rxList: list }];
	const d1 = newChannel({ name: "OPS", mode: "dmr", w2sys: 0, contact: g, rxList: list });
	const a1 = newChannel({ name: "TALK", mode: "fm", w2sys: 0 });
	const d2 = newChannel({ name: "OWN", mode: "dmr", w2sys: 0, contact: g, groupScan: true });
	m.channels.push(d1, a1, d2);
	const d = decode(encode(m));
	assert.equal(d.w2systems[0].rxList?.name, "MHB", "the old key is kept as it was");
	assert.equal(d.channels[0].rxList?.name, "MHB", "the channel's own list stays");
	assert.equal(d.channels[1].rxList, null, "an analog channel has none");
	assert.equal(d.channels[2].rxList, null, "w2wfp.md 9: the system's list no longer goes onto its channels");
	assert.equal(d.channels[2].groupScan, true, "the channel's own Group ID scan survives the save");
	assert.ok(fits(d.w2systems[0], d.channels[0]) && fits(d.w2systems[0], d.channels[1]), "DMR and analog fit a DMR system");
	assert.ok(!fits({ proto: "dmr" }, { kind: 4, mode: "dmr" }), "NXDN doesn't fit a DMR system");
	assert.equal(protoFor({ kind: 4, mode: "dmr" }), "nxdn");
	assert.ok(!fits({ proto: "fm" }, d.channels[0]), "an analog system holds analog only");
});

test("KPG NXDN system: its radio ID system goes onto its NXDN channels and survives a save", async () => {
	const { decode, encode, empty, newChannel, numberAll } = await import("../cps/static/js/codeplug/model.js");
	const { newSystem, setKind } = await import("../cps/static/js/codeplug/channelmodes.js");
	const m = empty();
	const nx = newSystem(m, 4, "Hospital");
	nx.ownId = 2002;
	m.systems.push(nx);
	m.w2systems = [{ name: "Hospital", proto: "nxdn", squelch: null, tot: null, trunk: nx }];
	const c = newChannel({ name: "OPS", rxHz: 451250000, txHz: 456250000, w2sys: 0 });
	setKind(m, c, 4);
	c.tagTx = true;
	const a = newChannel({ name: "TALK", mode: "fm", w2sys: 0 });
	m.channels.push(c, a);
	numberAll(m);
	const d = decode(encode(m));
	assert.equal(d.w2systems[0].trunk?.ownId, 2002);
	assert.equal(d.channels[0].system, d.w2systems[0].trunk, "the NXDN channel names the system with the radio ID");
	assert.equal(d.channels[1].kind, 0);
});

test("KPG analog bandwidth: a system's Wide/Narrow goes onto its FM channels only and survives a save", async () => {
	const { decode, encode, empty, newChannel, numberAll } = await import("../cps/static/js/codeplug/model.js");
	const m = empty();
	m.w2systems = [{ name: "Ham", proto: "dmr", squelch: null, tot: null, bw: 25, rxList: null }, { name: "Biz", proto: "fm", squelch: null, tot: null, bw: null, rxList: null }];
	m.channels.push(newChannel({ name: "RPT", mode: "fm", bw: 12.5, w2sys: 0 }), newChannel({ name: "DMR", mode: "dmr", bw: 12.5, w2sys: 0 }),
		newChannel({ name: "BIZ", mode: "fm", bw: 12.5, w2sys: 1 }));
	numberAll(m);
	const d = decode(encode(m));
	assert.equal(d.w2systems[0].bw, 25);
	assert.equal(d.w2systems[1].bw, null);
	assert.equal(d.channels[0].bw, 25, "the analog channel went wide");
	assert.equal(d.channels[2].bw, 12.5, "a per-channel system leaves its channels alone");
});

test("retired keys: the NXDN FM path test reads as absent and is deleted on the next write", async () => {
	const { putKeys, decodeArea, getKey, KEYS: K } = await import("../cps/static/js/codeplug/kv.js");
	const { decodeGeneral, encodeGeneral } = await import("../cps/static/js/codeplug/records.js");
	const img = CodeplugImage.blank();
	putKeys(img.bytes, { pttDelay: 100 });
	// written by update 18's editor
	const { setValue, putArea } = await import("../cps/static/js/codeplug/kv.js");
	putArea(img.bytes, setValue(decodeArea(img.bytes).entries, 0x800C, Uint8Array.of(1)));
	const g = decodeGeneral(img.bytes);
	assert.equal(g.nxdnFm, null);
	encodeGeneral(g, img.bytes);
	assert.equal(getKey(decodeArea(img.bytes).entries, K.find((r) => r.name === "nxdnFm")), null);
	assert.equal(decodeGeneral(img.bytes).pttDelay, 100, "the rest kept");
});

test("RadioReference: a pasted page becomes channels, a zone per heading, receive only outside the ham bands", async () => {
	const { parseRr, importRr, parseRrTone, rrMode } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const H = ["Frequency", "Input", "License", "Type", "Tone", "Tone In", "Alpha Tag", "Description", "Mode", "Tag"].join("\t");
	const row = (...c) => c.join("\t");
	const text = ["Amateur Radio", "70cm Ham \u2630", H, row("446.170", "441.170", "W2AAA", "RM", "", "107.2 PL", "W2AAA", "Northside", "FM", "Ham"),
		row("446.570", "441.570", "W2BBB", "RM", "", "88.5 PL", "W2BBB", "Hilltop", "FM", "Deprecated"),
		"2m Ham \u2630", H, row("146.835", "146.235", "W2CCC", "RM", "88.5 PL", "88.5 PL", "W2CCC", "Valley - IRLP", "FM", "Ham"),
		"Hospitals", H, row("453.475", "", "", "BM", "NAC 293", "", "EMS SIMPLEX", "County EMS", "P25", "Hospital"),
		row("462.950", "", "", "RM", "RAN 5", "", "MED NXDN", "Medical Center", "NXDN48", "Hospital"),
		row("121.500", "", "", "BM", "", "", "GUARD", "Air", "AM", "Aircraft")].join("\r\n");
	const p = parseRr(text);
	assert.deepEqual(p.sections.map((s) => s.name), ["70cm Ham", "2m Ham", "Hospitals"]);
	const m = empty();
	const r = importRr(m, p);
	assert.deepEqual(r.counts, { channels: 5, zones: 3, contacts: 0 });
	assert.deepEqual(m.zones.map((z) => z.name), ["70cm Ham", "2m Ham", "Hospitals"]);
	const [uhf, twom, p25s, nxdn, air] = m.channels;
	assert.equal(uhf.txHz, 441170000);
	assert.equal(uhf.rxTone, "");
	assert.equal(uhf.txTone, "107.2");
	assert.equal(uhf.bw, 25);
	assert.equal(uhf.rxOnly, false, "a ham repeater may transmit");
	assert.equal(twom.rxTone, "88.5");
	assert.equal(p25s.kind, 2);
	assert.equal(p25s.params.rxNac, 0x293);
	assert.equal(p25s.tagTx, false, "Part 90: receive only");
	assert.equal(nxdn.kind, 4);
	assert.equal(nxdn.params.rate9600, false);
	assert.equal(nxdn.params.rxRan, 5);
	assert.equal(air.mode, "fm", "air band AM is stored as FM, the frequency makes it AM");
	assert.equal(air.rxOnly, true, "the air band is receive only");
	assert.equal(air.txHz, air.rxHz);
	assert.ok(r.notes.some((n) => n.code === "deprecated"));
	assert.equal(rrMode("AM", 121.5e6).mode, "fm");
	assert.equal(rrMode("AM", 236.5e6), null, "AM outside the air band is no mode here");
	assert.ok(m.channels.every((c) => c.w2sys >= 0), "every channel is in a system");
	assert.deepEqual(parseRrTone("023 DPL"), { tone: "D023N" });
	assert.deepEqual(parseRrTone("CSQ"), {});
	assert.deepEqual(parseRrTone("CC 3"), { cc: 3 });
	assert.equal(rrMode("FMN").bw, 12.5);
	assert.equal(rrMode("TDMA"), null);
});

test("EZ Importer: a row outside the radio's bands is left out whole and counted, on a paste and on a sheet", async () => {
	const { parseRr, importRr, parseSheet, importSheet } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const H = ["Frequency", "Tone", "Alpha Tag", "Mode", "Tag"].join("\t");
	const row = (...c) => c.join("\t");
	// An air traffic control table: the air band rows import (AM), the military air ones are no channel. W2WFP P2.1:
	// an 800 MHz row comes in receive only, counted as experimental receive (radio-features.md 6.2)
	const text = ["Air Traffic Control", H, row("123.800", "", "TWR", "AM", "Aircraft"),
		row("236.500", "", "MIL", "AM", "Aircraft"), row("317.600", "", "MIL2", "AM", "Aircraft"),
		row("857.0125", "", "800 PS", "P25", "Public Safety")].join("\n");
	const m = empty();
	const r = importRr(m, parseRr(text));
	assert.deepEqual(m.channels.map((c) => c.name), ["TWR", "800 PS"], "the air band row and the 800 MHz one");
	assert.ok(m.channels.every((c) => c.rxOnly));
	assert.deepEqual(r.notes.find((x) => x.code === "out_of_band"), { code: "out_of_band", n: 2 });
	assert.deepEqual(r.notes.find((x) => x.code === "ext_rx"), { code: "ext_rx", n: 1 });

	// Nothing the radio can tune: the error still carries the notes, so the dialog can say why every row went
	assert.throws(() => importRr(empty(), parseRr(["Mil", H, row("236.500", "", "MIL", "AM", "Aircraft")].join("\n"))),
		(e) => e.code === "empty" && e.params.notes.some((x) => x.code === "out_of_band" && x.n === 1));

	// A spreadsheet's channel too; a trunked channel with no frequency of its own stays
	const sheet = ["Name,RX Frequency,TX Frequency,Mode", "Tower,123.800,123.800,FM", "High,857.0125,857.0125,DMR"].join("\n");
	const sm = empty();
	const sr = importSheet(sm, parseSheet(sheet));
	assert.deepEqual(sm.channels.map((c) => c.name), ["Tower", "High"]);
	assert.equal(sm.channels[1].rxOnly, true, "experimental receive: never transmit");
	assert.deepEqual(sr.notes.find((x) => x.code === "ext_rx"), { code: "ext_rx", n: 1 });
});

test("RadioReference: the CSV download and a talkgroup table", async () => {
	const { parseRr, importRr } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const csv = `"Frequency Output","Frequency Input","FCC Callsign","Agency/Category","Description","Alpha Tag","PL Tone","Mode","Class Station Code","Tag"
"155.34000","","","Hospitals","EMS","HEAR","CSQ","FMN","BM","EMS-Tac"
"147.06000","147.66000","W2DDD","Ham","Downtown","W2DDD","88.5 PL","FM","RM","Ham"`;
	let m = empty();
	const r = importRr(m, parseRr(csv));
	assert.deepEqual(m.zones.map((z) => z.name), ["Hospitals", "Ham"]);
	assert.equal(r.counts.channels, 2);
	assert.equal(m.channels[0].rxOnly, true);
	assert.equal(m.channels[1].txHz, 147660000);
	m = empty();
	const tg = importRr(m, parseRr("DEC\tHEX\tMode\tAlpha Tag\tDescription\tTag\n1001\t3e9\tD\tECC Dispatch\tDispatch\tFire Dispatch"));
	assert.equal(tg.counts.contacts, 1);
	assert.equal(m.contacts[0].id, 1001);
	assert.equal(m.contacts[0].type, "group");
});

test("RadioReference: one table is one system, mixed when it holds more than one digital mode", async () => {
	const { parseRr, importRr } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, encode, decode } = await import("../cps/static/js/codeplug/model.js");
	const { fits } = await import("../cps/static/js/codeplug/kpg.js");
	const H = ["Frequency", "Input", "License", "Type", "Tone", "Tone In", "Alpha Tag", "Description", "Mode", "Tag"].join("\t");
	const row = (...c) => c.join("\t");
	const county = ["Fire", H, row("154.430", "", "", "BM", "CSQ", "", "FIRE DISP", "Dispatch", "FMN", "Fire Dispatch"),
		row("453.475", "", "", "BM", "NAC 293", "", "EMS P25", "EMS", "P25", "EMS-Tac"),
		"Highway", H, row("451.250", "456.250", "", "RM", "RAN 1", "", "DPW NXDN", "Highways", "NXDN48", "Public Works"),
		row("452.100", "457.100", "", "RM", "CC 1", "", "PARKS DMR", "Parks", "DMR", "Business")].join("\r\n");
	let m = empty();
	importRr(m, parseRr(county), { zoneName: "Erie County" });
	assert.deepEqual(m.w2systems.map((s) => [s.name, s.proto]), [["Erie County", "mixed"]], "one system, not one per protocol");
	assert.ok(m.channels.every((c) => c.w2sys === 0 && fits(m.w2systems[0], c)));
	const d = decode(encode(m));
	assert.equal(d.w2systems[0].proto, "mixed", "a mixed system survives a save and a read");
	assert.ok(d.channels.every((c) => c.w2sys === 0));

	// one digital mode and analog: that mode's system; imported again with another mode, it turns mixed
	m = empty();
	importRr(m, parseRr(["Fire", H, row("154.430", "", "", "BM", "CSQ", "", "FIRE DISP", "Dispatch", "FMN", "Fire Dispatch"),
		row("453.475", "", "", "BM", "NAC 293", "", "EMS P25", "EMS", "P25", "EMS-Tac")].join("\n")), { zoneName: "Niagara" });
	assert.deepEqual(m.w2systems.map((s) => [s.name, s.proto]), [["Niagara", "p25"]]);
	importRr(m, parseRr(["Highway", H, row("452.100", "457.100", "", "RM", "CC 1", "", "PARKS DMR", "Parks", "DMR", "Business")].join("\n")),
		{ zoneName: "Niagara" });
	assert.deepEqual(m.w2systems.map((s) => [s.name, s.proto]), [["Niagara", "mixed"]]);
	assert.ok(m.channels.every((c) => c.w2sys === 0));
});

// Step 2 (docs/spec/w2wfp.md 56): DMR conventional stays the one kind-0 engine; the CPS names its direct and repeater
// tiers, and RadioReference DMR/Tier I/Tier II tables import into it with Auto timeslot, scan, contacts and group lists.
test("DMR conventional: Tier I (direct) and Tier II (repeater) names, RR Tier I/II table import, Auto timeslot, contacts and group lists", async () => {
	const en = JSON.parse(readFileSync(new URL("../cps/i18n/en.json", import.meta.url), "utf8"));
	const t = (k, p) => {
		let s = en[k] ?? k;
		if (p) for (const [a, b] of Object.entries(p)) s = s.replaceAll(`{${a}}`, String(b));
		return s;
	};
	const { empty, encode, decode, newChannel, newContact, isTalkGroupChannel } = await import("../cps/static/js/codeplug/model.js");
	const { dmrDirect, dmrTierKey } = await import("../cps/static/js/codeplug/kpg.js");
	const { columns, channelForm } = await import("../cps/static/js/editor/views.js");
	const { parseRr, importRr, rrMode } = await import("../cps/static/js/codeplug/rr.js");
	const { LIMITS } = await import("../cps/static/js/codeplug/records.js");

	// Names and the firmware's exact direct/repeater rule: TX = 0, RX = TX, or Force Direct Mode is Tier I (direct);
	// a separate TX frequency without Force Direct Mode is Tier II (repeater).
	const ch = (rxHz, txHz, dmo = false) => ({ mode: "dmr", rxHz, txHz, dmo });
	const names = [ch(446100000, 446100000), ch(446100000, 446300000), ch(446100000, 446300000, true), ch(446100000, 0)];
	assert.deepEqual(names.map((c) => t(dmrTierKey(c))), ["DMR Tier I (direct)", "DMR Tier II (repeater)", "DMR Tier I (direct)", "DMR Tier I (direct)"]);
	assert.deepEqual(names.map(dmrDirect), [true, false, true, true]);
	const mode = columns("channels", empty(), t).find((c) => c.key === "mode");
	assert.deepEqual(names.map((c) => mode.format(mode.get(c), c)), ["DMR Tier I (direct)", "DMR Tier II (repeater)", "DMR Tier I (direct)", "DMR Tier I (direct)"]);
	const note = channelForm(empty(), t).find((f) => f.key === "dmrTierNote");
	const noteText = (rx, tx, dmo) => note.text((k) => (k === "rxHz" ? rx : k === "txHz" ? tx : ""), { mode: "dmr", kind: 0, rxHz: 446100000, txHz: 446100000, dmo });
	assert.match(noteText("446.1", "446.1", false), /^DMR Tier I \(direct\): One frequency/);
	assert.match(noteText("446.1", "446.3", false), /^DMR Tier II \(repeater\): Split frequencies/);
	assert.match(noteText("446.1", "446.3", true), /^DMR Tier I \(direct\)/);
	assert.equal(en["editor.w2k.proto_dmr"], "DMR Tier I (direct) / Tier II (repeater)");

	// RadioReference labels: DMR/MOTOTRBO conventional, DMR Conventional, and Tier I/II (with or without the words
	// direct/repeater, parentheses, 1/2). Tier III stays out of this conventional reader.
	assert.deepEqual(["DMR", "MOTOTRBO", "DMR Conventional", "DMR Conv", "DMR Tier I", "DMR Tier 1", "DMR Tier II", "DMR Tier 2",
		"DMR Tier I (direct)", "DMR Tier II (repeater)", "Tier I", "Tier II", "DMR Conventional Tier II"].map((s) => rrMode(s)?.tier ?? 0),
		[0, 0, 0, 0, 1, 1, 2, 2, 1, 2, 1, 2, 2]);
	assert.equal(rrMode("DMR Tier III"), null);
	assert.equal(rrMode("DMR Tier 3"), null);
	assert.equal(rrMode("DMR Tier I repeater"), null, "a conflicting label is refused");
	assert.equal(rrMode("DMR Tier II direct"), null);

	// A DMR conventional table imported into a codeplug that already has a contact and an RX group list.
	const m = empty();
	const g = newContact({ name: "DISPATCH", id: 3100, type: "group", mode: "dmr" });
	const list = { number: null, name: "Club groups", contacts: [g] };
	m.contacts.push(g);
	m.rxLists.push(list);
	const H = ["Frequency", "Input", "License", "Type", "Tone", "Tone In", "Alpha Tag", "Description", "Mode", "Tag"].join("\t");
	const row = (...c) => c.join("\t");
	const table = ["Club DMR", H,
		row("446.100", "446.200", "", "BM", "CC 3", "", "PMR 1", "Tier I with a stray input", "DMR Tier I (direct)", "Business"),
		row("446.300", "446.500", "", "RM", "CC 4", "", "REP 1", "Tier II repeater", "DMR Tier II (repeater)", "Business"),
		row("452.100", "457.100", "", "RM", "CC 1", "", "DMR REP", "Generic DMR repeater", "DMR", "Business"),
		row("462.5625", "", "", "BM", "CC 2", "", "DMR SIMP", "Generic DMR simplex", "MOTOTRBO", "Business")].join("\n");
	const r = importRr(m, parseRr(table), { zoneName: "Club DMR" });
	assert.equal(r.counts.channels, 4);
	const by = (name) => m.channels.find((c) => c.name === name);
	assert.deepEqual([by("PMR 1").rxHz, by("PMR 1").txHz, by("PMR 1").dmo, by("PMR 1").tsAuto, dmrDirect(by("PMR 1"))], [446100000, 446100000, true, 0, true], "Tier I forces direct mode and TX on RX");
	assert.deepEqual([by("REP 1").rxHz, by("REP 1").txHz, by("REP 1").dmo, by("REP 1").tsAuto, by("REP 1").timeslot, by("REP 1").colorCode], [446300000, 446500000, false, 1, 1, 4]);
	assert.deepEqual([by("DMR REP").tsAuto, dmrDirect(by("DMR REP"))], [1, false]);
	assert.deepEqual([by("DMR SIMP").tsAuto, dmrDirect(by("DMR SIMP"))], [0, true]);
	assert.ok(r.notes.some((x) => x.code === "ts_auto" && x.n === 2), "only the two repeaters got Auto timeslot");
	assert.ok(m.channels.every((c) => c.kind === 0 && c.mode === "dmr" && !isTalkGroupChannel(c)), "the existing conventional DMR engine, no new kind");
	assert.ok(m.channels.every((c) => c.w2sys === 0));
	assert.deepEqual([m.w2systems[0].name, m.w2systems[0].proto], ["Club DMR", "dmr"]);

	// Contact, RX group list, scan add and the learned Auto timeslot survive a save and a read; limits stay 64 / 100.
	for (const c of m.channels) {
		c.contact = g;
		c.rxList = list;
		c.zoneSkip = false;
	}
	by("REP 1").timeslot = 2;
	by("REP 1").tsAuto = 3;	// the radio learned TS2
	by("REP 1").groupScan = false;
	by("DMR REP").zoneSkip = true;	// Scan Add off on this one
	assert.deepEqual([LIMITS.zoneGroups, LIMITS.zoneChannels], [64, 100]);
	assert.ok(m.zones.every((z) => z.channels.length <= LIMITS.zoneChannels));
	const d = decode(encode(m));
	const rep = d.channels.find((c) => c.name === "REP 1");
	assert.deepEqual([rep.contact?.id, rep.rxList?.contacts?.[0]?.id, rep.rxList?.name], [3100, 3100, "Club groups"]);
	assert.deepEqual([rep.timeslot, rep.tsAuto, rep.zoneSkip, rep.groupScan], [2, 3, false, false]);
	assert.equal(t(dmrTierKey(rep)), "DMR Tier II (repeater)");
	const repZ = d.zones.find((z) => z.channels.includes(rep));
	assert.ok(repZ && repZ.channels.length <= 100, "still in its zone after the round trip");
	assert.equal(d.channels.find((c) => c.name === "DMR REP").zoneSkip, true);
});

test("DMR conventional in System/Personality and Zone/Channel: protocol, list and info use Tier I (direct) / Tier II (repeater)", async () => {
	const { personalityTab, zoneChannelTab } = await import("../cps/static/js/editor/kpg.js");
	const { empty, newChannel, numberAll } = await import("../cps/static/js/codeplug/model.js");
	const en = JSON.parse(readFileSync(new URL("../cps/i18n/en.json", import.meta.url), "utf8"));
	const m = empty();
	m.w2systems = [{ name: "Club DMR", proto: "dmr", squelch: null, tot: null, bw: null, rxList: null }];
	const direct = newChannel({ name: "DIRECT", mode: "dmr", rxHz: 446100000, txHz: 446100000, w2sys: 0 });
	const rep = newChannel({ name: "REPEAT", mode: "dmr", rxHz: 446100000, txHz: 446300000, w2sys: 0 });
	m.channels.push(direct, rep);
	m.zones.push({ name: "Club", channels: [direct, rep], slot: null });
	numberAll(m);
	let all = [];
	const h = (tag, attrs, ...kids) => {
		const o = { tag, attrs: attrs ?? {}, kids: kids.flat(), style: {}, classList: { add() {}, remove() {}, toggle() {} },
			addEventListener() {}, append() {}, appendChild() {}, setAttribute() {} };
		all.push(o);
		return o;
	};
	const t = (k, p) => {
		let s = en[k] ?? k;
		if (p) for (const [a, b] of Object.entries(p)) s = s.replaceAll(`{${a}}`, String(b));
		return s;
	};
	const ctx = { model: m, t, h, button: (l, f, o) => h("button", { ...(o ?? {}), onclick: f }, l), change(label, fn) { fn(); },
		openChannel() {}, refresh() { all = []; personalityTab(ctx); } };
	personalityTab(ctx);
	const protoSel = all.find((x) => x.tag === "select" && x.kids.some((k) => k.attrs.value === "dmr"));
	assert.ok(protoSel.kids.some((k) => k.attrs.value === "dmr" && k.kids.includes("DMR Tier I (direct) / Tier II (repeater)")));
	assert.ok(all.some((x) => x.kids.includes(en["editor.w2k.dmr_tier_help"])), "the DMR tier help text is shown");
	assert.ok(all.some((x) => x.kids.includes("DMR Tier I (direct)")), "the list names the direct personality Tier I");
	assert.ok(all.some((x) => x.kids.includes("DMR Tier II (repeater)")), "the list names the repeater personality Tier II");
	// Zone/Channel Personality Information Protocol row
	all = [];
	zoneChannelTab(ctx);
	assert.ok(all.some((x) => x.kids.includes("DMR Tier I (direct)")), "Personality Information names the direct tier");
	assert.ok(all.some((x) => x.kids.includes("REPEAT")));
});


test("EZ Importer: a spreadsheet of channels and one of contacts are added, nothing replaced", async () => {
	const { parseSheet, importSheet } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, newChannel, encode, decode } = await import("../cps/static/js/codeplug/model.js");
	const m = empty();
	m.channels.push(newChannel({ name: "KEEP ME", rxHz: 146520000, txHz: 146520000 }));
	// the editor's own channel columns, as its CSV export writes them; a talkgroup column instead of contacts
	const ch = ["Name,Mode,RX Frequency (MHz),TX Frequency (MHz),Color Code,Timeslot,Talkgroup,TX Contact,RX Tone,TX Tone,RX Only,Zone",
		"SIS F/E,DMR,463.4625,468.4625,8,1,12000,SIS F/E,,,No,Sisters",
		"SIS TAC,DMR,464.150,464.150,8,2,16000,,,,No,Sisters",
		"KMH SECURITY,FM,463.7500,468.7500,,,,,D131N,D131N,No,Kenmore",
		"KMH ED CH1,DMR,451.3875,451.3875,12,1,,TG 5000,,,Yes,Kenmore"].join("\r\n");
	const sp = parseSheet(ch);
	assert.deepEqual([sp.table, sp.rows], ["channels", 4]);
	const r = importSheet(m, sp, { zones: true, zoneName: "Catholic Health" });
	assert.deepEqual(r.counts, { channels: 4, zones: 2, contacts: 3 });
	assert.equal(m.channels[0].name, "KEEP ME", "what was there stays");
	const by = (n) => m.channels.find((c) => c.name === n);
	assert.equal(by("SIS F/E").contact?.id, 12000);
	assert.equal(by("SIS F/E").contact?.name, "SIS F/E");
	assert.equal(by("SIS TAC").contact?.name, "TG 16000");
	assert.equal(by("SIS TAC").timeslot, 2);
	assert.equal(by("KMH ED CH1").contact?.id, 5000, "a TX Contact named TG n makes that group");
	assert.equal(by("SIS F/E").rxOnly, false, "the sheet's RX Only column decides transmit");
	assert.equal(by("KMH ED CH1").rxOnly, true);
	assert.equal(by("KMH SECURITY").rxTone, "D131N");
	assert.equal(by("SIS F/E").txHz, 468462500);
	assert.deepEqual(m.zones.map((z) => [z.name, z.channels.length]), [["Sisters", 2], ["Kenmore", 2]]);
	assert.deepEqual(m.w2systems.map((s) => [s.name, s.proto]), [["Catholic Health", "dmr"]]);
	assert.ok(m.channels.slice(1).every((c) => c.w2sys === 0));
	assert.ok(m.channels.every((c) => !c.tsAuto), "a sheet with a timeslot column keeps its slots");
	// no timeslot column: a DMR repeater channel is Auto (w2wfp.md 39); simplex DMR and FM are not
	const a = importSheet(m, parseSheet(["Name,Mode,RX Frequency,TX Frequency,Color Code,Talkgroup,RX Only",
		"SBM SEC,DMR,461.800,466.800,2,20000,No", "SBM TAC,DMR,461.800,461.800,2,23000,No", "KMH,FM,463.750,468.750,,,No"].join("\n")));
	assert.deepEqual(["SBM SEC", "SBM TAC", "KMH"].map((n) => by(n).tsAuto ?? 0), [1, 0, 0]);
	assert.ok(a.notes.some((x) => x.code === "ts_auto" && x.n === 1));
	// no RX Only column: receive only, as a RadioReference table
	const n = importSheet(m, parseSheet("Name,RX Frequency,TX Frequency,Mode\nRPT,453.100,458.100,FM"));
	assert.equal(m.channels.at(-1).rxOnly, true);
	assert.ok(n.notes.some((x) => x.code === "receive_only"));
	// contacts: added, the ones already there (same ID and type) skipped
	const c = importSheet(m, parseSheet("Name,ID,Call Type\nDispatch,12000,Group\nCounty,3100,Group\nWill,3101234,Private"));
	assert.equal(c.counts.contacts, 2);
	assert.ok(c.notes.some((x) => x.code === "duplicate" && x.n === 1));
	const d = decode(encode(m));
	assert.equal(d.channels.length, m.channels.length);
	assert.equal(parseSheet("Frequency,Alpha Tag,Mode\n146.52,SIMPLEX,FM"), null, "RadioReference's columns are not a sheet");
});

test("KPG: every system takes analog channels, a trunked one too; a mixed one every conventional mode", async () => {
	const { fits } = await import("../cps/static/js/codeplug/kpg.js");
	const fm = { mode: "fm", kind: 0 }, dmr = { mode: "dmr", kind: 0 }, nxdn = { mode: "dmr", kind: 4 }, p25 = { mode: "dmr", kind: 2 };
	const p25t = { mode: "dmr", kind: 3 }, dmrt = { mode: "dmr", kind: 1 };
	for (const proto of ["fm", "dmr", "nxdn", "p25", "p25t", "dmrt", "mixed"]) assert.ok(fits({ proto }, fm), `${proto} takes analog`);
	assert.ok([dmr, nxdn, p25].every((c) => fits({ proto: "mixed" }, c)));
	assert.ok(![p25t, dmrt].some((c) => fits({ proto: "mixed" }, c)), "talk groups stay in their trunked system");
	assert.ok(!fits({ proto: "p25t" }, dmr));
});

test("contact colors (w2wfp.md 38): key 0x8038 round-trips, a radio and a talkgroup of one ID kept apart, at most 32", async () => {
	const { empty, newContact, encode, decode } = await import("../cps/static/js/codeplug/model.js");
	const { CONTACT_COLORS_MAX } = await import("../cps/static/js/codeplug/contactmodes.js");
	const m = empty();
	m.contacts.push(newContact({ name: "Dispatch", id: 101, type: "group", w2color: 10 }),
		newContact({ name: "Unit 101", id: 101, type: "private", w2color: 7 }),
		newContact({ name: "Plain", id: 102, type: "group" }));
	const d = decode(encode(m));
	assert.deepEqual(d.contacts.map((c) => c.w2color ?? 0), [10, 7, 0]);
	// no color anywhere: no key
	for (const c of d.contacts) delete c.w2color;
	const d2 = decode(encode(d));
	assert.ok(d2.contacts.every((c) => c.w2color == null));
	// more than the radio holds: the first 32
	const big = empty();
	for (let i = 1; i <= 40; i++) big.contacts.push(newContact({ name: `TG ${i}`, id: i, type: "group", w2color: 1 }));
	const d3 = decode(encode(big));
	assert.equal(d3.contacts.filter((c) => c.w2color).length, CONTACT_COLORS_MAX);
});

test("the clock's Zulu bit (w2wfp.md 38) is bit 3 of the Home extras key and survives a save", async () => {
	const { empty, encode, decode } = await import("../cps/static/js/codeplug/model.js");
	const m = empty();
	m.general = { ...m.general, styleExtras: 8 | 3 };
	assert.equal(decode(encode(m)).general.styleExtras, 11);
});

test("local time (w2wfp.md 42): the daylight saving rule is bits 4-5 of the Home extras, and the computer's zone", async () => {
	const { empty, encode, decode } = await import("../cps/static/js/codeplug/model.js");
	const { computerZone, DST_US, DST_EU } = await import("../cps/static/js/codeplug/clock.js");
	const m = empty();
	m.general = { ...m.general, utcOffset: -5, styleExtras: DST_US | 8 | 1 };
	const d = decode(encode(m)).general;
	assert.equal(d.styleExtras, 25);
	assert.equal(d.utcOffset, -5);
	m.general.styleExtras = DST_EU;
	assert.equal(decode(encode(m)).general.styleExtras, 32);
	// this computer's zone, whatever it is: a whole hour in range, a rule only where the zone shifts
	const z = computerZone();
	assert.ok(Number.isInteger(z.offset) && z.offset >= -12 && z.offset <= 14);
	assert.ok([0, DST_US, DST_EU].includes(z.dst));
	const jan = new Date(2026, 0, 1).getTimezoneOffset(), jul = new Date(2026, 6, 1).getTimezoneOffset();
	assert.equal(z.dst === 0, jan === jul);
});

test("scan lists: a list and the zone that scans it survive a save and a read; the keys go when nothing names a list", async () => {
	const { decode, encode, empty, newChannel, validate } = await import("../cps/static/js/codeplug/model.js");
	const { newScanList, KEY_SCANLIST, KEY_ZONE_SCAN } = await import("../cps/static/js/codeplug/scanlists.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	const a = newChannel({ number: 1, name: "A" }), b = newChannel({ number: 2, name: "B" });
	const c = newChannel({ number: 3, name: "C" });
	m.channels.push(a, b, c);
	m.zones.push({ name: "Z1", channels: [a, b] }, { name: "Z2", channels: [c] });
	const county = newScanList({ name: "County", channels: [c, a], p1: { kind: "channel", ch: c },
		p2: { kind: "selected", ch: null }, revert: "priority", dwell: 300, dropout: 4000, lookback: 1000, lookbackB: 5000 });
	m.scanLists.push(county);
	m.zones[1].scanList = county;
	let img = encode(m);
	const entries = decodeArea(img.bytes).entries;
	const v = getValue(entries, KEY_SCANLIST);
	assert.equal(v[0], 2, "two entries");
	assert.equal(v[1], 1, "priority 1 is a channel");
	assert.equal(v[7], 3, "revert: priority");
	assert.equal(v[12] | (v[13] << 8), 1000, "look-back A");
	assert.equal(v[14] | (v[15] << 8), 5000, "look-back B while holding");
	assert.equal(v[16], 6, "the name's length at 16, with the 17-byte header");
	assert.equal(getValue(entries, KEY_SCANLIST + 1), null, "one list only");
	assert.deepEqual([...getValue(entries, KEY_ZONE_SCAN)], [0, 1], "zone 2 scans list 1");
	const d = decode(img);
	assert.equal(d.scanLists.length, 1);
	const l = d.scanLists[0];
	assert.equal(l.name, "County");
	assert.deepEqual(l.channels.map((x) => x.name), ["C", "A"]);
	assert.deepEqual(l.p1, { kind: "channel", ch: d.channels[2] });
	assert.deepEqual(l.p2, { kind: "selected", ch: null });
	assert.equal(l.revert, "priority");
	assert.deepEqual([l.dwell, l.dropout, l.lookback, l.lookbackB], [300, 4000, 1000, 5000]);
	assert.equal(d.zones[1].scanList, l);
	assert.equal(d.zones[0].scanList, null);
	assert.deepEqual(validate(d).filter((p) => p.table === "scanLists"), []);
	// the zone back to its own channels, and then no list at all: both keys go
	d.zones[1].scanList = null;
	img = encode(d);
	assert.equal(getValue(decodeArea(img.bytes).entries, KEY_ZONE_SCAN), null);
	d.scanLists = [];
	img = encode(d);
	assert.equal(getValue(decodeArea(img.bytes).entries, KEY_SCANLIST), null);
});

test("scan lists: an empty list, a channel deleted from the codeplug and a priority outside the list are Problems", async () => {
	const { empty, newChannel, validate, remove } = await import("../cps/static/js/codeplug/model.js");
	const { newScanList } = await import("../cps/static/js/codeplug/scanlists.js");
	const m = empty();
	const a = newChannel({ number: 1, name: "A" }), b = newChannel({ number: 2, name: "B" });
	m.channels.push(a, b);
	m.zones.push({ name: "Z1", channels: [a, b] });
	const bad = newScanList({ name: "Bad", channels: [a], p1: { kind: "channel", ch: b } });	// B is not in the list
	const none = newScanList({ name: "Empty", channels: [] });
	m.scanLists.push(bad, none);
	m.zones[0].scanList = bad;
	const of = () => validate(m).filter((p) => p.table === "scanLists").map((p) => [p.item.name, p.field, p.code]);
	assert.deepEqual(of(), [["Bad", "p1", "scan_priority"], ["Empty", "channels", "scan_empty"]]);
	bad.name = "";
	assert.deepEqual(of()[0], ["", "name", "no_name"]);
	bad.name = "ABCDEFGHIJKLMNOPQ";	// one byte past the radio's 16
	assert.deepEqual(of().find((p) => p[1] === "name"), ["ABCDEFGHIJKLMNOPQ", "name", "too_long"]);
	bad.name = "Bad";
	// the priority channel goes with the channel it names
	remove(m, "channels", [b]);
	assert.deepEqual(bad.p1, { kind: "none", ch: null });
	assert.deepEqual(of().filter((p) => p[0] === "Bad"), []);
	// a channel number the codeplug doesn't store is kept and named, not dropped
	bad.channels = [99];
	assert.deepEqual(of().filter((p) => p[0] === "Bad"), [["Bad", "channels", "scan_gone"]]);
	// a stored channel that no zone holds: the radio passes it over, so a warning
	const c = newChannel({ number: 3, name: "C" });
	m.channels.push(c);
	bad.channels = [a, c];
	assert.deepEqual(of().filter((p) => p[0] === "Bad"), [["Bad", "channels", "scan_no_zone"]]);
	bad.channels = [99];
	// a zone whose list was deleted
	m.scanLists = [none];
	const zones = validate(m).filter((p) => p.table === "zones").map((p) => [p.item.name, p.field, p.code]);
	assert.deepEqual(zones, [["Z1", "scanList", "scan_list_gone"]]);
});

// Synthetic RadioReference trunked system pages (made-up names, IDs and frequencies), in the shape a browser's Ctrl+A,
// Ctrl+C of the real page gives: the app's menus and buttons around the blocks, a talkgroup row broken where a badge
// sits in a cell ("ONLINE" under the DEC, "ENC" under the mode), a Copy button after each category's heading
const T = (...c) => c.join("\t");
const RR_JUNK_TOP = ["Database Home", "MyRR", "SUBMISSIONS", "Submit Data", "Premium Subscriber", "Login", "Forums", "Wiki", "Live Audio", "RRDB", "TRS"];
const TG_HEAD = T("DEC ", "HEX ", "MODE ", "ALPHA TAG", "DESCRIPTION", "TAG");
const RR_ONE_SITE = [
	...RR_JUNK_TOP, "Lakeview County Radio", " Menu", "Lakeview County Radio",
	T("System Name:", "Lakeview County Radio"), T("Location:", "Lakeview County, ZZ"), T("County:", "Lakeview"),
	T("System Type:", "Project 25 Phase I"), T("System Voice:", "APCO-25 Common Air Interface Exclusive"),
	T("System ID:", "Sysid: 2C3 WACN: A1B2C"), "", T("Last Updated:", "January 2, 2026, 10:00 am UTC   [Changed a talkgroup]"),
	"Sites and Frequencies", "Talkgroups", "Reports", "Filter", "Search", "?", "Key", "Simulcast",
	"RFSS 1 · 1", "SITE 003 · 3", "NAC 2C3", "6 FREQS · 2 CONTROL",
	"771.10625", "CTRL", "771.35625", "CTRL", "769.40625", "769.65625", "770.10625", "770.35625",
	"Talkgroups", "Sites", "Navigate", "Report", "Filter", "?", "Key", "Grouped", "All Talkgroups", "New/Updated",
	"Log in to search this system's talkgroups by ID, alpha, or name.",
	"Sheriff ", "Copy ", TG_HEAD,
	"1101", T("ONLINE", "44d", "D", "LC SO Dispatch", "Sheriff Dispatch", "Law Dispatch"),
	T("1102", "44e", "D "), T("ENC", "LC SO Tac 1", "Sheriff Tac 1", "Law Tac"),
	T("1103", "44f", "D "), T("enc", "LC SO Tac 2", "Sheriff Tac 2", "Law Tac"),
	"1104", T("ONLINE", "450", "D "), T("ENC", "LC SO Ops", "Sheriff Ops", "Law Tac"),
	"Fire/EMS ", "Copy ", "", "Fire ground channels for interop with the county.", "", TG_HEAD,
	T("2201", "899", "D", "LC Fire Disp", "Fire Dispatch", "Fire Dispatch"),
	T("2202", "89a", "D", "LC Fire Tac 1", "Fire Tac 1", "Fire-Tac"),
	"Rev:", "2.1.9999",
].join("\r\n");

test("RadioReference system page: a single-site P25 page makes the trunked system, its control channels and talkgroups", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode } = await import("../cps/static/js/codeplug/model.js");
	const sp = parseRrSystem(RR_ONE_SITE);
	assert.equal(sp.name, "Lakeview County Radio");
	assert.equal(sp.proto, "p25");
	assert.equal(sp.phase2, false);
	assert.deepEqual([sp.wacn, sp.sysid, sp.ccNac], [0xA1B2C, 0x2C3, 0x2C3]);
	assert.equal(sp.sites.length, 1, "the menus and buttons are no site");
	assert.deepEqual([sp.sites[0].rfss, sp.sites[0].site, sp.sites[0].marked], [1, 3, true]);
	assert.deepEqual(sp.sites[0].control, [771106250, 771356250], "only the frequencies marked CTRL");
	// the talkgroup rows mended, the Copy button's heading kept over the note after it
	assert.deepEqual(sp.talkgroups.sections.map((s) => [s.name, s.rows.length]), [["Sheriff", 4], ["Fire/EMS", 2]]);
	assert.equal(sp.talkgroups.sections[0].rows[0].alpha, "LC SO Dispatch");
	const pv = previewRrSystem(sp, { skipEncrypted: true });
	assert.deepEqual(pv, {
		sites: 1, controls: 2, unmarked: 0, talkgroups: 4, categories: 2, encrypted: 2, partial: 1, phase2: 0, deprecated: 0,
		// a P25 page isn't a TMR brand's, and its control channels aren't the DMR limits'. 
		capplus: false, repeaters: 0, repsLeft: 0, cnplus: false, cnSites: 0, cnSitesLeft: 0, t3: false, capmax: false, keptControls: 2, noLcn: 0, fits: true,
	});
	assert.equal(previewRrSystem(sp, { skipEncrypted: false }).talkgroups, 6);

	const m = empty();
	const r = importRrSystem(m, sp);
	assert.equal(m.w2systems.length, 1);
	const s = m.w2systems[0];
	assert.deepEqual([s.name, s.proto], ["Lakeview County", "p25t"], "the name cut to the radio's 16 characters");
	const x = s.trunk;
	assert.ok(m.systems.includes(x) && x.type === 3);
	assert.equal(x.tx, false, "an imported system listens only");
	assert.deepEqual([x.fields.wacn, x.fields.sysid, x.fields.ccNac], [0xA1B2C, 0x2C3, 0x2C3]);
	assert.deepEqual(x.entries.filter((e) => e.cls === 1).map((e) => [e.group, e.rfss, e.site]), [[0, 1, 3]]);
	assert.deepEqual(x.entries.filter((e) => e.cls === 0).map((e) => [e.group, e.control, e.rxHz]), [[0, true, 771106250], [0, true, 771356250]]);
	assert.deepEqual(r.counts, { channels: 4, zones: 2, contacts: 4, sites: 1, controls: 2, system: s.name });
	assert.ok(r.notes.some((n) => n.code === "encrypted_skipped" && n.n === 2));
	assert.ok(r.notes.some((n) => n.code === "partly_encrypted" && n.n === 1));
	assert.deepEqual(m.zones.map((z) => [z.name, z.channels.length]), [["Sheriff", 2], ["Fire/EMS", 2]]);
	assert.ok(m.channels.every((c) => c.kind === 3 && c.system === x && c.tagTx === false && c.w2sys === 0), "receive-only talkgroup channels");
	assert.deepEqual(m.channels.map((c) => c.contact.id), [1101, 1103, 2201, 2202]);

	// the same page again updates the system: no second one, no doubled talkgroups, the new ones in their zones
	const again = importRrSystem(m, sp, { skipEncrypted: false });
	assert.equal(m.w2systems.length, 1);
	assert.equal(m.systems.length, 1);
	assert.equal(x.entries.length, 3);
	assert.ok(again.notes.some((n) => n.code === "updated"));
	assert.equal(again.counts.channels, 2, "only the encrypted ones were new");
	assert.deepEqual(m.zones.map((z) => [z.name, z.channels.length]), [["Sheriff", 4], ["Fire/EMS", 2]]);

	// a save and a read keep all of it
	const d = decode(encode(m));
	const ds = d.w2systems[0];
	assert.equal(ds.proto, "p25t");
	assert.ok(ds.trunk && d.systems.includes(ds.trunk));
	assert.deepEqual([ds.trunk.fields.wacn, ds.trunk.fields.sysid, ds.trunk.fields.ccNac], [0xA1B2C, 0x2C3, 0x2C3]);
	assert.equal(ds.trunk.tx, false);
	assert.deepEqual(ds.trunk.entries.filter((e) => e.cls === 1).map((e) => [e.rfss, e.site]), [[1, 3]]);
	assert.deepEqual(ds.trunk.entries.filter((e) => e.cls === 0 && e.control).map((e) => e.rxHz).sort(), [771106250, 771356250]);
	assert.equal(d.channels.length, 6);
	assert.ok(d.channels.every((c) => c.kind === 3 && c.system === ds.trunk && !c.tagTx));
	assert.deepEqual(d.zones.map((z) => z.name), ["Sheriff", "Fire/EMS"]);
});

test("RadioReference system page: today's copy of a site card, one row each, makes a site apiece", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	// Today's page has no sites table to copy: each site is a row of its own (RFSS, site, NAC, name, county) with its
	// frequencies on the lines below it, each control channel followed by "CTRL"
	const text = [
		"Login", "Premium Subscriber",
		T("System Name:", "Lakeview County Radio"), T("System Type:", "Project 25 Phase II"),
		T("System Voice:", "APCO-25 Common Air Interface"), T("System ID:", "Sysid: 2AE WACN: BEE00"),
		"", "Sites and Frequencies", "?", T("Frequencies", ""),
		T("1 (1)", "001 (1)", "2A0", "Onondaga Simulcast", "Onondaga", ""), "5 freqs · 4 control",
		"460.3625", "Ctrl", "460.4125", "Ctrl", "460.6125", "Ctrl", "460.7125", "Ctrl", "460.8125",
		T("1 (1)", "002 (1)", "2A1", "Oswego", "Oswego", ""), "4 freqs · 1 control",
		"453.2125", "Ctrl", "453.3125", "453.4125", "453.5125",
		"Sheriff ", "Copy ", T("DEC ", "MODE ", "ALPHA TAG", "DESCRIPTION", "TAG"),
		T("1101", "D", "LC SO Dispatch", "Sheriff Dispatch", "Law Dispatch"),
	].join("\r\n");
	const sp = parseRrSystem(text);
	assert.equal(sp.proto, "p25");
	assert.deepEqual(sp.sites.map((s) => [s.rfss, s.site, s.nac, s.name, s.marked, s.control.length]),
		[[1, 1, 0x2A0, "Onondaga Simulcast", true, 4], [1, 2, 0x2A1, "Oswego", true, 1]], "a site a row, its name kept");
	assert.deepEqual(sp.sites[0].freqs.map((f) => f.hz), [460362500, 460412500, 460612500, 460712500, 460812500],
		"the frequencies below the row are the app's own");
	assert.deepEqual(sp.sites[1].freqs.map((f) => f.hz), [453212500, 453312500, 453412500, 453512500]);
	const pv = previewRrSystem(sp);
	assert.deepEqual([pv.sites, pv.controls, pv.unmarked, pv.talkgroups], [2, 5, 0, 1]);

	const m = empty();
	const r = importRrSystem(m, sp);
	const x = m.w2systems[0].trunk;
	assert.deepEqual(x.entries.filter((e) => e.cls === 1).map((e) => [e.group, e.rfss, e.site]), [[0, 1, 1], [1, 1, 2]],
		"two sites, not one holding both");
	assert.deepEqual(x.entries.filter((e) => e.cls === 0).map((e) => [e.group, e.rxHz]),
		[[0, 460362500], [0, 460412500], [0, 460612500], [0, 460712500], [1, 453212500]]);
	assert.deepEqual([r.counts.sites, r.counts.controls, r.counts.channels], [2, 5, 1]);
});

test("RadioReference system page: a copy that breaks the table into one cell a line keeps a site apiece", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	// A narrow window (or a copy tool) gives the app table one cell a line, and the page's frequency chips are inline
	// elements: run together, the tag sits against the next chip ("460.3625Ctrl460.425", "453.150453.2375")
	const text = [
		"System Name:\tLakeview County Radio", "System Type:\tProject 25 Phase II", "System ID:\tSysid: 2AE WACN: BEE00",
		"Sites and Frequencies", "RFSS", "Site", "NAC", "Name", "County", "Frequencies",
		"1 (1)", "001 (1)", "2A0", "Onondaga Simulcast", "Onondaga", "15 freqs · 4 control",
		"460.3625Ctrl460.425Ctrl460.4375Ctrl460.500Ctrl453.150453.2375",
		"1 (1)", "002 (2)", "2A7", "Madison Simulcast", "Madison", "7 freqs · 4 control",
		"460.350Ctrl460.400Ctrl460.450Ctrl460.475Ctrl460.100460.175460.250",
		"Sheriff ", "Copy ", T("DEC ", "MODE ", "ALPHA TAG", "DESCRIPTION", "TAG"),
		T("1101", "D", "LC SO Dispatch", "Sheriff Dispatch", "Law Dispatch"),
	].join("\r\n");
	const sp = parseRrSystem(text);
	assert.deepEqual(sp.sites.map((s) => [s.rfss, s.site, s.nac, s.name, s.control.length]),
		[[1, 1, 0x2A0, "Onondaga Simulcast", 4], [1, 2, 0x2A7, "Madison Simulcast", 4]], "a site a card, not one holding both");
	assert.deepEqual(sp.sites[0].freqs.map((f) => f.hz),
		[460362500, 460425000, 460437500, 460500000, 453150000, 453237500], "the chips, run together, all read");
	assert.deepEqual(sp.sites[1].freqs.map((f) => f.hz),
		[460350000, 460400000, 460450000, 460475000, 460100000, 460175000, 460250000]);
	const pv = previewRrSystem(sp);
	assert.deepEqual([pv.sites, pv.controls, pv.unmarked], [2, 8, 0]);
	const m = empty();
	const r = importRrSystem(m, sp);
	const x = m.w2systems[0].trunk;
	assert.deepEqual(x.entries.filter((e) => e.cls === 1).map((e) => [e.group, e.rfss, e.site]), [[0, 1, 1], [1, 1, 2]]);
	assert.deepEqual(x.entries.filter((e) => e.cls === 0).map((e) => [e.group, e.rxHz]),
		[[0, 460362500], [0, 460425000], [0, 460437500], [0, 460500000],
			[1, 460350000], [1, 460400000], [1, 460450000], [1, 460475000]]);
	assert.deepEqual([r.counts.sites, r.counts.controls, r.counts.channels], [2, 8, 1]);
});

test("RadioReference system page: a multi-site Phase II table, sites with and without marks, zones split at 80", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode } = await import("../cps/static/js/codeplug/model.js");
	// the page's type says Phase II; the talkgroups' own modes say which are Phase 1 (D) and which Phase 2 (T)
	const big = Array.from({ length: 85 }, (_, i) => T(String(3000 + i), i % 3 ? "D" : "T", `Ops ${i}`, `Operations ${i}`, "Public Works"));
	const text = [
		"Login", "Premium Subscriber", "Advertisement",
		"System Name:", "Ridge Valley Regional", "System Type:", "Project 25 Phase II", "System Voice:", "APCO-25 Common Air Interface Exclusive",
		"Sysid:", "3A1", "WACN:", "BEE0F", "",
		T("RFSS", "SITE", "NAC", "NAME", "COUNTY", "FREQUENCIES", ""),
		T("1 (1)", "001 (1)", "3A1", "North Hill", "Ridge", ""), "4 FREQS · 2 CONTROL", "851.0125", "CTRL", "851.2625", "CTRL", "852.5375", "853.0625", "",
		// an older copy: the control channels marked with a c, the frequencies in the row's cells
		T("1 (1)", "002 (2)", "3A1", "South Hill", "Valley", "852.1125c", "853.4875", "854.0125c"),
		T("", "", "", "", "", "855.2375"),
		// a copy without marks: every frequency is a candidate
		T("1 (1)", "010 (A)", "3A1", "East Ridge", "Valley", ""), "3 FREQS", "856.1125", "857.2375", "858.3625", "",
		T("2 (2)", "300 (12C)", "3A1", "Mobile", "Ridge", ""), "0 FREQS", "No frequencies on file", "",
		"Big Category ", "Copy ", T("DEC ", "MODE ", "ALPHA TAG", "DESCRIPTION", "TAG"), ...big,
		"Footer", "Contact Us", "Privacy Policy",
	].join("\n");
	const sp = parseRrSystem(text);
	assert.equal(sp.proto, "p25");
	assert.equal(sp.phase2, true);
	assert.deepEqual([sp.wacn, sp.sysid, sp.ccNac], [0xBEE0F, 0x3A1, 0x3A1]);
	assert.deepEqual(sp.sites.map((s) => [s.rfss, s.site, s.name, s.marked, s.control.length]),
		[[1, 1, "North Hill", true, 2], [1, 2, "South Hill", true, 2], [1, 10, "East Ridge", false, 3], [2, 300, "Mobile", false, 0]]);
	assert.deepEqual(sp.sites[1].freqs.map((f) => f.hz), [852112500, 853487500, 854012500, 855237500]);
	const pv = previewRrSystem(sp, { phase2Rx: false, skipEncrypted: false });
	assert.deepEqual([pv.sites, pv.controls, pv.unmarked, pv.talkgroups, pv.phase2, pv.encrypted], [3, 7, 1, 56, 29, 0]);

	const m = empty();
	const r = importRrSystem(m, sp, { phase2Rx: false, skipEncrypted: false });
	const x = m.w2systems[0].trunk;
	assert.deepEqual(x.entries.filter((e) => e.cls === 1).map((e) => [e.group, e.rfss, e.site]), [[0, 1, 1], [1, 1, 2], [2, 1, 10]],
		"a site without frequencies is left out");
	assert.deepEqual(x.entries.filter((e) => e.cls === 0 && e.group === 2).map((e) => e.rxHz), [856112500, 857237500, 858362500]);
	assert.ok(r.notes.some((n) => n.code === "phase2_system"), "the type says Phase II: said so");
	assert.ok(r.notes.some((n) => n.code === "phase2_skipped" && n.n === 29), "Phase II (TDMA) talkgroups are skipped and counted");
	assert.ok(r.notes.some((n) => n.code === "unmarked" && n.n === 1));
	assert.deepEqual(m.zones.map((z) => [z.name, z.channels.length]), [["Big Category", 56]]);
	const d = decode(encode(m));
	assert.equal(d.channels.length, 56);
	assert.equal(d.w2systems[0].trunk.entries.length, 10);
});

test("RadioReference system page: a codeplug with the older zone records takes zones of 36, never more", async () => {
	const { parseRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, validate } = await import("../cps/static/js/codeplug/model.js");
	const { ZONE_LAYOUT } = await import("../cps/static/js/codeplug/records.js");
	const rows = Array.from({ length: 85 }, (_, i) => T(String(4000 + i), "D", `TG ${i}`, `Talkgroup ${i}`, "Public Works"));
	const sp = parseRrSystem([
		"System Name:", "Ridge Valley Regional", "System Type:", "Project 25 Phase I", "Sysid:", "3A1", "WACN:", "BEE0F",
		T("DEC ", "MODE ", "ALPHA TAG", "DESCRIPTION", "TAG"), ...rows,
	].join("\n"));
	// The older codeplug's zone record holds 16 channels plus the extension's 20: a zone of 100 would be one the
	// model refuses to save (and the radio would read past the record), so the import splits at 36
	const m = empty();
	m.base.bytes[ZONE_LAYOUT] = 0xFF;
	const r = importRrSystem(m, sp, { zones: false });
	assert.deepEqual(m.zones.map((z) => z.channels.length), [36, 36, 13]);
	assert.deepEqual(r.counts.zones, 3);
	assert.equal(validate(m).filter((p) => p.level === "error" && p.table === "zones").length, 0, "a codeplug that still saves");
});

test("RadioReference system page: a statewide system is cut to what the radio holds, with room kept for talkgroups", async () => {
	const { parseRrSystem, importRrSystem, systemName } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, encode, decode } = await import("../cps/static/js/codeplug/model.js");
	const rows = [];
	for (let i = 1; i <= 120; i++) rows.push(T("1", String(i), `Site ${i}`, "Ridge", `851.${String(1000 + i).slice(1)}5c`, "860.0125c", "860.5125c"));
	const tgs = Array.from({ length: 600 }, (_, i) => T(String(5000 + i), "D", `Unit ${i}`, `Unit ${i}`, "Law Dispatch"));
	const sp = parseRrSystem(["System Name:\tState Wide Area: Statewide Radio", "System Type:\tProject 25 Phase I", "System ID:\tSysid: 101 WACN: 12345",
		T("RFSS", "Site", "Name", "County", "Freqs"), ...rows, "State Police", "Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"), ...tgs].join("\n"));
	assert.equal(sp.sites.length, 120);
	assert.equal(sp.sites[4].name, "Site 5");
	const m = empty();
	const r = importRrSystem(m, sp);
	assert.equal(r.counts.system, "State Wide Area");
	assert.ok(r.counts.sites > 5 && r.counts.sites < 120, `some sites: ${r.counts.sites}`);
	assert.ok(r.counts.channels > 50 && r.counts.channels < 600, `some talkgroups: ${r.counts.channels}`);
	assert.ok(r.notes.some((n) => n.code === "too_many_sites" && n.n === 120 - r.counts.sites));
	assert.ok(m.systems[0].entries.length <= 256);
	const d = decode(encode(m));	// the save fits the settings area
	assert.equal(d.channels.length, r.counts.channels);
	assert.equal(systemName("Lake County Public Safety System"), "Lake County");
	assert.equal(systemName("Metro Trunked Radio System"), "Metro");
	assert.equal(systemName("ABCDEFGHIJKLMNOPQRSTUV"), "ABCDEFGHIJKLMNOP");
});

test("RadioReference system page: a Phase II type is decided by the talkgroups, and a TDMA-only system is refused", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem, RrError } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	// Onondaga County's page says Project 25 Phase II (the RadioReference wiki says Phase I): the talkgroup mode column
	// is what each one really is, D FDMA and T TDMA
	const page = (modes) => parseRrSystem([
		T("System Name:", "CNY Interoperable Consortium"), T("System Type:", "Project 25 Phase II"),
		T("System Voice:", "APCO-25 Common Air Interface Exclusive"), T("System ID:", "Sysid: 2AE WACN: BEE00"),
		T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Onondaga Simulcast", "Onondaga", ""),
		"2 FREQS · 2 CONTROL", "460.3625", "CTRL", "460.425", "CTRL",
		"Onondaga Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"), ...modes,
	].join("\n"));
	const sp = page([T("1101", "D", "OC SO Disp", "Sheriff Dispatch", "Law Dispatch"), T("1102", "T", "OC SO Tac", "Sheriff Tac", "Law Tac"),
		T("1103", "D", "OC Fire", "Fire Dispatch", "Fire Dispatch")]);
	assert.equal(sp.phase2, true, "the page's type");
	const pv = previewRrSystem(sp, { phase2Rx: false, skipEncrypted: true });
	assert.deepEqual([pv.talkgroups, pv.phase2], [2, 1], "the FDMA ones come in, the TDMA one doesn't");
	const m = empty();
	const r = importRrSystem(m, sp, { phase2Rx: false });
	assert.deepEqual(m.channels.map((c) => c.contact.id), [1101, 1103]);
	assert.ok(r.notes.some((n) => n.code === "phase2_skipped" && n.n === 1));
	assert.ok(r.notes.some((n) => n.code === "phase2_system"), "the type says Phase II: said so");
	// every talkgroup TDMA: nothing of it could be heard, so nothing is made
	const m2 = empty();
	assert.throws(() => importRrSystem(m2, page([T("1201", "T", "Ops 1", "Ops 1", "Law Tac"), T("1202", "TE", "Ops 2", "Ops 2", "Law Tac")]), { phase2Rx: false }),
		(e) => e instanceof RrError && e.code === "phase2_only" && e.params.n === 2);
	assert.equal((m2.w2systems ?? []).length + m2.systems.length + m2.channels.length, 0, "nothing made");
});

// The firmware receives Phase 2 (CONFIG_P25_PHASE2, upstream #1711): a Phase II page's TDMA talkgroups come in with the
// rest, receive only. Shaped like RadioReference's Regional Wireless Cooperative page (sid 2508, Phoenix AZ: Project 25
// Phase II, System ID 534, WACN BEE08, its sites' NACs 530-534), with a TDMA talkgroup added
test("RadioReference system page: Phase II with Phase 2 receive: TDMA talkgroups imported, receive only (RWC, sid 2508)", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode } = await import("../cps/static/js/codeplug/model.js");
	const sp = parseRrSystem([
		T("System Name:", "Regional Wireless Cooperative (RWC)"), T("System Type:", "Project 25 Phase II"),
		T("System Voice:", "APCO-25 Common Air Interface Exclusive"), T("System ID:", "Sysid: 534 WACN: BEE08"),
		T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""),
		T("001 (1)", "Simulcast B: Phoenix Fire and Public Works", "Maricopa", ""),
		"4 FREQS · 4 CONTROL", "770.83125", "CTRL", "771.13125", "CTRL", "771.18125", "CTRL", "771.43125", "CTRL",
		T("001 (2)", "Simulcast A: Phoenix PD and City Services", "Maricopa", ""),
		"4 FREQS · 4 CONTROL", "771.68125", "CTRL", "771.79375", "CTRL", "772.04375", "CTRL", "772.18125", "CTRL",
		"Mutual Aid Channels", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"),
		T("1730", "D", "G1 Interop", "G1 Interop A", "Interop"), T("2849", "D", "G2 Interop", "G2 Interop B", "Interop"),
		T("4516", "D", "OCEAN 1", "O01 OCEAN 1 Interop", "Interop"), T("4515", "T", "OCEAN 2", "O02 OCEAN 2 Interop", "Interop"),
		T("4514", "TE", "OCEAN 3", "O03 OCEAN 3 Interop", "Interop"),
	].join("\n"));
	assert.equal(sp.proto, "p25");
	assert.equal(sp.phase2, true);
	assert.deepEqual([sp.wacn, sp.sysid], [0xBEE08, 0x534]);
	assert.deepEqual(sp.sites.map((s) => s.control.length), [4, 4]);
	assert.deepEqual(sp.sites[0].control, [770831250, 771131250, 771181250, 771431250]);
	const pv = previewRrSystem(sp, { skipEncrypted: true });
	// the TDMA ones counted and kept; the encrypted TDMA one (TE) still skipped as encrypted
	assert.deepEqual([pv.sites, pv.controls, pv.talkgroups, pv.phase2, pv.encrypted], [2, 8, 4, 2, 1]);
	const m = empty();
	const r = importRrSystem(m, sp);
	assert.deepEqual(m.channels.map((c) => c.contact.id), [1730, 2849, 4516, 4515], "4515 (TDMA) imported");
	assert.ok(!r.notes.some((n) => n.code === "phase2_skipped"), "nothing skipped for being TDMA");
	assert.ok(r.notes.some((n) => n.code === "phase2_system"), "the type says Phase II: said so");
	const x = m.w2systems[0].trunk;
	assert.deepEqual([x.fields.wacn, x.fields.sysid], [0xBEE08, 0x534]);
	assert.equal(x.entries.filter((e) => e.cls === 0 && e.control).length, 8);
	assert.ok(m.channels.every((c) => c.rxOnly !== false), "receive only");
	const d = decode(encode(m));
	assert.equal(d.channels.length, 4);
	assert.deepEqual(d.channels.map((c) => c.contact.id), [1730, 2849, 4516, 4515]);
});

test("RadioReference system page: a DMR Tier III (Capacity Max) page makes the trunked system; Connect Plus isn't followed", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem, RrError } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode } = await import("../cps/static/js/codeplug/model.js");
	const en = JSON.parse(readFileSync(new URL("../cps/i18n/en.json", import.meta.url), "utf8"));
	const dmr = parseRrSystem([T("System Name:", "Harbor Net"), T("System Type:", "DMR Tier 3 Capacity Max"), T("System Voice:", "DMR"),
		T("System ID:", "HEX: 1f DEC: 31"), T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Pier", "Harbor", ""),
		"2 FREQS · 1 CONTROL", "01", "451.1125", "CTRL", "02", "452.2125",
		"Pier talkgroups Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"),
		T("101", "D", "Dock", "Dock crew", "Business"), T("102", "DE", "Yard", "Yard crew", "Business")].join("\n"));
	assert.equal(dmr.proto, "dmrt");
	assert.equal(dmr.capmax, true, "Capacity Max is marked while reusing the Tier III engine");
	assert.equal(dmr.variant, "capmax");
	assert.equal(dmr.colorCode, null, "the system page gives no color code");
	const pv = previewRrSystem(dmr, { skipEncrypted: true });
	assert.deepEqual([pv.sites, pv.controls, pv.talkgroups, pv.phase2, pv.capmax], [1, 1, 1, 0, true], "a DMR talkgroup isn't a P25 Phase II one");
	const m = empty();
	const r = importRrSystem(m, dmr);
	const s = m.w2systems[0];
	assert.deepEqual([s.name, s.proto], ["Harbor Net", "dmrt"]);
	const x = s.trunk;
	assert.ok(m.systems.includes(x) && x.type === 1);
	assert.equal(x.tx, false, "listen only");
	assert.equal(x.fields.capacityMax, true, "explicit Capacity Max marker in the Tier III system record");
	assert.equal(x.fields.learnSystem, true, "the network is learned from the air: RadioReference gives no DMRLA");
	assert.deepEqual(x.entries.map((e) => [e.cls, e.control, e.rxHz, e.chan, e.cc]), [[0, true, 451112500, 1, null]],
		"the page's channel number is the entry's LCN; a site that gives no color code takes any");
	assert.deepEqual(r.counts, { channels: 1, zones: 1, contacts: 1, sites: 1, controls: 1, system: "Harbor Net" });
	assert.ok(r.notes.some((n) => n.code === "dmr_learn"));
	assert.ok(r.notes.some((n) => n.code === "dmr_capmax"), "the import says Capacity Max is beta and listen only");
	assert.deepEqual(m.channels.map((c) => [c.kind, c.mode, c.system === x, c.tagTx, c.contact.id]), [[1, "dmr", true, false, 101]]);
	// a save and a read keep it
	const d = decode(encode(m));
	assert.equal(d.w2systems[0].proto, "dmrt");
	assert.ok(d.w2systems[0].trunk && d.systems.includes(d.w2systems[0].trunk));
	assert.equal(d.w2systems[0].trunk.fields.learnSystem, true);
	assert.equal(d.w2systems[0].trunk.fields.capacityMax, true, "the Capacity Max marker round-trips");
	assert.equal(d.w2systems[0].trunk.tx, false, "a Capacity Max record stays listen only after a read");
	assert.deepEqual(d.w2systems[0].trunk.entries.filter((e) => e.cls === 0 && e.control).map((e) => e.rxHz), [451112500]);
	assert.deepEqual(d.channels.map((c) => [c.kind, c.contact.id]), [[1, 101]]);
	// Standard Tier III is not marked Capacity Max; updating it from a Capacity Max page sets the marker and listen only
	const std = parseRrSystem([T("System Name:", "Harbor Net"), T("System Type:", "DMR Tier 3 Standard"),
		T("System Voice:", "DMR"), T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Pier", "Harbor", ""),
		"2 FREQS · 1 CONTROL", "01", "451.1125", "CTRL", "02", "452.2125"].join("\n"));
	assert.deepEqual([std.proto, std.capmax, std.variant], ["dmrt", false, "t3"]);
	const ms = empty();
	const rs = importRrSystem(ms, std);
	assert.equal(ms.w2systems[0].trunk.fields.capacityMax, false);
	assert.ok(!rs.notes.some((n) => n.code === "dmr_capmax"));
	const m2 = empty();
	importRrSystem(m2, std);
	m2.w2systems[0].trunk.tx = true;
	importRrSystem(m2, dmr);
	assert.equal(m2.w2systems[0].trunk.fields.capacityMax, true);
	assert.equal(m2.w2systems[0].trunk.tx, false, "a Capacity Max update forces listen only");
	// CPS labels and the no-transmit rule for Capacity Max; the system record writes option bit 0x2000
	const { t3System } = await import("../cps/static/js/codeplug/mode_t3.js");
	const fp = t3System.newFields();
	assert.equal(fp.capacityMax, false);
	assert.equal(t3System.noTx({ ...fp, capacityMax: true }), true);
	assert.equal(t3System.noTx(fp), false);
	assert.match(t3System.identity({ ...fp, capacityMax: true }), /Capacity Max \(beta\)/);
	assert.ok(t3System.fields().some((f) => f.key === "capacityMax" && f.label === "editor.t3.opt.capacityMax"));
	assert.match(en["editor.t3.opt.capacityMax_help"], /FID 0x10/);
	// the manufacturers' own trunking: XPT and a non-standard Tier III are still refused (Connect Plus has its own
	// receive-only beta path: mode_cn.js, the tests below); a brand page can still bring its carriers as DMR channels
	for (const type of ["DMR Hytera XPT", "DMR Tier 3 Non-Standard"]) {
		const sp = parseRrSystem(T("System Type:", type));
		assert.equal(sp.proto, "dmr", type);
		assert.throws(() => importRrSystem(empty(), sp), (e) => e instanceof RrError && e.code === "trunk_dmr", type);
	}
	const xpt = parseRrSystem([T("System Name:", "Harbor XPT"), T("System Type:", "DMR Hytera XPT"),
		T("System Voice:", "DMR"), T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Pier", "Harbor", ""),
		"2 FREQS · 1 CONTROL", "01", "451.1125", "CTRL", "02", "452.2125"].join("\n"));
	assert.throws(() => importRrSystem(empty(), xpt), (e) => e instanceof RrError && e.code === "trunk_dmr");
	const mb = empty();
	const rb = importRrSystem(mb, xpt, { frequencies: true });
	assert.deepEqual(rb.counts.freqs, 2, "both carriers came in");
	assert.deepEqual(mb.channels.map((c) => [c.mode, c.rxHz, c.rxOnly]), [["dmr", 451112500, true], ["dmr", 452212500, true]]);
	// the radio tracks 4 control channels at once, and scans a system's first 8 channels
	const wide = parseRrSystem([T("System Name:", "Harbor Net"), T("System Type:", "DMR Tier 3 Capacity Max"),
		T("System Voice:", "DMR"), T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Pier", "Harbor", ""),
		"5 FREQS · 5 CONTROL", "01", "451.1125", "CTRL", "02", "452.2125", "CTRL", "03", "453.1125", "CTRL",
		"04", "454.1125", "CTRL", "05", "455.1125", "CTRL"].join("\n"));
	assert.equal(previewRrSystem(wide).keptControls, 4, "the preview says how many of them the radio tracks");
	const rw = importRrSystem(empty(), wide);
	assert.equal(rw.counts.controls, 4, "the fifth is left out");
	assert.ok(rw.notes.some((n) => n.code === "t3_ctrl_left" && n.n === 1), "and the import says so");
	assert.equal(parseRrSystem([T("System Type:", "Motorola Type II SmartZone"), T("System Voice:", "Analog and APCO-25 Common Air Interface")].join("\n")).proto, "other");
	assert.equal(parseRrSystem("Frequency\tInput\tTone\tAlpha Tag\tMode\n146.835\t146.235\t88.5 PL\tW2X\tFM"), null);
});

test("RadioReference: a copied talkgroup table with ONLINE and ENC badges reads as whole rows", async () => {
	const { parseRr, importRr, tgMode } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const p = parseRr(["County ", "Copy ", TG_HEAD, "501", T("ONLINE", "1f5", "D", "Disp", "Dispatch", "Law Dispatch"),
		T("502", "1f6", "D "), T("ENC", "Tac", "Tac", "Law Tac")].join("\n"));
	assert.deepEqual(p.sections.map((s) => [s.name, s.rows.map((r) => [r.dec, r.mode, r.alpha])]), [["County", [["501", "D", "Disp"], ["502", "D ENC", "Tac"]]]]);
	const m = empty();
	importRr(m, p, { skipEncrypted: true });
	assert.deepEqual(m.contacts.map((c) => c.id), [501]);
	assert.deepEqual(tgMode("DE"), { tdma: false, enc: 2 });
	assert.deepEqual(tgMode("Te"), { tdma: true, enc: 1 });
	assert.deepEqual(tgMode("T enc"), { tdma: true, enc: 1 });
	assert.deepEqual(tgMode("D"), { tdma: false, enc: 0 });
});

test("contact modes (update 20): each contact's mode round-trips in key 0x8025; an NXDN or P25 ID out of its range is a problem", async () => {
	const { decode, encode, empty, newContact, numberAll, validate } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	m.contacts.push(newContact({ name: "Main", id: 201 }), newContact({ name: "Base", id: 2002, type: "private", mode: "nxdn" }),
		newContact({ name: "PD Ops", id: 1001, mode: "p25" }), newContact({ name: "Joe", id: 9991234, type: "private", mode: "dmr" }));
	numberAll(m);
	const img = encode(m);
	assert.deepEqual([...getValue(decodeArea(img.bytes).entries, 0x8025)], [0b01111000]);
	const d = decode(img);
	assert.deepEqual(d.contacts.map((c) => c.mode ?? "any"), ["any", "nxdn", "p25", "dmr"]);
	d.contacts[1].id = 70000;
	assert.ok(validate(d).some((p) => p.code === "id_mode_range" && p.params.max === 65519));
	// none marked: no key at all
	for (const c of d.contacts) c.mode = "any";
	d.contacts[1].id = 2002;
	assert.equal(getValue(decodeArea(encode(d).bytes).entries, 0x8025), null);
});

test("pagers (paging.md 3): the Paging tab's pagers round-trip in 0x0B00 with their names, and a channel is given one", async () => {
	const { decode, encode, empty, newChannel, numberAll } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	m.pagers.push({ name: "FD Dispatch", kind: 2, cap: 265, aHz10: 0, bHz10: 0, aLen: 0, bLen: 0 },
		{ name: "EMS", kind: 1, cap: 0, aHz10: 9537, bHz10: 10000, aLen: 10, bLen: 30 });
	m.channels.push(newChannel({ name: "Fire", pager: 0 }), newChannel({ name: "Plain" }));
	numberAll(m);
	const img = encode(m);
	const ks = decodeArea(img.bytes).entries;
	// pager 0: QCII (flags 5), cap 265 (0x0109), no tones of its own, the standard lengths
	// (the record is twenty-six bytes: a page may carry a third and a fourth tone, each tone its own length, and the
	// pair it is sent with; past the fourteen a version 2 record had: pager.h PAGER_REC_LEN)
	assert.deepEqual([...getValue(ks, 0x0B00)], [5, 0, 9, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	// pager 1: two-tone (flags 3), 953.7 and 1000.0 Hz, 1.0 s and 3.0 s (bytes 8 and 9, and again in sixteen bits)
	assert.deepEqual([...getValue(ks, 0x0B01)], [3, 0, 0, 0, 0x41, 0x25, 0x10, 0x27, 10, 30, 0, 0, 0, 0, 10, 0, 30, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual([...getValue(ks, 0x8045)], [1], "channel 1 is given pager 1 (index 0)");
	const d = decode(img);
	assert.deepEqual(d.pagers.map((p) => [p.name, p.kind, p.cap, p.aHz10, p.bHz10, p.aLen, p.bLen, p.cHz10, p.dHz10]),
		[["FD Dispatch", 2, 265, 0, 0, 0, 0, 0, 0], ["EMS", 1, 0, 9537, 10000, 10, 30, 0, 0]]);
	assert.deepEqual(d.channels.map((c) => c.pager ?? null), [0, null]);
	// the list shrinking takes the keys past it and the assignments with it
	d.pagers.splice(1, 1);
	const again = decodeArea(encode(d).bytes).entries;
	assert.equal(getValue(again, 0x0B01), null);
	assert.deepEqual([...getValue(again, 0x8045)], [1], "channel 1 still uses pager 0");
	// A page of three and of four tones (paging.md 3): bytes 10-13 carry them and byte 1 says how many
	const multi = empty();
	multi.pagers.push({ name: "Three", kind: 1, cap: 0, aHz10: 3217, bHz10: 9281, aLen: 0, bLen: 0, cHz10: 6009, dHz10: 0 },
		{ name: "Four", kind: 1, cap: 0, aHz10: 3217, bHz10: 9281, aLen: 0, bLen: 0, cHz10: 6009, dHz10: 20438 });
	numberAll(multi);
	const mk = decodeArea(encode(multi).bytes).entries;
	assert.deepEqual([...getValue(mk, 0x0B00)], [3, 1, 0, 0, 0x91, 0x0C, 0x41, 0x24, 0, 0, 0x79, 0x17, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual([...getValue(mk, 0x0B01)], [3, 2, 0, 0, 0x91, 0x0C, 0x41, 0x24, 0, 0, 0x79, 0x17, 0xD6, 0x4F, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual(decode(encode(multi)).pagers.map((p) => [p.cHz10, p.dHz10]), [[6009, 0], [6009, 20438]]);
	// The tones a page is SENT with (paging.md 3, a Kenwood's Encode tones): bytes 22-25, 0 sending the pair it listens
	// for, which is what a twenty-two byte record means
	const enc = empty();
	enc.pagers.push({ name: "Sent", kind: 1, cap: 0, aHz10: 9537, bHz10: 10000, encAHz10: 4732, encBHz10: 7943 },
		{ name: "Hears", kind: 1, cap: 0, aHz10: 9537, bHz10: 10000 });
	const ek = decodeArea(encode(enc).bytes).entries;
	assert.deepEqual([...getValue(ek, 0x0B00)].slice(22), [0x7C, 0x12, 0x07, 0x1F], "473.2 and 794.3 Hz, the pair it sends");
	assert.deepEqual([...getValue(ek, 0x0B01)].slice(22), [0, 0, 0, 0], "no pair of its own: it sends the ones it hears");
	assert.deepEqual(decode(encode(enc)).pagers.map((p) => [p.encAHz10, p.encBHz10]), [[4732, 7943], [0, 0]]);
	// Each tone has its own length, and any of them may run 60 s (paging.md 3.1): 600 is 100 ms units
	const long = empty();
	long.pagers.push({ name: "Long", kind: 1, cap: 0, aHz10: 3217, bHz10: 9281, aLen: 600, bLen: 600,
		cHz10: 6009, dHz10: 20438, cLen: 600, dLen: 600 });
	const lk = decodeArea(encode(long).bytes).entries;
	const lr = [...getValue(lk, 0x0B00)];
	assert.deepEqual(lr.slice(14, 22), [88, 2, 88, 2, 88, 2, 88, 2]);	// 600 in little endian
	// the one byte an older firmware reads holds what it can, 25.5 s
	assert.deepEqual([lr[8], lr[9]], [255, 255]);
	assert.deepEqual(decode(encode(long)).pagers.map((p) => [p.aLen, p.bLen, p.cLen, p.dLen]), [[600, 600, 600, 600]]);
	// a channel left pointing past the list (its pager deleted) keeps no assignment, whether the model holds the code
	// in the list every channel has or in the single field an older editor writes
	d.channels[0].pagers = [5];
	assert.equal(getValue(decodeArea(encode(d).bytes).entries, 0x8045), null);
	delete d.channels[0].pagers;
	d.channels[0].pager = 5;
	assert.equal(getValue(decodeArea(encode(d).bytes).entries, 0x8045), null);
	d.channels[0].pager = 0;
	// no pagers at all: no keys
	d.pagers.length = 0;
	const none = decodeArea(encode(d).bytes).entries;
	assert.deepEqual([getValue(none, 0x0B00), getValue(none, 0x8044), getValue(none, 0x8045)], [null, null, null]);
	// and no page groups either
	assert.deepEqual([getValue(none, 0x804B), getValue(none, 0x8060)], [null, null]);
});

test("page codes (paging.md 3.1): a channel answers up to ten pagers in a page group, and one stays in 0x8045", async () => {
	const { decode, encode, empty, newChannel, numberAll } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const { pagerCodes } = await import("../cps/static/js/codeplug/pagers.js");
	const m = empty();
	m.pagers.push(...["Engine 1", "Medic 3", "Chief 9", "CD-131"].map((name) =>
		({ name, kind: 1, cap: 0, aHz10: 4732, bHz10: 7943, aLen: 100, bLen: 200 })));
	// channel 1 and 2 answer three codes (the same three: one group record), channel 3 one, channel 4 none
	m.channels.push(newChannel({ name: "Dispatch", pagers: [0, 1, 2] }), newChannel({ name: "EMS", pagers: [0, 1, 2] }),
		newChannel({ name: "Fire", pager: 3 }), newChannel({ name: "Plain" }));
	numberAll(m);
	const ks = decodeArea(encode(m).bytes).entries;
	// the single code keeps its own byte (channel 3 is pager 4, index 3); the two group channels take 0x804B
	assert.deepEqual([...getValue(ks, 0x8045)], [0, 0, 4], "channel 3 answers pager 4 (index 3)");
	assert.deepEqual([...getValue(ks, 0x804B)], [1, 1], "channels 1 and 2 name group 1");
	// group 1: a count and three indexes + 1, the eleven bytes the record holds
	assert.deepEqual([...getValue(ks, 0x8060)], [3, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0]);
	assert.equal(getValue(ks, 0x8061), null, "two channels with the same codes share one group");
	const d = decode(encode(m));
	assert.deepEqual(d.channels.map((c) => pagerCodes(c)), [[0, 1, 2], [0, 1, 2], [3], []]);
	assert.deepEqual(d.channels.map((c) => c.pager ?? null), [null, null, 3, null], "only a single code is c.pager");
	// a channel of eleven codes is written as ten: the firmware's own limit, not a silent eleventh
	const many = empty();
	for (let i = 0; i < 11; i++) many.pagers.push({ name: `P${i}`, kind: 1, cap: 0, aHz10: 4732, bHz10: 7943 });
	many.channels.push(newChannel({ name: "All", pagers: [...Array(11).keys()] }));
	numberAll(many);
	const mk = decodeArea(encode(many).bytes).entries;
	assert.equal(getValue(mk, 0x8060)[0], 10);
	assert.equal(getValue(mk, 0x8045), null);
	assert.deepEqual(decode(encode(many)).channels[0].pagers, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], "the tenth code is the last kept");
	// a channel that drops back to one code leaves no group behind
	d.channels[0].pagers = [1];
	d.channels[1].pagers = [];
	d.channels[1].pager = null;
	delete d.channels[1].pagers;
	delete d.channels[1].pager;
	const back = decodeArea(encode(d).bytes).entries;
	assert.equal(getValue(back, 0x804B), null, "no channel names a group: the key goes");
	assert.equal(getValue(back, 0x8060), null, "and the group records with it");
	assert.deepEqual([...getValue(back, 0x8045)], [2, 0, 4]);
});

test("pagers (paging.md 5): the alert sound is 1-3 tones in 0x8046, and an absent one is the radio's own", async () => {
	const { decode, encode, empty, numberAll } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	m.pagerAlert = [{ hz: 800, ms: 250 }, { hz: 1200, ms: 1250 }];
	numberAll(m);
	const ks = decodeArea(encode(m).bytes).entries;
	assert.deepEqual([...getValue(ks, 0x8046)], [2, 0x20, 0x03, 0xFA, 0x00, 0xB0, 0x04, 0xE2, 0x04]);
	const d = decode(encode(m));
	assert.deepEqual(d.pagerAlert, [{ hz: 800, ms: 250 }, { hz: 1200, ms: 1250 }]);
	// a sound the radio can't play is no key at all: too many tones, a tone under the band, over the total
	for (const bad of [[{ hz: 800, ms: 100 }, { hz: 900, ms: 100 }, { hz: 1000, ms: 100 }, { hz: 1100, ms: 100 }],
		[{ hz: 100, ms: 200 }], [{ hz: 1000, ms: 1500 }, { hz: 1000, ms: 1500 }]]) {
		const x = empty();
		x.pagerAlert = bad;
		assert.equal(getValue(decodeArea(encode(x).bytes).entries, 0x8046), null);
	}
	// none: no key
	assert.equal(getValue(decodeArea(encode(empty()).bytes).entries, 0x8046), null);
});

test("MDC contacts (mdc1200.md 3): a contact of mode MDC 1200 keeps a key of its own and names no digital call", async () => {
	const { decode, encode, empty, newContact, numberAll, validate } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	m.contacts.push(newContact({ name: "Dispatch", id: 0x1234, type: "private", mode: "mdc" }),
		newContact({ name: "Base", id: 2002, type: "private", mode: "dmr" }));
	numberAll(m);
	const ks = decodeArea(encode(m).bytes).entries;
	// the MDC contact leaves its two bits at any: no digital mode finds it by that ID
	assert.deepEqual([...getValue(ks, 0x8025)], [0b100]);
	assert.deepEqual([...getValue(ks, 0x8043)], [1]);	// trimmed after the last MDC contact
	const d = decode(encode(m));
	assert.deepEqual(d.contacts.map((c) => c.mode), ["mdc", "dmr"]);
	// an MDC unit ID is 0001-FFFF
	d.contacts[0].id = 70000;
	assert.ok(validate(d).some((p) => p.code === "id_mode_range" && p.params.max === 65535));
	// none marked: neither key is written
	d.contacts[0].mode = "any";
	d.contacts[1].mode = "any";
	d.contacts[0].id = 0x1234;
	assert.deepEqual([getValue(decodeArea(encode(d).bytes).entries, 0x8043), getValue(decodeArea(encode(d).bytes).entries, 0x8025)],
		[null, null]);
});

test("MDC one ID (mdc1200.md 3): a channel keeps its setting alone, and a channel's own ID of an earlier version is dropped", async () => {
	const { decode, encode, empty, newChannel, numberAll } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue, setValue, putArea } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	m.channels.push(newChannel({ name: "FD", mdc: 1 }));
	m.channels[0].mdcId = 0x1234;		// an earlier version's per-channel ID: no longer written
	numberAll(m);
	const img = encode(m);
	const ks = decodeArea(img.bytes).entries;
	assert.deepEqual([...getValue(ks, 0x803D)], [1]);
	assert.equal(getValue(ks, 0x803E), null);
	assert.equal("mdcId" in decode(img).channels[0], false);
	// an image that still carries the retired key: read as absent, dropped by the next save
	putArea(img.bytes, setValue(decodeArea(img.bytes).entries, 0x803E, Uint8Array.of(0x34, 0x12)));
	assert.equal(getValue(decodeArea(img.bytes).entries, 0x803E).length, 2);
	const again = decodeArea(encode(decode(img)).bytes).entries;
	assert.equal(getValue(again, 0x803E), null);
	assert.deepEqual([...getValue(again, 0x803D)], [1]);
});

test("RadioReference (update 20): transmit only on a Ham tag in an amateur band, never 420-430 MHz; a section all skipped isn't counted", async () => {
	const { parseRr, importRr, previewRr } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const H = ["Frequency", "Input", "Tone", "Alpha Tag", "Mode", "Tag"].join("\t");
	const text = ["Ham", H, ["146.940", "146.340", "88.5 PL", "RPT", "FM", "Ham"].join("\t"), ["423.875", "", "", "TAC", "FM", "Ham"].join("\t"),
		["147.000", "", "", "NOTAG", "FM", "Business"].join("\t"), "Gone", H, ["155.000", "", "", "OLD", "FM", "Deprecated"].join("\t")].join("\n");
	const p = parseRr(text);
	assert.equal(previewRr(p).sections, 1, "the all-deprecated section makes no zone");
	const m = empty();
	importRr(m, p);
	const by = Object.fromEntries(m.channels.map((c) => [c.name, c]));
	assert.equal(by.RPT.rxOnly, false);
	assert.equal(by.TAC.rxOnly, true, "420-430 MHz: Line A land mobile");
	assert.equal(by.NOTAG.rxOnly, true, "in the 2 m band but not tagged Ham");
});

test("undo (update 20): a scan list edit is undone", async () => {
	const { History } = await import("../cps/static/js/editor/undo.js");
	const { empty, newChannel } = await import("../cps/static/js/codeplug/model.js");
	const { newScanList } = await import("../cps/static/js/codeplug/scanlists.js");
	const m = empty();
	const c = newChannel({ name: "A" });
	m.channels.push(c);
	const l = newScanList({ name: "L", channels: [c] });
	m.scanLists = [l];
	const h = new History();
	h.record(m);
	l.name = "Changed";
	l.channels.push(c);
	l.p1.kind = "channel";
	m.scanLists.push(newScanList({ name: "New" }));
	h.undo(m);
	assert.equal(m.scanLists.length, 1);
	assert.equal(m.scanLists[0], l);
	assert.equal(l.name, "L");
	assert.equal(l.channels.length, 1);
	assert.equal(l.p1.kind, "none");
});

test("NXDN alias and talk confirmation (update 20): keys 0x8026 and 0x8027 round-trip; blank removes the alias", async () => {
	const { decode, encode, empty } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const { KEY_NXDN_ALIAS, aliasOk } = await import("../cps/static/js/codeplug/nxdnalias.js");
	const m = empty();
	assert.equal(m.general.nxdnAlias, null);
	m.general = { ...m.general, nxdnAlias: "W2ABC", talkConfirm: 1 };
	let img = encode(m);
	assert.deepEqual([...getValue(decodeArea(img.bytes).entries, KEY_NXDN_ALIAS)], [..."W2ABC"].map((c) => c.charCodeAt(0)));
	const d = decode(img);
	assert.equal(d.general.nxdnAlias, "W2ABC");
	assert.equal(d.general.talkConfirm, 1);
	d.general = { ...d.general, nxdnAlias: null };
	img = encode(d);
	assert.equal(getValue(decodeArea(img.bytes).entries, KEY_NXDN_ALIAS), null);
	assert.ok(aliasOk("DISPATCH UNIT1") && !aliasOk("FIFTEEN CHARS!!") && !aliasOk("BADé"));
});

// The page's newer layout (2026-11): a Ctrl+A copy has no talkgroup header row; each table is its heading with the
// Copy button on the same line, then bare rows (DEC, HEX, Mode, Alpha Tag, Description, Tag); "Online" breaks a row
// under its DEC; encryption reads "Enc" (encrypted) or "enc" (partly)
const RR_BARE = [
	...RR_JUNK_TOP, "Lakeview County Radio", "Lakeview County Radio",
	T("System Name:", "Lakeview County Radio"), T("System Type:", "Project 25 Phase I"),
	T("System ID:", "Sysid: 2C3 WACN: A1B2C"),
	"Sites and Frequencies", "Talkgroups", "Key", "Simulcast",
	"RFSS 1 · 1", "Site 003 · 3", "NAC 2C3", "4 freqs · 2 control", "",
	"451.1000", "Ctrl", "451.2000", "Ctrl", "451.3000", "451.4000",
	"Talkgroups", "Sites", "Grouped", "", "All Talkgroups", "", "New/Updated", "Search talkgroups by ID, alpha, or name", "×",
	"Sheriff Copy ",
	T("1100", "44c", "D", "LC SO All Call", "All Call", "Law Talk"),
	"1101", T("Online", "44d", "D", "LC SO Dispatch", "Sheriff Dispatch", "Law Dispatch"),
	T("1102", "44e", "D Enc", "LC SO Tac 1", "Sheriff Tac 1", "Law Tac"),
	T("1103", "44f", "D enc", "LC SO Tac 2", "Sheriff Tac 2", "Law Tac"),
	"Fire/EMS Copy ", "Fire ground channels for interop with the county.", "",
	"2201", T("Online", "899", "D", "LC Fire Disp", "Fire Dispatch", "Fire Dispatch"),
	T("2202", "89a", "T", "LC Fire Tac 1", "Fire Tac 1", "Fire-Tac"),
	"Rev:", "2.1.9999",
].join("\r\n");

test("RadioReference system page, newer layout: bare talkgroup tables under 'Name Copy' headings", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const sp = parseRrSystem(RR_BARE);
	assert.deepEqual([sp.proto, sp.wacn, sp.sysid], ["p25", 0xA1B2C, 0x2C3]);
	assert.deepEqual(sp.sites[0].control, [451100000, 451200000]);
	assert.deepEqual(sp.talkgroups.sections.map((s) => [s.name, s.rows.length]), [["Sheriff", 4], ["Fire/EMS", 2]]);
	assert.deepEqual(sp.talkgroups.sections[0].rows.map((r) => [r.dec, r.mode, r.alpha]),
		[["1100", "D", "LC SO All Call"], ["1101", "D", "LC SO Dispatch"], ["1102", "D Enc", "LC SO Tac 1"], ["1103", "D enc", "LC SO Tac 2"]]);
	const pv = previewRrSystem(sp, { phase2Rx: false, skipEncrypted: true });
	assert.deepEqual([pv.talkgroups, pv.categories, pv.encrypted, pv.partial, pv.phase2], [4, 2, 1, 1, 1],
		"2202 is TDMA: counted, not imported");
	const m = empty();
	const r = importRrSystem(m, sp, { phase2Rx: false });
	assert.equal(r.counts.channels, 4);
	assert.ok(r.notes.some((n) => n.code === "phase2_skipped" && n.n === 1));
	assert.deepEqual(m.zones.map((z) => [z.name, z.channels.length]), [["Sheriff", 3], ["Fire/EMS", 1]]);
	assert.deepEqual(m.channels.map((c) => c.contact.id), [1100, 1101, 1103, 2201]);
});

test("trunked contacts (w2wfp.md 28): an import ties its talkgroups to the system, apart from a conventional contact of the same ID; key 0x8028 round-trips", async () => {
	const { parseRrSystem, importRrSystem, importRr, parseRr } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode, newContact } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const { KEY_CONTACT_SYS } = await import("../cps/static/js/codeplug/contactmodes.js");
	const m = empty();
	m.contacts.push(newContact({ name: "Conv 1100", id: 1100, type: "group" }));	// a conventional group with a trunked ID
	importRrSystem(m, parseRrSystem(RR_BARE), { skipEncrypted: true });
	const sys = m.w2systems[0].trunk;
	const tg = m.contacts.filter((c) => c.trunk === sys);
	assert.deepEqual(tg.map((c) => c.id).sort(), [1100, 1101, 1103, 2201, 2202]);	// 2202 TDMA: in, with Phase 2 receive
	assert.equal(m.contacts.find((c) => c.name === "Conv 1100").trunk, undefined, "the conventional one is left alone");
	assert.ok(m.channels.every((c) => c.contact.trunk === sys), "the system's channels use its own contacts");
	// saved and read: the systems kept, by number
	const img = encode(m);
	const v = getValue(decodeArea(img.bytes).entries, KEY_CONTACT_SYS);
	assert.ok(v && v[0] === 0 && v.some((x) => x === sys.number));
	const d = decode(img);
	const dsys = d.w2systems[0].trunk;
	assert.deepEqual(d.contacts.filter((c) => c.trunk === dsys).map((c) => c.id).sort(), [1100, 1101, 1103, 2201, 2202]);	// 2202 TDMA: in, with Phase 2 receive
	assert.equal(d.contacts.find((c) => c.name === "Conv 1100").trunk, undefined);
	// contacts only for a system: a table pasted, no channels made
	const n = d.channels.length;
	const table = ["Extra Copy ", ["3001", "bb9", "D", "Extra TG", "Extra", "Interop"].join("\t")].join("\n");
	const r = importRr(d, parseRr(table), { trunk: 0, tgChannels: false, skipEncrypted: true });
	assert.equal(d.channels.length, n);
	assert.equal(r.counts.contacts, 1);
	assert.equal(d.contacts.find((c) => c.id === 3001).trunk, dsys);
	// none tied: the key goes
	for (const c of d.contacts) delete c.trunk;
	assert.equal(getValue(decodeArea(encode(d).bytes).entries, KEY_CONTACT_SYS), null);
});

test("a talkgroup table's dialog picks its trunked system by itself (pickTrunk)", async () => {
	const { pickTrunk } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const m = empty();
	assert.equal(pickTrunk(m, "Erie County"), -1, "no trunked system yet");
	const a = { number: 1, type: 3, name: "Erie County", tx: false, entries: [] };
	m.systems.push(a);
	m.w2systems.push({ name: "Erie County", proto: "p25t", squelch: null, tot: null, trunk: a });
	assert.equal(pickTrunk(m, "Whatever"), 0, "the codeplug's only trunked system");
	const b = { number: 2, type: 3, name: "Niagara", tx: false, entries: [] };
	m.systems.push(b);
	m.w2systems.push({ name: "Niagara", proto: "p25t", squelch: null, tot: null, trunk: b });
	assert.equal(pickTrunk(m, "niagara"), 1, "the one named like the zone or file");
	assert.equal(pickTrunk(m, "Buffalo"), -1, "neither: the user picks");
	// a system without its trunked record is no place for talkgroups
	m.w2systems.push({ name: "Draft", proto: "p25t", squelch: null, tot: null, trunk: null });
	assert.equal(pickTrunk(m, "Draft"), -1);
});

test("display styles (update 21): keys 0x8029-0x802C round-trip; absent reads null; the UTC offset is signed", async () => {
	const { decode, encode, empty } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	for (const k of ["displayStyle", "displayMode", "utcOffset", "styleExtras"]) assert.equal(m.general[k], null, k);
	m.general = { ...m.general, displayStyle: 2, displayMode: 0, utcOffset: -5, styleExtras: 3 };
	const img = encode(m);
	const e = decodeArea(img.bytes).entries;
	assert.deepEqual([...getValue(e, 0x8029)], [2]);
	assert.deepEqual([...getValue(e, 0x802A)], [0]);
	assert.deepEqual([...getValue(e, 0x802B)], [0xFB]);
	assert.deepEqual([...getValue(e, 0x802C)], [3]);
	const d = decode(img);
	assert.equal(d.general.displayStyle, 2);
	assert.equal(d.general.displayMode, 0);
	assert.equal(d.general.utcOffset, -5);
	assert.equal(d.general.styleExtras, 3);
	assert.deepEqual(KEYS.filter((k) => k.key >= 0x8029 && k.key <= 0x802C).map((k) => k.name),
		["displayStyle", "displayMode", "utcOffset", "styleExtras"]);
});

test("audio (w2wfp.md 36): keys 0x802D-0x8031 round-trip; absent reads null; out of range is dropped", async () => {
	const { decode, encode, empty, validate } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const names = ["micSens", "micGain", "rxSens", "eqRx", "eqTx"];
	assert.deepEqual(KEYS.filter((k) => k.key >= 0x802D && k.key <= 0x8031).map((k) => k.name), names);
	const m = empty();
	for (const k of names) assert.equal(m.general[k], null, k);
	m.general = { ...m.general, micSens: 2, micGain: 7, rxSens: 3, eqRx: 1, eqTx: 5 };
	assert.deepEqual(validate(m).filter((p) => names.includes(p.field)), []);
	const img = encode(m);
	const e = decodeArea(img.bytes).entries;
	assert.deepEqual([0x802D, 0x802E, 0x802F, 0x8030, 0x8031].map((k) => getValue(e, k)[0]), [2, 7, 3, 1, 5]);
	const d = decode(img);
	assert.deepEqual(names.map((k) => d.general[k]), [2, 7, 3, 1, 5]);
	// Not set: no key, and the radio keeps its own
	d.general = { ...d.general, eqRx: null };
	assert.equal(getValue(decodeArea(encode(d).bytes).entries, 0x8030), null);
});

test("display styles: Bright / Dark mode is keyfn_t 22, after Night mode and Scan mode", () => {
	assert.equal(KEY_FNS.indexOf("brightDark"), 22);
	assert.ok(KEY_FNS.indexOf("brightDark") > KEY_FNS.indexOf("nightMode"));
});

test("talkgroup and contact folders (w2wfp.md 37): keys 0x8034-0x8037 round-trip; the contact records are left as they were", async () => {
	const { empty, decode, encode, newContact, newChannel, remove } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const { KEY_FOLDERS, KEY_CFOLDER, KEY_CZONE, KEY_CH_CLIST, newFolder, removeFolder, isTalkgroup } =
		await import("../cps/static/js/codeplug/contactfolders.js");
	const m = empty();
	const mhb = newFolder({ name: "MHB", kind: "tg", mode: "dmr" });
	const fire = newFolder({ name: "Fire units", kind: "unit", mode: "nxdn" });
	m.folders = [mhb, fire];
	for (let n = 1; n <= 6; n++) m.contacts.push(newContact({ name: `MHB ${n}`, id: n, type: "group", timeslot: 2, mode: "dmr", folder: mhb }));
	m.contacts.push(newContact({ name: "Statewide", id: 3136, type: "group", mode: "dmr" }));
	const z = { name: "Fire", channels: [] };
	m.zones.push(z);
	m.contacts.push(newContact({ name: "Engine 1", id: 1101, type: "private", mode: "nxdn", folder: fire, zones: [z] }));
	m.contacts.push(newContact({ name: "Will", id: 3105678, type: "private", mode: "dmr" }));
	const ch = newChannel({ name: "Fire Ground", rxHz: 460575000, txHz: 460575000 });
	ch.clist = fire;
	ch.privCalls = true;
	m.channels.push(ch);
	z.channels.push(ch);
	const plain = encode(empty());
	const img = encode(m);
	const e = decodeArea(img.bytes).entries;
	assert.equal(getValue(e, KEY_FOLDERS)[0], 2);
	assert.deepEqual([...getValue(e, KEY_CFOLDER)], [1, 1, 1, 1, 1, 1, 0, 2]);
	assert.deepEqual([...getValue(e, KEY_CZONE)], [0, 0, 0, 0, 0, 0, 0, 1]);
	assert.deepEqual([...getValue(e, KEY_CH_CLIST)], [0x82]);
	const d = decode(img);
	assert.deepEqual(d.folders.map((f) => [f.name, f.kind, f.mode]), [["MHB", "tg", "dmr"], ["Fire units", "unit", "nxdn"]]);
	// A talkgroup has no timeslot of its own (the channel's decides): an override is dropped and written as none
	assert.ok(d.contacts.filter(isTalkgroup).every((c) => c.timeslot === 0));
	const { CONTACTS } = await import("../cps/static/js/codeplug/records.js");	// the open-firmware contact table
	assert.equal(img.bytes[CONTACTS + 0x17], 0x01);
	assert.deepEqual(d.contacts.filter((c) => c.folder === d.folders[0]).map((c) => c.id), [1, 2, 3, 4, 5, 6]);
	assert.equal(d.contacts.find((c) => c.id === 1101).folder, d.folders[1]);
	assert.deepEqual(d.contacts.find((c) => c.id === 1101).zones, [d.zones[0]]);
	assert.equal(d.contacts.find((c) => c.id === 3136).folder, undefined, "a single stays single");
	assert.equal(d.channels[0].clist, d.folders[1]);
	assert.equal(d.channels[0].privCalls, true);
	assert.deepEqual(d.contacts.filter(isTalkgroup).length, 7);
	// The contact records themselves are what they would be without folders: the radio reads them as before
	const n = new Map(d.contacts.map((c) => [c.number, c]));
	for (const c of d.contacts) {
		assert.ok(n.get(c.number) === c);
		assert.equal(typeof c.id, "number");
	}
	const bare = empty();
	bare.contacts = m.contacts.map((c) => newContact({ name: c.name, id: c.id, type: c.type, timeslot: c.timeslot, mode: c.mode }));
	bare.zones.push({ name: "Fire", channels: [] });
	const bareImg = encode(bare);
	assert.deepEqual(img.bytes.slice(CONTACTS, CONTACTS + 24 * 9), bareImg.bytes.slice(CONTACTS, CONTACTS + 24 * 9));
	assert.ok(plain);
	// A group deleted takes its members and leaves no channel naming it; nothing left, the keys go
	removeFolder(d, d.folders[1], (cs) => remove(d, "contacts", cs));
	assert.equal(d.channels[0].clist, null);
	assert.equal(d.contacts.some((c) => c.id === 1101), false);
	removeFolder(d, d.folders[0], (cs) => remove(d, "contacts", cs));
	d.channels[0].privCalls = false;
	const e2 = decodeArea(encode(d).bytes).entries;
	for (const k of [KEY_FOLDERS, KEY_CFOLDER, KEY_CZONE, KEY_CH_CLIST]) assert.equal(getValue(e2, k), null, k.toString(16));
});

test("Auto timeslot (w2wfp.md 39): key 0x8039 round-trips, shows what the radio learned, and exports to CSV", async () => {
	const { empty, decode, encode, newChannel } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue, setValue, dedupe, putArea } = await import("../cps/static/js/codeplug/kv.js");
	const { exportTable, importTable } = await import("../cps/static/js/codeplug/csv.js");
	const { columns } = await import("../cps/static/js/editor/views.js");
	const m = empty();
	for (let n = 1; n <= 6; n++) m.channels.push(newChannel({ name: `CH ${n}`, mode: "dmr", rxHz: 463462500, txHz: 468462500 }));
	m.channels[4].mode = "fm";
	m.channels[1].tsAuto = 1;
	m.channels[4].tsAuto = 1;	// an FM channel has no timeslot: not written
	const img = encode(m);
	assert.deepEqual([...getValue(decodeArea(img.bytes).entries, 0x8039)], [0x04]);	// channel 2 at bits 2-3
	// The radio learned TS2 on channel 2 (state 3) and writes the key: reading it back shows it
	const area = decodeArea(img.bytes);
	putArea(img.bytes, setValue(dedupe(area.entries), 0x8039, new Uint8Array([0x0C])));
	const d = decode(img);
	assert.deepEqual(d.channels.map((c) => c.tsAuto), [0, 3, 0, 0, 0, 0]);
	// The grid's timeslot: Auto with the slot learned; a fixed slot ends Auto, and the key goes with the last one
	const t = (k, p) => (k === "editor.ts.auto_on" ? `Auto (TS${p.ts})` : k === "editor.ts.auto" ? "Auto" : k);
	const ts = columns("channels", d, t).find((c) => c.key === "timeslot");
	assert.equal(ts.get(d.channels[1]), "auto");
	assert.equal(ts.format(ts.get(d.channels[1]), d.channels[1]), "Auto (TS2)");
	assert.equal(ts.format(ts.get(d.channels[0]), d.channels[0]), "1");
	const csv = exportTable(d, "channels");
	assert.match(csv, /Timeslot Auto/);
	assert.match(csv, /Auto TS2/);
	ts.set(d.channels[1], 2);
	assert.equal(d.channels[1].tsAuto, 0);
	assert.equal(d.channels[1].timeslot, 2);
	assert.equal(getValue(decodeArea(encode(d).bytes).entries, 0x8039), null);
	ts.set(d.channels[0], "auto");
	assert.equal(d.channels[0].tsAuto, 1);
	// CSV in: the column sets it
	const back = empty();
	importTable(back, csv, "channels");
	assert.deepEqual(back.channels.map((c) => c.tsAuto), [0, 3, 0, 0, 0, 0]);
});

test("talkgroup groups serve systems; radios in several zones (w2wfp.md 37.4, 37.5); a channel's TX Contact list", async () => {
	const { empty, decode, encode, newContact, newChannel } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const { KEY_FSYS, KEY_CZONES, KEY_CZONE, newFolder } = await import("../cps/static/js/codeplug/contactfolders.js");
	const { contactOptions, SHOW_ALL } = await import("../cps/static/js/editor/views.js");
	const m = empty();
	m.w2systems = [{ name: "Catholic Health", proto: "dmr" }, { name: "CH Mixed", proto: "mixed" }];
	const ch = newFolder({ name: "CH TGs", kind: "tg", mode: "dmr", systems: [m.w2systems[0], m.w2systems[1]] });
	const nx = newFolder({ name: "CH NXDN", kind: "tg", mode: "nxdn", systems: [m.w2systems[1]] });
	const other = newFolder({ name: "NC LE", kind: "tg", mode: "p25" });
	const units = newFolder({ name: "Security", kind: "unit", mode: "dmr" });
	m.folders = [ch, nx, other, units];
	m.contacts.push(newContact({ name: "SIS SECURITY", id: 13000, type: "group", mode: "dmr", folder: ch }));
	m.contacts.push(newContact({ name: "KMH NX", id: 20, type: "group", mode: "nxdn", folder: nx }));
	m.contacts.push(newContact({ name: "NC LE 1", id: 101, type: "group", mode: "p25", folder: other }));
	m.contacts.push(newContact({ name: "Local 9", id: 9, type: "group" }));
	const z1 = { name: "SIS", channels: [] }, z2 = { name: "SJH", channels: [] };
	m.zones.push(z1, z2);
	m.contacts.push(newContact({ name: "Unit 1101", id: 1101, type: "private", mode: "dmr", folder: units, zones: [z1, z2] }));
	const img = encode(m);
	const e = decodeArea(img.bytes).entries;
	assert.deepEqual([...getValue(e, KEY_FSYS)], [2, 1, 2, 1, 2, 0, 0]);
	assert.deepEqual([...getValue(e, KEY_CZONES)], [5, 0, 2, 1, 2]);
	assert.deepEqual([...getValue(e, KEY_CZONE)], [0, 0, 0, 0, 1]);	// the first zone, as before
	const d = decode(img);
	assert.deepEqual(d.contacts.find((c) => c.id === 1101).zones.map((z) => z.name), ["SIS", "SJH"]);
	// The TX Contact list: a DMR channel of Catholic Health sees its DMR group only; of CH Mixed, the DMR one too (its
	// NXDN group is another mode); a channel of no system, every DMR and any-mode talkgroup; Show all, everything
	const t = (k, p) => (k === "editor.contact.show_all" ? `all ${p.n}` : k === "editor.none" ? "None" : k);
	const names = (opts) => opts.map(([v, l]) => (v === SHOW_ALL ? "*" : l));
	const dmrCh = newChannel({ name: "SIS", mode: "dmr" });
	dmrCh.w2sys = 0;
	assert.deepEqual(names(contactOptions(m, dmrCh, t)), ["None", "SIS SECURITY", "*"]);
	dmrCh.w2sys = 1;
	assert.deepEqual(names(contactOptions(m, dmrCh, t)), ["None", "SIS SECURITY", "*"]);
	const nxCh = newChannel({ name: "KMH", mode: "dmr", kind: 4 });
	nxCh.w2sys = 1;
	assert.deepEqual(names(contactOptions(m, nxCh, t)), ["None", "KMH NX", "*"]);
	dmrCh.w2sys = -1;
	assert.deepEqual(names(contactOptions(m, dmrCh, t)), ["None", "SIS SECURITY", "Local 9", "Unit 1101", "*"]);
	dmrCh.contact = m.contacts[2];	// a contact outside the list stays offered
	assert.ok(names(contactOptions(m, dmrCh, t)).includes("NC LE 1"));
	assert.equal(contactOptions(m, dmrCh, t, true).length, m.contacts.length + 1);
});

test("an NXDN conventional system sits under Conventional in the Talkgroups and Contacts trees, trunked ones under Trunked", async () => {
	const { treeSystems } = await import("../cps/static/js/editor/talkgroups.js");
	const { contactOptions } = await import("../cps/static/js/editor/views.js");
	const { empty, newContact, newChannel } = await import("../cps/static/js/codeplug/model.js");
	const m = empty();
	const kal = { number: 1, type: 4, name: "Kaleida" }, nc = { number: 2, type: 3, name: "Niagara County" };
	m.systems = [kal, nc];
	m.w2systems = [{ name: "Kaleida Health", proto: "nxdn", trunk: kal }, { name: "Niagara County", proto: "p25t", trunk: nc }];
	m.contacts.push(newContact({ name: "KH Security", id: 20, type: "group", mode: "nxdn", trunk: kal }));
	m.contacts.push(newContact({ name: "NC LE 1", id: 101, type: "group", mode: "p25", trunk: nc }));
	assert.deepEqual(treeSystems(m).map((s) => [s.name, s.mode, s.conv]), [["Kaleida Health", "nxdn", true], ["Niagara County", "p25", false]]);
	// An NXDN channel of Kaleida's system offers its group; a DMR channel neither
	const t = (k) => (k === "editor.none" ? "None" : k);
	const nx = newChannel({ name: "KH", mode: "dmr", kind: 4 });
	nx.system = kal;
	assert.ok(contactOptions(m, nx, t).some(([, l]) => l === "KH Security"));
	assert.ok(!contactOptions(m, newChannel({ name: "D", mode: "dmr" }), t).some(([, l]) => l === "KH Security" || l === "NC LE 1"));
});

test("Group ID scan (w2wfp.md 9): the channel's own flag locks its RX Group List and is stored in the record", async () => {
	const { channelForm, columns } = await import("../cps/static/js/editor/views.js");
	const { empty, newChannel } = await import("../cps/static/js/codeplug/model.js");
	const { blankChannel, encodeChannel, decodeChannel } = await import("../cps/static/js/codeplug/records.js");
	const m = empty();
	const own = { name: "Own", contacts: [] };
	m.rxLists.push(own);
	m.w2systems = [{ name: "Catholic Health", proto: "dmr", rxList: null }];
	const a = newChannel({ name: "SIS", mode: "dmr", w2sys: 0, rxList: own });
	const b = newChannel({ name: "ALL", mode: "dmr", w2sys: 0, rxList: own, groupScan: true });
	// the system no longer sets it: a channel's own list is its own
	const col = columns("channels", m, (k) => k).find((c) => c.key === "rxList");
	assert.equal(col.readOnly(a), false);
	assert.equal(col.readOnly(b), true, "hearing every group leaves no list to choose");
	assert.equal(col.get(a), own, "the grid shows the channel's own list");
	// the dialog: the same lock, and the box that makes it
	const fields = channelForm(m, (k) => k);
	const rx = fields.find((f) => f.key === "rxList"), gs = fields.find((f) => f.key === "groupScan");
	assert.equal(rx.disabled(a), false);
	assert.equal(rx.disabled(b), true);
	assert.equal(gs.type, "bool");
	assert.ok(gs.show(a) && gs.show(b), "a DMR channel offers it");
	assert.ok(!gs.show(newChannel({ name: "FM" })), "an analog channel does not");
	// record byte 0x31 (open-firmware-cps.md 7.3.3): bit 6 the timeslot, bit 0 Group ID scan
	const rec = blankChannel();
	encodeChannel(b, rec);
	assert.equal(rec[0x31], 0x01, "TS1 and Group ID scan");
	assert.equal(decodeChannel(rec).groupScan, true);
	encodeChannel({ ...b, timeslot: 2 }, rec);
	assert.equal(rec[0x31], 0x41, "TS2 on top of it");
	encodeChannel(a, rec);
	assert.equal(rec[0x31], 0x00, "the box off clears it, TS1 and no scan");
	assert.equal(decodeChannel(rec).groupScan, false);
});

test("channels: truly duplicate channels are found; the same frequency with any difference is not a duplicate", () => {
	// W2WFP (w2wfp.md 45): the Problems tab's tool removes these. Two channels on one frequency that differ in anything
	// (a name, a tone, a mode) are two channels and both stay
	const m = empty();
	const a = newChannel({ name: "MHB" });
	const b = newChannel({ name: "MHB" });			// byte for byte the same as a
	const c = newChannel({ name: "MHB two" });		// same frequency, another name
	const d = newChannel({ name: "MHB", rxTone: "67.0" });	// same name and frequency, a tone
	const e = newChannel({ name: "MHB", mode: "dmr", colorCode: 1 });	// same name and frequency, another mode
	m.channels = [a, b, c, d, e];
	assert.deepEqual(duplicateChannels(m), [b]);
	remove(m, "channels", duplicateChannels(m));
	assert.deepEqual(m.channels, [a, c, d, e]);
	assert.equal(duplicateChannels(m).length, 0);
});

test("channels: a zone and a scan list that held both keep the copy that stays", () => {
	const m = empty();
	const a = newChannel({ name: "MHB" });
	const b = newChannel({ name: "MHB" });
	const other = newChannel({ name: "Other", rxHz: 145500000, txHz: 145500000 });
	m.channels = [a, b, other];
	m.zones = [{ name: "Zone 1", channels: [a, b, other] }];
	m.scanLists = [{ name: "Scan", channels: [a, b], p1: { kind: "channel", ch: b }, p2: { kind: "none" } }];
	remove(m, "channels", duplicateChannels(m));
	assert.deepEqual(m.zones[0].channels, [a, other]);
	assert.deepEqual(m.scanLists[0].channels, [a]);
	assert.equal(m.scanLists[0].p1.ch, null, "a priority channel that was the duplicate is cleared");
});

test("channels: three copies of one channel leave the first, and only the first", () => {
	const m = empty();
	const a = newChannel({ name: "Copy", rxHz: 446006250 }), b = newChannel({ name: "Copy", rxHz: 446006250 }),
		c = newChannel({ name: "Copy", rxHz: 446006250 });
	m.channels = [a, b, c];
	assert.deepEqual(duplicateChannels(m), [b, c]);
	remove(m, "channels", duplicateChannels(m));
	assert.deepEqual(m.channels, [a]);
});

test("mic gain a mode (w2wfp.md 36.4): keys 0x803F-0x8042 round-trip, absent reads null, out of range is refused", () => {
	// The P25 report: one gain a mode, so P25 goes up without FM, DMR or NXDN moving
	const m = empty();
	assert.equal(m.general.micGainFm ?? null, null);
	m.general = { ...m.general, micGainFm: 8, micGainDmr: 4, micGainNxdn: 6, micGainP25: 10 };
	const back = decode(encode(m));
	assert.equal(back.general.micGainFm, 8);
	assert.equal(back.general.micGainDmr, 4);
	assert.equal(back.general.micGainNxdn, 6);
	assert.equal(back.general.micGainP25, 10);
	// absent: no key, and the mode sends the radio's Mic gain
	assert.equal(decode(encode(empty())).general.micGainP25 ?? null, null);
	// a step past 10 is a Problem, as the radio's own Mic gain is
	const bad = empty();
	bad.general = { ...bad.general, micGainP25: 11 };
	assert.ok(validate(bad).some((x) => x.code === "range" && x.field === "micGainP25"));
	// and the four are independent of the radio's own Mic gain
	const both = empty();
	both.general = { ...both.general, micGain: 5, micGainP25: 9 };
	const b2 = decode(encode(both));
	assert.equal(b2.general.micGain, 5);
	assert.equal(b2.general.micGainP25, 9);
});

test("contacts deleted in bulk: every channel and RX list that named one stops naming it (the tree's Delete selected)", async () => {
	const { empty, newContact, newChannel, remove } = await import("../cps/static/js/codeplug/model.js");
	const m = empty();
	const a = newContact({ name: "A", id: 101, type: "group" });
	const b = newContact({ name: "B", id: 102, type: "group" });
	const c = newContact({ name: "C", id: 103, type: "private" });
	const keep = newContact({ name: "Keep", id: 104, type: "group" });
	m.contacts.push(a, b, c, keep);
	const one = newChannel({ name: "One", contact: a });
	const two = newChannel({ name: "Two", contact: keep });
	m.channels.push(one, two);
	m.rxLists.push({ number: null, name: "L", contacts: [a, b, keep] });
	remove(m, "contacts", [a, b, c]);
	assert.deepEqual(m.contacts, [keep]);
	assert.equal(one.contact, null);
	assert.equal(two.contact, keep);
	assert.deepEqual(m.rxLists[0].contacts, [keep]);
});

test("pagers (paging.md 3): a two-tone page carries no cap code, and a pager no channel answers is a problem", async () => {
	const { decode, encode, empty, newChannel, numberAll, validate } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const m = empty();
	// a page made in the editor and then switched to two-tone keeps the QCII default in its cap field
	m.pagers.push({ name: "FD", kind: 1, cap: 123, aHz10: 4732, bHz10: 7943, aLen: 100, bLen: 200 });
	m.channels.push(newChannel({ name: "Fire" }), newChannel({ name: "Plain" }));
	numberAll(m);
	const rec = [...getValue(decodeArea(encode(m).bytes).entries, 0x0B00)];
	assert.deepEqual([rec[0], rec[2], rec[3]], [3, 0, 0], "a two-tone record writes no cap code");
	const d = decode(encode(m));
	assert.equal(d.pagers[0].cap, 0, "a two-tone page reads back without a cap code");
	assert.deepEqual([d.pagers[0].aHz10, d.pagers[0].bHz10, d.pagers[0].aLen, d.pagers[0].bLen], [4732, 7943, 100, 200]);
	// the radio arms a channel's tone decoder only for the pager that channel is given
	const unused = validate(m).filter((x) => x.code === "pager_unused");
	assert.deepEqual(unused.map((x) => [x.level, x.table, x.params.n]), [["warning", "w2pager", 1]]);
	m.channels[0].pager = 0;
	assert.ok(!validate(m).some((x) => x.code === "pager_unused"), "an answered pager is no problem");
});

test("a trunked talkgroup list with no system yet keeps its place in the Trunked section (w2wfp.md 37)", async () => {
	const { empty, encode, decode } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const { KEY_FOLDERS, newFolder } = await import("../cps/static/js/codeplug/contactfolders.js");
	const m = empty();
	m.folders = [newFolder({ name: "County TGs", trunked: true }), newFolder({ name: "Plain", kind: "tg" })];
	const fv = getValue(decodeArea(encode(m).bytes).entries, KEY_FOLDERS);
	assert.equal(fv[0], 2);
	assert.equal(fv[1] & 8, 8);		// the flag: the Trunked section's own list, not Conventional's
	assert.equal(fv[1 + 3 + 10] & 8, 0);	// a plain group is Conventional's
	const d = decode(encode(m));
	assert.deepEqual(d.folders.map((f) => [f.name, !!f.trunked]), [["County TGs", true], ["Plain", false]]);
});

// --- Capacity Plus (mode_cp.js, docs/spec/dmr-capacity-plus.md) ---

// A Capacity Plus page as RadioReference copies it: no control channel, the app's carriers, its talkgroups
const RR_CAP_PLUS = [
	T("System Name:", "Erie County Cap+"), T("System Type:", "DMR Motorola Capacity Plus (TRBO)"), T("System Voice:", "DMR"),
	T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Hamburg", "Erie", ""), "3 FREQS",
	"01", "451.1125", "02", "452.2125", "03", "453.3125",
	"Hamburg talkgroups Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"),
	T("101", "D", "Highway", "Highway Dept", "Public Works"), T("102", "D", "Parks", "Parks", "Public Works"),
].join("\n");

test("RadioReference system page: a Capacity Plus page makes a system the radio follows, with its repeaters and 8-bit groups", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem, cpRepeaters } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const { decodeSystemRecord } = await import("../cps/static/js/codeplug/channelmodes.js");
	const sp = parseRrSystem(RR_CAP_PLUS);
	assert.deepEqual([sp.proto, sp.variant], ["capplus", "capplus"]);
	assert.deepEqual(sp.sites.map((s) => s.freqs.map((f) => f.hz)), [[451112500, 452212500, 453312500]]);
	// one repeater per carrier: RX is the carrier, TX is unknown (0); adjacent carriers are never paired
	assert.deepEqual(cpRepeaters(sp), [
		{ rxHz: 451112500, txHz: 0, cc: null },
		{ rxHz: 452212500, txHz: 0, cc: null },
		{ rxHz: 453312500, txHz: 0, cc: null },
	]);
	const pv = previewRrSystem(sp);
	assert.deepEqual([pv.capplus, pv.repeaters, pv.repsLeft, pv.talkgroups], [true, 3, 0, 2]);

	const m = empty();
	const r = importRrSystem(m, sp);
	assert.equal(m.w2systems.length, 1);
	const s = m.w2systems[0];
	assert.deepEqual([s.name, s.proto], ["Erie County Cap+", "capplus"]);
	const x = s.trunk;
	assert.ok(m.systems.includes(x) && x.type === 5, "system type 5");
	assert.equal(x.tx, false, "a follower never transmits");
	assert.deepEqual(x.fields.repeaters, cpRepeaters(sp));
	assert.deepEqual([x.fields.followAll, x.fields.privateCalls, x.fields.lateEntry], [false, true, true]);
	assert.deepEqual(r.counts, { channels: 2, zones: 1, contacts: 2, sites: 1, controls: 0, repeaters: 3, system: "Erie County Cap+" });
	assert.deepEqual(m.channels.map((c) => [c.kind, c.system === x, c.contact.id, c.tagTx]), [[5, true, 101, false], [5, true, 102, false]]);
	assert.deepEqual(m.channels.map((c) => c.rxHz), [451112500, 451112500], "a talk group takes the pool's first repeater as its record's frequency");

	// the record: the block straight after the generic header, as section 1 of the contract has it
	const v = getValue(decodeArea(encode(m).bytes).entries, 0x0100);
	const h = decodeSystemRecord(v);
	assert.equal(h.type, 5);
	assert.equal(h.block.length, 4 + 9 * 3 + 2 * 2, "exactly the pool it holds");
	const u32 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
	assert.deepEqual([...h.block.subarray(0, 4)], [1, 0x06, 3, 2], "version 1, the options, the two counts");
	assert.deepEqual([u32(h.block, 4), u32(h.block, 8), h.block[12]], [451112500, 0, 0xFF]);
	assert.deepEqual([u32(h.block, 13), u32(h.block, 17), h.block[21]], [452212500, 0, 0xFF]);
	assert.deepEqual([u32(h.block, 22), u32(h.block, 26), h.block[30]], [453312500, 0, 0xFF]);
	assert.deepEqual([...h.block.subarray(31)], [101, 0, 102, 0], "the group addresses, from the system's channels");

	// a save and a read keep it, and the talk groups come back as the system's channels
	const d = decode(encode(m));
	assert.equal(d.w2systems[0].proto, "capplus");
	assert.ok(d.w2systems[0].trunk && d.systems.includes(d.w2systems[0].trunk));
	assert.deepEqual(d.w2systems[0].trunk.fields.repeaters, cpRepeaters(sp));
	assert.deepEqual(d.channels.map((c) => [c.kind, c.contact.id]), [[5, 101], [5, 102]]);

	// the same page again updates the system: no second one, no doubled talkgroups
	const again = importRrSystem(m, sp);
	assert.equal(m.w2systems.length, 1);
	assert.equal(m.channels.length, 2);
	assert.ok(again.notes.some((n) => n.code === "updated"));
});

// Issue #37: a single-site Capacity Plus page lists four repeater frequencies (LCN 01-04), not two RX/TX pairs.
test("Capacity Plus single-site import (issue #37): four LCN carriers become four repeaters and the system validates", async () => {
	const { parseRrSystem, importRrSystem, cpRepeaters, cpSitePlan } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode, validate } = await import("../cps/static/js/codeplug/model.js");
	const rows = Array.from({ length: 21 }, (_, i) => T(String(10 + i), "D", `TG ${10 + i}`, `Desert Sands ${10 + i}`, "Schools"));
	const page = parseRrSystem([T("System Name:", "Desert Sands Unified School District"),
		T("System Type:", "DMR Motorola Capacity Plus Single Site (TRBO)"), T("System Voice:", "DMR"),
		T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Site 1", "Riverside", ""), "4 FREQS",
		"01", "451.100", "02", "451.850", "03", "451.950", "04", "452.125",
		"Desert Sands talkgroups Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"), ...rows].join("\n"));
	const hz = [451100000, 451850000, 451950000, 452125000];
	assert.equal(page.proto, "capplus");
	assert.deepEqual(cpRepeaters(page), hz.map((rxHz) => ({ rxHz, txHz: 0, cc: null })), "one repeater per LCN carrier, never paired");
	const plan = cpSitePlan(page);
	assert.deepEqual([plan.reps.length, plan.sites.length, plan.dropped], [4, 1, 0], "one site, four repeaters, no site list needed");
	const m = empty();
	const r = importRrSystem(m, page);
	const x = m.w2systems[0].trunk;
	assert.deepEqual(r.counts, { channels: 21, zones: 1, contacts: 21, sites: 1, controls: 0, repeaters: 4, system: "Desert Sands" });
	assert.deepEqual(x.fields.repeaters, hz.map((rxHz) => ({ rxHz, txHz: 0, cc: null })));
	assert.deepEqual(x.fields.sites, [], "one site writes no explicit site list");
	assert.deepEqual(m.channels.map((c) => c.contact.id), rows.map((_, i) => 10 + i));
	assert.equal(m.channels[0].rxHz, 451100000, "a talkgroup's stand-in frequency is the pool's first repeater");
	assert.deepEqual(validate(m).filter((p) => p.level === "error"), [], "no validation error blocks Save");
	const back = decode(encode(m));
	assert.deepEqual(back.w2systems[0].trunk.fields.repeaters, x.fields.repeaters, "the four-repeater pool round trips");
});

test("Capacity Plus: an address above 255 can't be followed, and Connect Plus is still a different protocol", async () => {
	const { parseRrSystem, importRrSystem, RrError, previewRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const page = parseRrSystem([T("System Name:", "Wide Cap+"), T("System Type:", "DMR Motorola Capacity Plus (TRBO)"),
		T("System Voice:", "DMR"), T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Hub", "Erie", ""),
		"2 FREQS", "01", "451.1125", "02", "452.2125",
		"Hub talkgroups Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"),
		T("101", "D", "Dock", "Dock", "Business"), T("4096", "D", "Wide", "Wide", "Business")].join("\n"));
	const m = empty();
	const r = importRrSystem(m, page);
	assert.deepEqual(m.channels.map((c) => c.contact.id), [101], "only the 8-bit address is followed");
	assert.ok(r.notes.some((n) => n.code === "addr_range" && n.n === 1));

	// a linked page's repeaters beyond the pool are left out, and counted
	const many = parseRrSystem([T("System Name:", "Big Cap+"), T("System Type:", "DMR Linked Capacity Plus"),
		T("System Voice:", "DMR"), T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Hub", "Erie", ""),
		"20 FREQS", ...Array.from({ length: 20 }, (_, i) => [`${String(i + 1).padStart(2, "0")}`, `${(451 + 0.1 * i).toFixed(4)}`]).flat()].join("\n"));
	assert.equal(many.proto, "capplus", "Linked Capacity Plus is followed too");
	assert.deepEqual([previewRrSystem(many).repeaters, previewRrSystem(many).repsLeft], [8, 12]);
	const m2 = empty();
	const r2 = importRrSystem(m2, many);
	assert.equal(m2.w2systems[0].trunk.fields.repeaters.length, 8);
	assert.ok(r2.notes.some((n) => n.code === "cp_reps_left" && n.n === 12));

	// Connect Plus is its own protocol (FID 0x06), not Capacity Plus or Tier III
	const conplus = parseRrSystem([T("System Name:", "Harbor Con+"), T("System Type:", "DMR Motorola Connect Plus (TRBO)"),
		T("System Voice:", "DMR"), T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Pier", "Harbor", ""),
		"2 FREQS", "01", "451.1125", "02", "452.2125"].join("\n"));
	assert.equal(conplus.proto, "cnplus");
	const mc = empty();
	importRrSystem(mc, conplus);
	assert.equal(mc.w2systems[0].proto, "cnplus");
	assert.equal(mc.w2systems[0].trunk.type, 7);
});

// A RadioReference DMR page in the sid 7720 layout: site rows with the LCN before each frequency and Ctrl after it,
// and a talkgroup table without a HEX column. Talkgroup mode T means TDMA; on DMR it is not P25 Phase II.
const RR_SID7720_STYLE_SITES = [
	T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""),
	T("001 (1)", "Seneca One Tower", "Erie", "4 freqs · 3 control 1023 424.875 Ctrl 1024 424.425 Ctrl 1025 424.625 Ctrl 1026 424.7125"),
	T("002 (2)", "Grand Island", "Erie", "4 freqs · 2 control 1027 463.6875 Ctrl 1028 464.225 Ctrl 1029 464.6125 1030 454.4625"),
];
const RR_SID7720_DMR_TGS = [
	"Erie County Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"),
	T("500109", "T", "Erie County", "Erie County Police Dispatch", "Law Dispatch"),
	T("500110", "T Enc", "Erie County Tac", "Erie County Police Tactical", "Law Tac"),
	T("500111", "T", "Buffalo Fire", "Buffalo Fire Dispatch", "Fire Dispatch"),
];

// What RadioReference sid 7720 (DMR Motorola Connect Plus) looks like: its sites parse with LCNs and control channels,
// its T talkgroups are not Phase II, and its carriers import as plain DMR channels because the radio cannot track Connect
// Plus (it is a different protocol, FID 0x06, not Capacity Plus or Tier III).
test("RadioReference sid 7720 layout: Connect Plus sites and T talkgroups parse; its carriers import as DMR channels", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem, RrError, parseRr } = await import("../cps/static/js/codeplug/rr.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	const sp = parseRrSystem([T("System Name:", "SaiaNet"), T("System Type:", "DMR Motorola Connect Plus (TRBO)"),
		T("System Voice:", "DMR"), T("System ID:", "HEX: ab DEC: 171"), ...RR_SID7720_STYLE_SITES, ...RR_SID7720_DMR_TGS].join("\n"));
	assert.deepEqual([sp.name, sp.proto, sp.variant], ["SaiaNet", "cnplus", "conplus"]);
	assert.deepEqual(sp.sites.map((s) => s.control.length), [3, 2]);
	assert.deepEqual(sp.sites[0].freqs.map((f) => f.lcn), [1023, 1024, 1025, 1026], "LCNs read, including 4-digit ones");
	assert.deepEqual(sp.talkgroups.sections.map((s) => [s.name, s.rows.length]), [["Erie County", 3]]);
	const pv = previewRrSystem(sp, { skipEncrypted: true });
	assert.deepEqual([pv.phase2, pv.talkgroups, pv.encrypted, pv.keptControls], [0, 2, 1, 5], "DMR T is not Phase II");
	const m = empty();
	const r = importRrSystem(m, sp);
	assert.equal(m.w2systems[0].proto, "cnplus");
	assert.equal(m.w2systems[0].trunk.type, 7);
	assert.equal(m.w2systems[0].trunk.tx, false, "Connect Plus is receive only");
	assert.equal(m.w2systems[0].trunk.fields.sites.length, 2, "two programmed sites");
	assert.deepEqual(m.w2systems[0].trunk.fields.sites[0].lcns.map((x) => [x.lcn, x.ctrl, x.hz]),
		[[1, true, 424875000], [2, true, 424425000], [3, true, 424625000], [4, false, 424712500]], "LCN/Ctrl rows mapped to 1..15");
	assert.equal(m.w2systems[0].trunk.fields.sites[0].net, 171, "network ID from the page");
	assert.deepEqual(m.channels.map((c) => [c.kind, c.contact.id, c.tagTx]), [[7, 500109, false], [7, 500111, false]], "T talkgroups; T Enc skipped by default");
	assert.ok(r.notes.some((n) => n.code === "cn_follow"));
	assert.ok(r.notes.some((n) => n.code === "encrypted_skipped" && n.n === 1));
	// 65 talkgroups split at 64 in a zone; the record round trips
	const rows = Array.from({ length: 65 }, (_, i) => T(String(500000 + i), "T", `TG ${i + 1}`, `Talkgroup ${i + 1}`, "Business"));
	const big = parseRrSystem([T("System Name:", "Big Con+"), T("System Type:", "DMR Motorola Connect Plus (TRBO)"),
		...RR_SID7720_STYLE_SITES, "Big Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"), ...rows].join("\n"));
	const mb = empty();
	const rb = importRrSystem(mb, big);
	assert.deepEqual(mb.zones.map((z) => [z.name, z.channels.length]), [["Big", 64], ["Big 2", 1]]);
	assert.ok(rb.notes.some((n) => n.code === "zone_groups_split"));
	const back = decode(encode(m));
	assert.equal(back.w2systems[0].proto, "cnplus");
	assert.equal(back.w2systems[0].trunk.fields.sites.length, 2);
	assert.deepEqual(back.channels.map((c) => [c.kind, c.contact.id]), [[7, 500109], [7, 500111]]);
	// A DMR page's 5-column talkgroup table copies without a header row too
	const bare = parseRr(["Erie County Copy", ...RR_SID7720_DMR_TGS.slice(2)].join("\n"));
	assert.deepEqual(bare.sections[0].rows.map((r) => [r.dec, r.mode, r.alpha]), [["500109", "T", "Erie County"], ["500110", "T Enc", "Erie County Tac"], ["500111", "T", "Buffalo Fire"]]);
});

// A Capacity Plus page in the sid 7720 layout: T talkgroups import, no Phase II count, one repeater per carrier per site,
// and more than 64 talkgroups split at 64 with zone_groups_split.
test("RadioReference sid 7720 layout: Capacity Plus imports T talkgroups, one repeater per carrier per site, and splits at 64", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem, cpRepeaters } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode, zoneTalkGroups } = await import("../cps/static/js/codeplug/model.js");
	const page = (rows) => parseRrSystem([T("System Name:", "Erie County Cap+"),
		T("System Type:", "DMR Motorola Capacity Plus Multi Site (TRBO)"), T("System Voice:", "DMR"), ...RR_SID7720_STYLE_SITES,
		"Erie County Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"), ...rows].join("\n"));
	const sp = page([T("101", "T", "Highway", "Highway Dept", "Public Works"), T("102", "T Enc", "Parks", "Parks", "Public Works")]);
	assert.equal(sp.proto, "capplus");
	// one repeater per carrier: site 1's four carriers, then site 2's four, each with TX unknown (0)
	assert.deepEqual(cpRepeaters(sp).map((r) => [r.rxHz, r.txHz]), [[424875000, 0], [424425000, 0], [424625000, 0], [424712500, 0],
		[463687500, 0], [464225000, 0], [464612500, 0], [454462500, 0]], "pairs stay inside a site");
	const pv = previewRrSystem(sp, { skipEncrypted: true });
	assert.deepEqual([pv.capplus, pv.repeaters, pv.phase2, pv.talkgroups, pv.encrypted], [true, 8, 0, 1, 1]);
	const m = empty();
	const r = importRrSystem(m, sp, { skipEncrypted: false });
	assert.deepEqual(r.counts, { channels: 2, zones: 1, contacts: 2, sites: 2, controls: 0, repeaters: 8, system: "Erie County Cap+" });
	assert.deepEqual(m.channels.map((c) => [c.kind, c.contact.id]), [[5, 101], [5, 102]]);
	assert.ok(!r.notes.some((n) => n.code === "phase2_skipped" || n.code === "phase2_system"));
	assert.deepEqual(decode(encode(m)).channels.map((c) => [c.kind, c.contact.id]), [[5, 101], [5, 102]], "saves and reads back");
	// 65 talkgroups in one category: the zone holds 64, the 65th goes to "Erie County 2", and the split is noted
	const big = page(Array.from({ length: 65 }, (_, i) => T(String(i + 1), "T", `TG ${i + 1}`, `Talkgroup ${i + 1}`, "Business")));
	const mb = empty();
	const rb = importRrSystem(mb, big);
	assert.equal(rb.counts.channels, 65);
	assert.deepEqual(mb.zones.map((z) => [z.name, z.channels.length]), [["Erie County", 64], ["Erie County 2", 1]]);
	assert.equal(mb.zones.reduce((n, z) => n + zoneTalkGroups(z), 0), 65);
	assert.ok(rb.notes.some((n) => n.code === "zone_groups_split" && n.n === 1));
	assert.ok(mb.channels.every((c) => c.kind === 5 && c.contact.id <= 255));
});

// A DMR Tier III page in the sid 7720 layout: 500xxx T talkgroups import as kind 1, Phase II stays zero, and 65 split.
test("RadioReference sid 7720 layout: DMR Tier III imports T talkgroups with LCNs, no Phase II, and splits at 64", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, encode, decode, zoneTalkGroups } = await import("../cps/static/js/codeplug/model.js");
	const sp = parseRrSystem([T("System Name:", "Tier III DMR"), T("System Type:", "DMR Tier 3 Standard"),
		T("System Voice:", "DMR"), T("System ID:", "HEX: 1f DEC: 31"), ...RR_SID7720_STYLE_SITES, ...RR_SID7720_DMR_TGS].join("\n"));
	assert.equal(sp.proto, "dmrt");
	const pv = previewRrSystem(sp, { skipEncrypted: true });
	assert.deepEqual([pv.phase2, pv.talkgroups, pv.encrypted, pv.keptControls], [0, 2, 1, 4], "only 4 control channels are tracked");
	const m = empty();
	const r = importRrSystem(m, sp, { skipEncrypted: false });
	const x = m.w2systems[0].trunk;
	// the first T3_CTRL = 4 control channels in site order: site 1's three, then site 2's first
	assert.deepEqual(x.entries.filter((e) => e.cls === 0 && e.control).map((e) => [e.rxHz, e.chan]),
		[[424875000, 1023], [424425000, 1024], [424625000, 1025], [463687500, 1027]]);
	assert.deepEqual(m.channels.map((c) => [c.kind, c.contact.id]), [[1, 500109], [1, 500110], [1, 500111]]);
	assert.ok(r.notes.some((n) => n.code === "t3_ctrl_left" && n.n === 1));
	assert.ok(!r.notes.some((n) => n.code === "phase2_skipped"));
	assert.equal(decode(encode(m)).channels.filter((c) => c.kind === 1).length, 3);
	// 65 talkgroups in one category split at 64
	const rows = Array.from({ length: 65 }, (_, i) => T(String(500000 + i), "T", `TG ${i + 1}`, `Talkgroup ${i + 1}`, "Business"));
	const big = parseRrSystem([T("System Name:", "Tier III Big"), T("System Type:", "DMR Tier 3 Capacity Max"),
		...RR_SID7720_STYLE_SITES, "Big Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"), ...rows].join("\n"));
	const mb = empty();
	const rb = importRrSystem(mb, big);
	assert.deepEqual(mb.zones.map((z) => [z.name, z.channels.length]), [["Big", 64], ["Big 2", 1]]);
	assert.equal(mb.zones.reduce((n, z) => n + zoneTalkGroups(z), 0), 65);
	assert.ok(rb.notes.some((n) => n.code === "zone_groups_split" && n.n === 1));
});

// The System/Personality tab wires Capacity Plus like the other trunked protocols: its protocol option and help exist,
// a new personality is kind 5 linked to the type 5 system, and the talkgroup ID bound is 255.
test("Capacity Plus in the System/Personality tab: protocol label, repeater count, new talkgroup kind 5, ID max 255", async () => {
	const { personalityTab } = await import("../cps/static/js/editor/kpg.js");
	const { parseRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const en = JSON.parse(readFileSync(new URL("../cps/i18n/en.json", import.meta.url), "utf8"));
	assert.ok(en["editor.w2k.proto_capplus"] && en["editor.w2k.trunk_help_capplus"]);
	const m = empty();
	importRrSystem(m, parseRrSystem(RR_CAP_PLUS));
	let all = [];
	const h = (tag, attrs, ...kids) => {
		const o = { tag, attrs: attrs ?? {}, kids: kids.flat(), style: {}, classList: { add() {}, remove() {}, toggle() {} },
			addEventListener() {}, append() {}, appendChild() {}, setAttribute() {} };
		all.push(o);
		return o;
	};
	const t = (k, p) => {
		let s = en[k] ?? k;
		if (p) for (const [a, b] of Object.entries(p)) s = s.replaceAll(`{${a}}`, String(b));
		return s;
	};
	const ctx = { model: m, t, h, button: (l, f, o) => h("button", { ...(o ?? {}), onclick: f }, l), change(label, fn) { fn(); },
		openChannel() {}, refresh() { all = []; personalityTab(ctx); } };
	personalityTab(ctx);
	const protoSel = all.find((x) => x.tag === "select" && x.kids.some((k) => k.attrs.value === "p25t"));
	assert.ok(protoSel, "the protocol dropdown drew");
	assert.ok(protoSel.kids.some((k) => k.attrs.value === "capplus" && k.kids.includes("Capacity Plus")), "the Capacity Plus option has its label");
	assert.ok(all.some((x) => x.kids.includes(en["editor.w2k.trunk_help_capplus"])), "Capacity Plus help text");
	assert.ok(all.some((x) => x.tag === "input" && x.attrs.value === "3 repeaters"), "the trunking box shows the repeater count");
	assert.ok(!all.some((x) => x.kids.includes(en["editor.w2k.trunk_no_ctl"])), "no control-channel warning for Capacity Plus");
	const adds = all.filter((x) => x.tag === "button" && x.kids.includes(en["editor.w2k.add"]) && x.attrs.onclick);
	assert.equal(adds.length, 2, "system Add and personality Add");
	adds.at(-1).attrs.onclick();
	const c = m.channels.at(-1);
	assert.deepEqual([c.kind, c.mode, c.system === m.w2systems[0].trunk, c.params?.followAll], [5, "dmr", true, true]);
	assert.equal(t("editor.w2k.talkgroup_bad", { max: 255 }), "Talkgroup ID 1 to 255");
	const back = decode(encode(m));
	assert.deepEqual(back.channels.map((x) => [x.kind, x.system === back.systems[0]]).at(-1), [5, true]);
});

// Capacity Max in the System/Personality tab: the beta label, listen-only box checked and locked, and help text
test("Capacity Max in the System/Personality tab: beta label and locked listen-only box", async () => {
	const { personalityTab } = await import("../cps/static/js/editor/kpg.js");
	const { parseRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const en = JSON.parse(readFileSync(new URL("../cps/i18n/en.json", import.meta.url), "utf8"));
	const m = empty();
	importRrSystem(m, parseRrSystem([T("System Name:", "Cap Max Net"), T("System Type:", "DMR Tier 3 Capacity Max"),
		T("System Voice:", "DMR"), T("SITE", "NAME", "COUNTY", "FREQUENCIES", ""), T("001 (1)", "Pier", "Harbor", ""),
		"1 FREQS · 1 CONTROL", "01", "451.1125", "CTRL"].join("\n")));
	let all = [];
	const h = (tag, attrs, ...kids) => {
		const o = { tag, attrs: attrs ?? {}, kids: kids.flat(), style: {}, classList: { add() {}, remove() {}, toggle() {} },
			addEventListener() {}, append() {}, appendChild() {}, setAttribute() {} };
		all.push(o);
		return o;
	};
	const t = (k, p) => {
		let s = en[k] ?? k;
		if (p) for (const [a, b] of Object.entries(p)) s = s.replaceAll(`{${a}}`, String(b));
		return s;
	};
	const ctx = { model: m, t, h, button: (l, f, o) => h("button", { ...(o ?? {}), onclick: f }, l), change(label, fn) { fn(); },
		openChannel() {}, refresh() { all = []; personalityTab(ctx); } };
	personalityTab(ctx);
	assert.ok(all.some((x) => x.tag === "input" && x.attrs.value === "tiny · NET 0 · A · Capacity Max (beta)"),
		"the identity line labels Capacity Max beta");
	const listen = all.find((x) => x.tag === "input" && x.attrs.id === "w2-listen");
	assert.ok(listen && listen.attrs.type === "checkbox" && listen.disabled === true && listen.checked === true, "listen only is locked");
	assert.ok(all.some((x) => x.kids.includes(en["editor.w2k.trunk_help_dmrt"])), "the help text names Capacity Max beta");
	assert.equal(m.w2systems[0].trunk.tx, false, "the imported system stays listen only");
});

test("a region's system page (8 sites, 840 talkgroups, Phase 1 and 2 mixed): whole, or its categories picked", async () => {
	const { parseRrSystem, previewRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, encode, decode } = await import("../cps/static/js/codeplug/model.js");
	const L = ["System Name:\tCentral New York Interoperable Communications Consortium (CNYICC)", "System Type:\tProject 25 Phase II",
		"System Voice:\tAPCO-25 Common Air Interface Exclusive", "System ID:\tSysid: 2AE WACN: BEE00", "", "Sites and Frequencies", "?",
		T("Frequencies", "")];
	["Onondaga", "Madison", "Cayuga", "Oswego", "Oneida", "Jefferson", "Broome East", "Broome West"].forEach((n, i) => {
		L.push(T("1 (1)", `00${i + 1} (1)`, "2A" + i, `${n} Simulcast`, n, ""), "8 freqs · 4 control");
		for (let k = 0; k < 8; k++) {
			L.push((460.0125 + 0.0125 * (i * 8 + k)).toFixed(4));
			if (k < 4) L.push("Ctrl");
		}
	});
	const cats = ["Interop", "Onondaga Law", "Onondaga Fire", "Madison", "Cayuga", "Oswego", "Oneida", "Jefferson", "Broome",
		"NYS", "Hospitals", "Schools"];
	let id = 1000;
	for (const c of cats) {
		L.push(c + " ", "Copy ", T("DEC ", "MODE ", "ALPHA TAG", "DESCRIPTION", "TAG"));
		for (let j = 0; j < 70; j++) L.push(T(String(id++), ["D", "T", "DE", "TE"][(j * 7 + c.length) % 4], `${c.slice(0, 6)} ${j}`, `${c} ${j}`, "Law"));
	}
	const sp = parseRrSystem(L.join("\r\n"));
	assert.equal(sp.sites.length, 8);
	assert.equal(sp.talkgroups.sections.length, 12);
	const all = previewRrSystem(sp, { phase2Rx: false, skipEncrypted: false });
	assert.equal(all.phase2, 420, "TDMA talkgroups: counted, never imported");
	assert.equal(all.talkgroups, 420);
	assert.equal(all.fits, true, "every Phase 1 talkgroup of the region fits the area and its continuation");
	const whole = empty();
	const rw = importRrSystem(whole, sp, { phase2Rx: false, skipEncrypted: false });
	assert.equal(rw.counts.channels, 420, "the whole region");
	assert.ok(!rw.notes.some((n) => n.code === "area_full"));
	const back = decode(encode(whole));
	assert.equal(back.channels.length, 420);
	assert.equal(back.channels.filter((c) => c.kind).length, 420, "every channel's tag read back, the continuation's too");
	// What the dialog's category boxes hand the importer: the page with the sections ticked
	const pick = (names) => ({ ...sp, talkgroups: { ...sp.talkgroups, sections: sp.talkgroups.sections.filter((x) => names.includes(x.name.trim())) } });
	const some = pick(["Interop", "Onondaga Law", "Onondaga Fire", "Madison"]);
	assert.equal(previewRrSystem(some, { phase2Rx: false, skipEncrypted: false }).fits, true);
	const m = empty();
	const r = importRrSystem(m, some, { phase2Rx: false, skipEncrypted: false });
	assert.equal(r.counts.channels, 140, "every Phase 1 talkgroup of the four categories");
	assert.ok(!r.notes.some((n) => n.code === "area_full"));
	assert.equal(decode(encode(m)).channels.length, 140);
});


// W2WFP (w2wfp.md 47): broadcast stations are the radio's FM radio. A codeplug's channels in 65-108 MHz are dropped
// when it is read, so the next write removes them; the importer's bands leave the band out
test("FM broadcast channels are dropped on read and never imported", async () => {
	const { empty, encode, decode, newChannel, numberAll, radioBandOk } = await import("../cps/static/js/codeplug/model.js");
	const m = empty();
	const a = newChannel({ name: "WXYZ", rxHz: 101100000, txHz: 101100000, rxOnly: true });
	const b = newChannel({ name: "2m", rxHz: 146520000, txHz: 146520000 });
	m.channels.push(a, b);
	m.zones.push({ name: "Z", channels: [a, b] });
	numberAll(m);
	const back = decode(encode(m));
	assert.equal(back.bcastRemoved, 1);
	assert.deepEqual(back.channels.map((c) => c.name), ["2m"]);
	assert.deepEqual(back.zones[0].channels.map((c) => c.name), ["2m"]);
	assert.equal(decode(encode(back)).bcastRemoved, undefined);
	assert.equal(radioBandOk(98100000), false);
	assert.equal(radioBandOk(118100000), true);
});

// A trunked system's talkgroup list draws (a codeplug with P25 trunk talkgroups threw "tgOf is not defined" on open)
test("talkgroup personalities draw with their group", async () => {
	const { personalityTab } = await import("../cps/static/js/editor/kpg.js");
	const { empty } = await import("../cps/static/js/codeplug/model.js");
	let all = [];
	const h = (tag, attrs, ...kids) => {
		const o = { tag, attrs, kids: kids.flat(), on: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} },
			addEventListener(k, f) { o.on[k] = f; }, append() {}, appendChild() {}, setAttribute() {} };
		all.push(o);
		return o;
	};
	const m = empty();
	const g = { name: "Fire 1", id: 1, type: "group" };
	m.contacts.push(g);
	m.w2systems = [{ name: "FM", proto: "fm" }, { name: "Trunk", proto: "p25t" }];
	m.channels.push({ name: "TG 1", kind: 3, rxHz: 453150000, txHz: 453150000, w2sys: 1, contact: g });
	const ctx = { model: m, t: (k) => k, h, button: (l, f, o) => h("button", o, l), change() {}, openChannel() {},
		refresh() { all = []; personalityTab(ctx); } };
	personalityTab(ctx);
	all.filter((x) => x.tag === "tr" && x.on.click)[1].on.click();	// pick the trunked system
	assert.ok(all.some((x) => x.tag === "td" && x.kids.includes("1  Fire 1")), "the list shows the talkgroup");
	assert.ok(all.some((x) => x.tag === "input" && x.attrs?.value === 1), "the editor shows its ID");
});

// W2WFP P2.1 (radio-features.md 6.2): a channel in the experimental 700/800 MHz receive range is a warning, never an
// error, and never the plain out-of-band one; the cellular bands stay out of it
test("experimental receive: 700/800 MHz channels warn, the cellular bands don't count", async () => {
	const { empty, newChannel, validate, extRxBand } = await import("../cps/static/js/codeplug/model.js");
	assert.ok(extRxBand(769118750) && extRxBand(851012500) && extRxBand(868987500));
	assert.ok(!extRxBand(824500000) && !extRxBand(869012500) && !extRxBand(440000000));
	const m = empty();
	const c = newChannel({ name: "800 PS", rxHz: 851012500, txHz: 851012500, rxOnly: true });
	m.channels.push(c);
	const p = validate(m, { bands: [[136000000, 174000000], [400000000, 480000000]] });
	const mine = p.filter((x) => x.item === c);
	assert.ok(mine.some((x) => x.code === "ext_rx" && x.level === "warning"));
	assert.ok(!mine.some((x) => x.code === "out_of_band" || x.level === "error"));
});

// W2WFP P2.1: the master channel list's Zones column names every zone a channel is in, and marks one in none
test("All channels: the Zones column, and a channel in no zone marked", async () => {
	const { empty, newChannel } = await import("../cps/static/js/codeplug/model.js");
	const { columns } = await import("../cps/static/js/editor/views.js");
	const m = empty();
	const a = newChannel({ name: "A", rxHz: 446000000, txHz: 446000000 });
	const b = newChannel({ name: "B", rxHz: 446100000, txHz: 446100000 });
	m.channels.push(a, b);
	m.zones.push({ name: "Local", channels: [a] }, { name: "Precincts", channels: [a] });
	const t = (k) => k;
	const col = columns("channels", m, t).find((c) => c.key === "inZones");
	assert.ok(col && col.readOnly);
	assert.equal(col.get(a), "Local, Precincts");
	assert.equal(col.get(b), "editor.allch.no_zone");
});

// W2WFP: the DM-32UV's power is L (1 W), M (2.5 W) and H (5 W). The CPS offers those three; a byte saved under the five
// levels (or by another CPS) stays as it is, named as the level the radio gives it (codeplug.c power_spread)
test("power: L, M and H, and an older byte named as the level it gives", async () => {
	const { powerOptions, powerLevelOf, POWER_LEVEL_BYTES } = await import("../cps/static/js/editor/views.js");
	const t = (k) => ({ "editor.power.default": "Radio Default", "editor.power.lvl0": "L", "editor.power.lvl1": "M", "editor.power.lvl2": "H" })[k] ?? k;
	assert.deepEqual(powerOptions(t), [[0, "Radio Default"], [3, "L"], [6, "M"], [9, "H"]]);
	assert.deepEqual(POWER_LEVEL_BYTES.map(powerLevelOf), [0, 1, 2]);
	// the five levels' bytes before (L-, L, M, M+, H: 1, 3, 5, 7, 10) as the radio reads them now
	assert.deepEqual([1, 3, 5, 7, 10].map(powerLevelOf), [0, 0, 1, 1, 2]);
	assert.deepEqual(powerOptions(t, 7).at(-1), [7, "M"]);
	assert.equal(powerOptions(t, 6).length, 4);
});

test("P line (w2wfp.md 53): FRS/GMRS transmits in FM only; a digital channel there is refused unless RX only", () => {
	assert.deepEqual([462537500, 462550000, 462725000, 462737500, 467537500, 467550000, 467725000, 467737500].map(part95Band),
		[false, true, true, false, false, true, true, false]);
	const m = empty();
	const ch = (name, rxHz, txHz, mode, rxOnly) => newChannel({ name, rxHz, txHz, mode, rxOnly });
	m.channels.push(ch("g1", 462562500, 462562500, "fm", false), ch("g2", 462562500, 462562500, "dmr", false),
		ch("g3", 467600000, 467600000, "nxdn", false), ch("g4", 462562500, 462562500, "dmr", true),
		ch("g5", 462550000, 467550000, "p25", false), ch("u1", 462537500, 462537500, "dmr", false));
	const refused = validate(m).filter((p) => p.code === "part95_fm_only").map((p) => [p.level, p.item.name]);
	assert.deepEqual(refused, [["error", "g2"], ["error", "g3"], ["error", "g5"]]);
});

test("zone talk group limit (w2wfp.md 7): 64 per zone, 100 channels shared, RR split, CSV drop, validation", async () => {
	const { parseRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, newChannel, validate, zoneTalkGroups } = await import("../cps/static/js/codeplug/model.js");
	const { exportTable, importTable } = await import("../cps/static/js/codeplug/csv.js");
	const { LIMITS } = await import("../cps/static/js/codeplug/records.js");
	assert.equal(LIMITS.zoneGroups, 64);
	assert.equal(LIMITS.zoneChannels, 100);
	const page = (n) => {
		const rows = Array.from({ length: n }, (_, i) => T(String(1101 + i), (1101 + i).toString(16), "D", `TG ${i + 1}`, "Desc", "Law Dispatch"));
		return RR_ONE_SITE.replace(/Sheriff [\s\S]*?Rev:/, ["Sheriff ", "Copy ", TG_HEAD, ...rows, "Rev:"].join("\r\n"));
	};
	for (const n of [63, 64, 65]) {
		const m = empty();
		const r = importRrSystem(m, parseRrSystem(page(n)), { skipEncrypted: false });
		assert.equal(r.counts.channels, n);
		if (n <= 64) {
			assert.deepEqual(m.zones.map((z) => [z.name, z.channels.length]), [["Sheriff", n]]);
			assert.ok(!r.notes.some((x) => x.code === "zone_groups_split"));
		} else {
			assert.deepEqual(m.zones.map((z) => [z.name, z.channels.length]), [["Sheriff", 64], ["Sheriff 2", 1]]);
			assert.ok(r.notes.some((x) => x.code === "zone_groups_split" && x.n === 1));
		}
		assert.equal(m.zones.reduce((a, z) => a + zoneTalkGroups(z), 0), n);
	}
	// A mixed zone: 64 talk groups + 36 conventional channels = 100 channels, valid; a 65th talk group is an error
	const m = empty();
	for (let i = 0; i < 64; i++) m.channels.push(newChannel({ name: `TG${i}`, mode: "dmr", kind: 3, rxHz: 453000000 + i * 12500 }));
	for (let i = 0; i < 36; i++) m.channels.push(newChannel({ name: `C${i}`, mode: "fm", rxHz: 146000000 + i * 12500 }));
	m.zones.push({ name: "Mix", channels: [...m.channels], slot: null });
	assert.equal(zoneTalkGroups(m.zones[0]), 64);
	assert.equal(m.zones[0].channels.length, 100);
	assert.ok(!validate(m).some((e) => e.code === "too_many_groups" || e.code === "too_many"));
	m.channels.push(newChannel({ name: "TG64", mode: "dmr", kind: 3, rxHz: 454000000 }));
	m.zones[0].channels.push(m.channels.at(-1));
	assert.ok(validate(m).some((e) => e.table === "zones" && e.code === "too_many_groups" && e.params.max === 64 && e.params.count === 65));
	// CSV zones: the 65th talk group reference is dropped with a problem
	const src = empty();
	for (let i = 0; i < 65; i++) src.channels.push(newChannel({ name: `TG${i}`, mode: "dmr", kind: 3, rxHz: 453000000 + i * 12500 }));
	src.zones.push({ name: "Big", channels: [...src.channels], slot: null });
	const csv = exportTable(src, "zones");
	const res = importTable(src, csv, "zones");
	assert.equal(src.zones[0].channels.length, 64);
	assert.ok(res.problems.some((p) => p.code === "too_many_groups" && p.params.max === 64));
});

// --- Step 3: Linked Capacity Plus explicit site list, roaming record and editor table ---

test("Capacity Plus v2 record: explicit site list round trips, version 1 stays without sites, invalid sites are dropped on encode", async () => {
	const { cpSystem, newCpSystem, CP_SITES } = await import("../cps/static/js/codeplug/mode_cp.js");
	const reps = [1, 2, 3, 4].map((n) => ({ rxHz: 450000000 + 12500 * n, txHz: 455000000 + 12500 * n, cc: null }));
	const sites = [{ site: 1, first: 1, nrep: 2 }, { site: 2, first: 3, nrep: 2 }];
	const sys = { ...newCpSystem(), repeaters: reps, sites };
	const b = cpSystem.encode(sys, null);
	assert.equal(b[0], 2, "a site list writes block version 2");
	assert.equal(b.length, 4 + 9 * 4 + 2 * 0 + 1 + 3 * 2);
	assert.deepEqual([...b.subarray(b.length - 7)], [2, 1, 1, 2, 2, 3, 2], "site count, then number/first/count per site");
	const back = cpSystem.decode(b);
	assert.deepEqual(back.sites, sites, "the apps come back");
	assert.deepEqual(back.repeaters, reps, "the pool comes back");
	assert.equal(CP_SITES, 8, "at most 8 site rows");

	const v1 = cpSystem.encode({ ...sys, sites: [] }, null);
	assert.equal(v1[0], 1, "no site list writes the version 1 block");
	assert.equal(v1.length, 4 + 9 * 4, "exactly the pool");
	assert.deepEqual(cpSystem.decode(v1).sites, [], "version 1 has no sites");

	// encode only writes valid non-overlapping slices; validation reports the rest
	const bad = cpSystem.encode({ ...sys, sites: [{ site: 1, first: 4, nrep: 2 }] }, null);
	assert.equal(bad[0], 1, "a site past the pool is not written");
	const partial = cpSystem.encode({ ...sys, sites: [{ site: 1, first: 1, nrep: 2 }, { site: 2, first: 2, nrep: 2 }] }, null);
	assert.equal(partial[0], 2);
	assert.deepEqual(cpSystem.decode(partial).sites, [{ site: 1, first: 1, nrep: 2 }], "an overlapping site is left out");
	const reps8 = Array.from({ length: 8 }, (_, i) => ({ rxHz: 450000000 + 12500 * (i + 1), txHz: 0, cc: null }));
	const capped = cpSystem.encode({ ...sys, repeaters: reps8, sites: Array.from({ length: 12 }, (_, i) => ({ site: i + 1, first: i % 8 + 1, nrep: 1 })) }, null);
	assert.deepEqual(cpSystem.decode(capped).sites.length, CP_SITES, "only the first 8 rows fit");
});

test("Capacity Plus site validation and editor table: errors for duplicate, pool and overlapping sites; table parses rows", async () => {
	const { cpSystem, cpTables, newCpSystem } = await import("../cps/static/js/codeplug/mode_cp.js");
	const en = JSON.parse(readFileSync(new URL("../cps/i18n/en.json", import.meta.url), "utf8"));
	const t = (k, p) => {
		let s = en[k] ?? k;
		if (p) for (const [a, b] of Object.entries(p)) s = s.replaceAll(`{${a}}`, String(b));
		return s;
	};
	const reps = [{ rxHz: 1 }, { rxHz: 2 }, { rxHz: 3 }, { rxHz: 4 }];
	const check = (sites) => {
		const got = [];
		cpSystem.validate({ tx: false }, { repeaters: reps, sites }, [], { err: (_tbl, code) => got.push(code), warn: () => {} });
		return got;
	};
	assert.ok(check([{ site: 1, first: 1, nrep: 2 }, { site: 1, first: 3, nrep: 2 }]).includes("cp_site_twice"));
	assert.ok(check([{ site: 1, first: 3, nrep: 3 }]).includes("cp_site_pool"));
	assert.ok(check([{ site: 1, first: 1, nrep: 3 }, { site: 2, first: 2, nrep: 2 }]).includes("cp_site_overlap"));
	assert.ok(check([{ site: 1, first: 1, nrep: 2 }, { site: 2, first: 3, nrep: 2 }]).length === 0);

	const all = [];
	const el = (tag, attrs = {}, ...kids) => {
		const o = { tag, attrs: attrs ?? {}, kids: kids.flat(), style: {}, classList: { add() {}, remove() {}, toggle() {} },
			addEventListener(ev, fn) { (o.ev ??= {})[ev] = fn; }, replaceChildren(...x) { o.kids = x; }, appendChild() {}, setAttribute() {} };
		all.push(o);
		return o;
	};
	const api = { model: { channels: [] }, t, h: el, button: (label, fn, opts) => { const b = el("button", { ...(opts ?? {}) }, label); b.onclick = fn; return b; } };
	const system = { fields: { ...newCpSystem(), repeaters: reps, sites: [{ site: 1, first: 1, nrep: 2 }, { site: 2, first: 3, nrep: 2 }] } };
	const tables = cpTables(api, system);
	const custom = tables.before.find((x) => x.key === "sys.cp_sites_table");
	assert.ok(custom, "the system form has the app table");
	custom.render();
	const siteLabels = new Set(["Site number", "First repeater", "Repeaters"]);
	const inputs = all.filter((x) => x.tag === "input" && siteLabels.has(x.attrs["aria-label"]));
	assert.equal(inputs.length, 6, "three columns, two site rows");
	assert.deepEqual(inputs.map((x) => x.attrs.value), ["1", "1", "2", "2", "3", "2"]);
	const form = { fields: { ...system.fields } };
	assert.deepEqual(custom.parse(form), [], "valid rows parse");
	assert.deepEqual(form.fields.sites, [{ site: 1, first: 1, nrep: 2 }, { site: 2, first: 3, nrep: 2 }]);
	inputs[0].value = "16";
	inputs[0].ev.input({ target: { value: "16" } });
	const bad = custom.parse(form);
	assert.ok(bad.some((x) => x.includes("Site number") && x.includes("1 to 15")), "a site number above 15 is rejected in the table");
});

test("RadioReference multi-site Capacity Plus import writes the explicit site list and the v2 record", async () => {
	const { parseRrSystem, importRrSystem, cpSitePlan } = await import("../cps/static/js/codeplug/rr.js");
	const { empty, decode, encode } = await import("../cps/static/js/codeplug/model.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const { decodeSystemRecord } = await import("../cps/static/js/codeplug/channelmodes.js");
	const page = parseRrSystem([T("System Name:", "Erie County Cap+"),
		T("System Type:", "DMR Motorola Capacity Plus Multi Site (TRBO)"), T("System Voice:", "DMR"), ...RR_SID7720_STYLE_SITES,
		"Erie County Copy", T("DEC", "MODE", "ALPHA TAG", "DESCRIPTION", "TAG"),
		T("101", "T", "Highway", "Highway Dept", "Public Works")].join("\n"));
	const plan = cpSitePlan(page);
	assert.equal(plan.reps.length, 8);
	assert.deepEqual(plan.sites, [{ site: 1, first: 1, nrep: 4 }, { site: 2, first: 5, nrep: 4 }], "each RadioReference site is one pool slice");
	assert.equal(plan.dropped, 0);
	const shared = cpSitePlan({ sites: [{ site: 1, freqs: [{ hz: 451000000 }, { hz: 452000000 }] },
		{ site: 2, freqs: [{ hz: 451000000 }, { hz: 452000000 }] }], colorCode: null });
	assert.deepEqual([shared.sites.length, shared.dropped], [1, 1], "a second site sharing a repeater is dropped and counted");
	const m = empty();
	importRrSystem(m, page, { skipEncrypted: false });
	const x = m.w2systems[0].trunk;
	assert.deepEqual(x.fields.sites, plan.sites, "the system fields hold the explicit sites");
	const v = getValue(decodeArea(encode(m).bytes).entries, 0x0100);
	const h = decodeSystemRecord(v);
	assert.equal(h.block[0], 2, "the record is version 2");
	assert.equal(h.block.length, 4 + 9 * 8 + 2 * 1 + 1 + 3 * 2, "pool, talkgroup and site list");
	assert.deepEqual([...h.block.subarray(h.block.length - 7)], [2, 1, 1, 4, 2, 5, 4], "the app list bytes");
	const d = decode(encode(m));
	assert.deepEqual(d.w2systems[0].trunk.fields.sites, plan.sites, "a save and read keep the apps");
});

// Connect Plus in the System/Personality tab and mode module: beta receive-only label, locked listen-only box, noTx,
// site/LCN table parse, and kind 7/type 7 round trip.
test("Connect Plus beta in the editor: label, locked listen-only, site/LCN table and kind 7 round trip", async () => {
	const { personalityTab } = await import("../cps/static/js/editor/kpg.js");
	const { parseRrSystem, importRrSystem } = await import("../cps/static/js/codeplug/rr.js");
	const { cnSystem, cnKind, newCnSystem, CN_LCNS } = await import("../cps/static/js/codeplug/mode_cn.js");
	const { empty, decode, encode, isTalkGroupChannel } = await import("../cps/static/js/codeplug/model.js");
	const en = JSON.parse(readFileSync(new URL("../cps/i18n/en.json", import.meta.url), "utf8"));
	assert.match(en["editor.w2k.proto_cnplus"], /Connect Plus/);
	assert.match(en["editor.w2k.trunk_help_cnplus"], /FID 0x06/);
	assert.equal(cnKind.id, 7);
	assert.equal(cnSystem.id, 7);
	assert.equal(cnSystem.noTx(cnSystem.newFields()), true, "Connect Plus never transmits");
	assert.equal(cnKind.defaultTx, false);
	const sp = parseRrSystem([T("System Name:", "SaiaNet"), T("System Type:", "DMR Motorola Connect Plus (TRBO)"),
		T("System Voice:", "DMR"), T("System ID:", "HEX: ab DEC: 171"), ...RR_SID7720_STYLE_SITES, ...RR_SID7720_DMR_TGS].join("\n"));
	const m = empty();
	importRrSystem(m, sp);
	const tr = m.w2systems[0].trunk;
	const cnTables = cnSystem.tables({ model: m, t: (k) => en[k] ?? k, h: (tag, attrs, ...kids) => ({ tag, attrs: attrs ?? {}, kids: kids.flat(), addEventListener() {}, append() {}, appendChild() {}, replaceChildren() {} }), button: (l) => ({ l }) }, tr);
	const custom = cnTables.before.find((x) => x.parse);
	const form = { fields: { ...tr.fields } };
	assert.deepEqual(custom.parse(form), [], "site/LCN table parses");
	assert.deepEqual(cnTables.after.find((x) => x.key === "sys.cn_tgs_table").parse(form), [], "the read-only talkgroup table parses with no errors");
	assert.equal(form.fields.sites.length, 2);
	assert.equal(form.fields.sites[0].lcns.length, 4);
	assert.ok(form.fields.sites[0].lcns.length <= CN_LCNS);
	const back = decode(encode(m));
	assert.equal(back.w2systems[0].trunk.type, 7);
	assert.equal(back.w2systems[0].trunk.tx, false);
	assert.ok(back.channels.every((c) => c.kind === 7 && isTalkGroupChannel(c) && c.tagTx === false));
	let all = [];
	const h = (tag, attrs, ...kids) => {
		const o = { tag, attrs: attrs ?? {}, kids: kids.flat(), style: {}, classList: { add() {}, remove() {}, toggle() {} },
			addEventListener() {}, append() {}, appendChild() {}, setAttribute() {} };
		all.push(o);
		return o;
	};
	const t = (k, p) => { let s = en[k] ?? k; if (p) for (const [a, b] of Object.entries(p)) s = s.replaceAll(`{${a}}`, String(b)); return s; };
	const ctx = { model: m, t, h, button: (l, f, o) => h("button", { ...(o ?? {}), onclick: f }, l), change(label, fn) { fn(); },
		openChannel() {}, refresh() { all = []; personalityTab(ctx); } };
	personalityTab(ctx);
	assert.ok(all.some((x) => x.kids.includes(en["editor.w2k.trunk_help_cnplus"])), "the help text names Connect Plus beta");
	const listen = all.find((x) => x.tag === "input" && x.attrs.id === "w2-listen");
	assert.ok(listen && listen.disabled === true && listen.checked === true, "listen only is locked for Connect Plus");
});

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 50): the identity per mode, global or per zone
import { test } from "node:test";
import assert from "node:assert/strict";
import { empty, newChannel, decode, encode, validate } from "../cps/static/js/codeplug/model.js";
import { decodeArea, getValue } from "../cps/static/js/codeplug/kv.js";
import { KEY_IDENT_ZONE, KEY_DMR_ALIAS, IDENT_IDS, IDENT_ALIASES, emptyIdent, parseIdentId, showIdentId } from "../cps/static/js/codeplug/ident.js";

const zoned = () => {
	const m = empty();
	const a = newChannel({ number: 1, name: "A", mode: "dmr", rxHz: 446000000, txHz: 446000000 });
	m.channels.push(a);
	m.zones.push({ name: "Z1", channels: [a] }, { name: "Z2", channels: [a] }, { name: "Z3", channels: [a] });
	return m;
};

test("identity: scope, the DMR alias and each zone's values survive a save and a read", () => {
	const m = zoned();
	m.general = { ...m.general, dmrId: 3185370, identZone: { dmrId: true, nxdnId: false, p25Id: true, mdcId: true, dmrAlias: true, nxdnAlias: true },
		dmrAlias: "W2WFP WILL", nxdnAlias: "W2WFP PORT" };
	m.zones[0].ident = { ...emptyIdent(), dmrId: 3185371, p25Id: 0xABCDEF, mdcId: 0x1A2B, dmrAlias: "EOC ONE", nxdnAlias: "EOC NX" };
	m.zones[1].ident = emptyIdent();	// uses the global ones
	m.zones[2].ident = { ...emptyIdent(), nxdnId: 1234 };
	const d = decode(encode(m));
	assert.deepEqual(d.general.identZone, m.general.identZone);
	assert.equal(d.general.dmrAlias, "W2WFP WILL");
	assert.equal(d.general.nxdnAlias, "W2WFP PORT");
	assert.deepEqual(d.zones.map((z) => z.ident), [m.zones[0].ident, emptyIdent(), { ...emptyIdent(), nxdnId: 1234 }]);
	// the arrays are cut after the last zone with a value
	const e = decodeArea(encode(m).bytes).entries;
	assert.equal(getValue(e, KEY_IDENT_ZONE)[0], 0b111101);
	assert.equal(getValue(e, IDENT_IDS[0].key).length, 4, "DMR: zone 1 only");
	assert.equal(getValue(e, IDENT_IDS[1].key).length, 6, "NXDN: zones 1-3");
	assert.equal(getValue(e, IDENT_ALIASES[1].key).length, 14, "NXDN alias: zone 1, padded");
});

test("identity: nothing set writes no keys, and an unedited codeplug keeps its bytes", () => {
	const m = zoned();
	const img = encode(m);
	const e = decodeArea(img.bytes).entries;
	for (const k of [KEY_IDENT_ZONE, KEY_DMR_ALIAS, ...IDENT_IDS.map((d) => d.key), ...IDENT_ALIASES.map((d) => d.key)]) {
		assert.equal(getValue(e, k), null, `key 0x${k.toString(16)}`);
	}
	const again = encode(decode(img));
	assert.deepEqual(again.bytes, img.bytes);
});

test("identity: a zone's values follow it when zones move", () => {
	const m = zoned();
	m.general = { ...m.general, identZone: { ...m.general.identZone, mdcId: true } };
	m.zones[2].ident = { ...emptyIdent(), mdcId: 0x0042 };
	m.zones.unshift(m.zones.pop());
	const d = decode(encode(m));
	assert.deepEqual(d.zones.map((z) => [z.name, z.ident.mdcId]), [["Z3", 0x42], ["Z1", 0], ["Z2", 0]]);
});

test("identity: the Problems tab flags an ID out of range and an alias the radio can't send", () => {
	const m = zoned();
	m.general = { ...m.general, dmrId: 1 };
	m.zones[0].ident = { ...emptyIdent(), nxdnId: 70000, dmrAlias: "café" };
	const codes = validate(m).filter((p) => p.table === "zones").map((p) => `${p.code}:${p.field}`);
	assert.deepEqual(codes.sort(), ["ident_alias:dmrAlias", "ident_range:nxdnId"]);
});

test("identity: IDs typed in decimal or hexadecimal, shown in either", () => {
	assert.deepEqual(parseIdentId("6699", "dec", 1, 0xFFFF), { value: 6699 });
	assert.deepEqual(parseIdentId("1A2B", "hex", 1, 0xFFFF), { value: 0x1A2B });
	assert.deepEqual(parseIdentId("0x1a2b", "dec", 1, 0xFFFF), { value: 0x1A2B }, "0x is hexadecimal either way");
	assert.deepEqual(parseIdentId("1A2Bh", "dec", 1, 0xFFFF), { value: 0x1A2B });
	assert.deepEqual(parseIdentId("", "hex", 1, 0xFFFF), { value: 0 }, "blank: the global one");
	assert.ok(!("value" in parseIdentId("1A2B", "dec", 1, 0xFFFF)), "letters in decimal");
	assert.ok(!("value" in parseIdentId("10000", "hex", 1, 0xFFFF)), "past the range");
	assert.equal(showIdentId(0x42, "hex", 4), "0042");
	assert.equal(showIdentId(0xABCDEF, "hex", 6), "ABCDEF");
	assert.equal(showIdentId(66, "dec", 4), "66");
	assert.equal(showIdentId(0, "hex", 4), "");
});

test("ident: the callsign round trips upper case, and a bad one is not written", async () => {
	const { decodeIdent, encodeIdent, KEY_CALLSIGN, callsignOk } = await import("../cps/static/js/codeplug/ident.js");
	const { decodeArea, getValue } = await import("../cps/static/js/codeplug/kv.js");
	const b = new Uint8Array(0x10000).fill(0xFF);
	const m = { general: { callsign: "w2wfp/r" }, zones: [] };
	encodeIdent(m, b, 0);
	assert.deepEqual(Array.from(getValue(decodeArea(b).entries, KEY_CALLSIGN)), Array.from("W2WFP/R", (c) => c.charCodeAt(0)));
	const back = { general: {}, zones: [] };
	decodeIdent(back, b);
	assert.equal(back.general.callsign, "W2WFP/R");
	assert.ok(!callsignOk("W2 WFP") && !callsignOk("ABCDEFGHIJK") && callsignOk("W2WFP"));
	const m2 = { general: { callsign: "bad call!" }, zones: [] };
	encodeIdent(m2, b, 0);
	assert.equal(getValue(decodeArea(b).entries, KEY_CALLSIGN), null);
});

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Radio-to-radio transfer: fitting a codeplug to target limits and keeping the target radio's own hardware settings.

import { test } from "node:test";
import assert from "node:assert/strict";

import { decode, encode, empty, newChannel, newContact } from "../cps/static/js/codeplug/model.js";
import { LIMITS, QUICK_KEYS } from "../cps/static/js/codeplug/records.js";
import { fitForTarget } from "../cps/static/js/codeplug/transfer.js";
import { keepForTransfer } from "../cps/static/js/codeplug/transport.js";

test("fitForTarget drops records past target limits and clears their references", () => {
	const m = empty();
	const c1 = newContact({ number: 1, name: "C1", id: 11 });
	const c2 = newContact({ number: 2, name: "C2", id: 22 });
	m.contacts = [c1, c2];
	const ch1 = newChannel({ number: 1, name: "ONE", contact: c1 });
	const ch2 = newChannel({ number: 2, name: "TWO", contact: c2 });
	const ch3 = newChannel({ number: 3, name: "THREE" });
	m.channels = [ch1, ch2, ch3];
	m.zones = [{ name: "Z", channels: [ch1, ch2, ch3] }];
	m.rxLists = [
		{ number: 1, name: "L1", contacts: [c1, c2] },
		{ number: 2, name: "L2", contacts: [] },
	];
	m.dtmfContacts = [];
	m.aprs = [];
	m.scanLists = [{ number: 1, name: "S1", channels: [] }, { number: 2, name: "S2", channels: [] }];
	const r = fitForTarget(m, { ...LIMITS, channels: 2, zones: 1, contacts: 1, rxLists: 1, dtmfContacts: 1, aprs: 1,
		zoneChannels: 1, zoneGroups: 1, rxListContacts: 1, scanLists: 1 });
	assert.equal(r.changed, true);
	assert.deepEqual(r.dropped, {
		channels: 1, zones: 0, contacts: 1, rxLists: 1, dtmfContacts: 0, aprs: 0, scanLists: 1,
		zoneChannels: 1, zoneGroups: 0, rxListContacts: 0,
	});
	assert.deepEqual(m.channels.map((c) => c.name), ["ONE", "TWO"]);
	assert.equal(m.contacts.length, 1);
	assert.equal(m.channels[1].contact, null, "channel reference to dropped contact is cleared");
	assert.deepEqual(m.zones[0].channels, [ch1], "zone keeps only channels inside its limit");
	assert.equal(m.rxLists.length, 1);
	assert.deepEqual(m.rxLists[0].contacts, [c1]);
	assert.equal(r.kept.channels, 2);
	assert.deepEqual(m.scanLists.map((l) => l.name), ["S1"]);
});

test("keepForTransfer keeps the target radio's identity, buttons/PIN block and hardware settings", () => {
	const own = empty();
	Object.assign(own.general, { radioName: "OWN", dmrId: 1234567, bootLine1: "OWN BOOT", callsign: "W2WFP",
		dmrAlias: "OWN ALIAS", micGain: 8, eqTx: 3, nightColor: 1 });
	const radio = encode(own);
	const keys = Uint8Array.from([0x02, 0x4B, 0x03, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	radio.bytes.set(keys, QUICK_KEYS);
	const pin = Uint8Array.from([0x00, 0x01, 0x12, 0x34, 0x5F, 0, 0, 0, 0, 0, 0, 0]);
	radio.bytes.set(pin, 0x7518);

	const fleet = empty();
	Object.assign(fleet.general, { radioName: "FLEET", dmrId: 9990001, bootLine1: "FLEET", callsign: "K1ABC",
		dmrAlias: "FLEET ALIAS", micGain: 2, eqTx: 0 });
	fleet.channels = [newChannel({ number: 1, name: "PROG", contact: null })];
	const file = encode(fleet);
	const want = keepForTransfer(file, radio);
	const back = decode(want);

	assert.equal(back.general.radioName, "OWN");
	assert.equal(back.general.dmrId, 1234567);
	assert.equal(back.general.bootLine1, "OWN BOOT");
	assert.equal(back.general.micGain, 8);
	assert.equal(back.general.eqTx, 3);
	assert.equal(back.channels[0].name, "PROG", "source programming is copied");
	assert.equal(back.general.callsign, "W2WFP");
	assert.equal(back.general.dmrAlias, "OWN ALIAS");
	assert.deepEqual([...want.bytes.subarray(QUICK_KEYS, QUICK_KEYS + keys.length)], [...keys], "target buttons are kept");
	assert.deepEqual([...want.bytes.subarray(0x7518, 0x7518 + pin.length)], [...pin], "target boot PIN block is kept");

	// the editor reloads the written image as its model: a later encode must still keep the target's identity and blocks
	const again = encode(decode(want));
	const reload = decode(again);
	assert.equal(reload.general.radioName, "OWN");
	assert.equal(reload.general.dmrId, 1234567);
	assert.equal(reload.general.callsign, "W2WFP");
	assert.equal(reload.general.micGain, 8);
	assert.deepEqual([...again.bytes.subarray(QUICK_KEYS, QUICK_KEYS + keys.length)], [...keys]);
	assert.deepEqual([...again.bytes.subarray(0x7518, 0x7518 + pin.length)], [...pin]);
});

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Radio-to-radio transfer (docs/spec/w2wfp.md): fit a codeplug to the target radio's memory limits before it is
// encoded. The target's own identity, buttons and hardware settings are kept by keepForTransfer (transport.js).

import { LIMITS } from "./records.js";
import { LISTS_MAX as SCAN_LISTS_MAX } from "./scanlists.js";
import { remove, isTalkGroupChannel, zoneTalkGroups } from "./model.js";

const ZERO = () => ({
	channels: 0, zones: 0, contacts: 0, rxLists: 0, dtmfContacts: 0, aprs: 0, scanLists: 0,
	zoneChannels: 0, zoneGroups: 0, rxListContacts: 0,
});

// Trim model m in place to the target limits. Returns { changed, dropped, kept }.
// References to dropped records are cleared (remove()), so the result encodes and validates cleanly.
export function fitForTarget(m, limits = LIMITS) {
	const dropped = ZERO();
	const lim = { ...LIMITS, ...limits };

	// Channels: drop any number past the target's slots and everything past the count.
	const badCh = m.channels.filter((c) => Number.isInteger(c.number) && (c.number < 1 || c.number > lim.channels));
	const fitCh = m.channels.filter((c) => !badCh.includes(c));
	const dropCh = [...badCh, ...fitCh.slice(lim.channels)];
	if (dropCh.length) {
		dropped.channels = dropCh.length;
		remove(m, "channels", dropCh);
	}

	// Contacts, RX lists, DTMF contacts and APRS configurations.
	const trimList = (table, max) => {
		const list = m[table] ?? [];
		const bad = list.filter((x) => Number.isInteger(x.number) && (x.number < 1 || x.number > max));
		const fit = list.filter((x) => !bad.includes(x));
		const all = [...bad, ...fit.slice(max)];
		if (all.length) remove(m, table, all);
		return all.length;
	};
	dropped.contacts = trimList("contacts", lim.contacts);
	dropped.rxLists = trimList("rxLists", lim.rxLists);
	dropped.dtmfContacts = trimList("dtmfContacts", lim.dtmfContacts);
	dropped.aprs = trimList("aprs", lim.aprs);
	for (const l of m.rxLists ?? []) {
		if (l.contacts.length > lim.rxListContacts) {
			dropped.rxListContacts += l.contacts.length - lim.rxListContacts;
			l.contacts = l.contacts.slice(0, lim.rxListContacts);
		}
	}

	// Zones: array order is the stored slot order.
	const extraZones = m.zones.slice(lim.zones);
	if (extraZones.length) {
		dropped.zones = extraZones.length;
		m.zones = m.zones.slice(0, lim.zones);
	}
	for (const z of m.zones) {
		if (z.channels.length > lim.zoneChannels) {
			dropped.zoneChannels += z.channels.length - lim.zoneChannels;
			z.channels = z.channels.slice(0, lim.zoneChannels);
		}
		let groups = zoneTalkGroups(z);
		if (groups > lim.zoneGroups) {
			let keptGroups = 0;
			const kept = [];
			for (const c of z.channels) {
				if (isTalkGroupChannel(c)) {
					if (keptGroups < lim.zoneGroups) {
						kept.push(c);
						keptGroups++;
					} else {
						dropped.zoneGroups++;
					}
				} else {
					kept.push(c);
				}
			}
			z.channels = kept;
		}
	}

	// Scan lists: trailing lists past the target's count.
	const scans = m.scanLists ?? [], scanMax = lim.scanLists ?? SCAN_LISTS_MAX;
	if (scans.length > scanMax) {
		dropped.scanLists = scans.length - scanMax;
		m.scanLists = scans.slice(0, scanMax);
	}

	const changed = Object.values(dropped).some((n) => n > 0);
	return {
		changed,
		dropped,
		kept: {
			channels: m.channels.length, zones: m.zones.length, contacts: m.contacts.length,
			rxLists: m.rxLists.length, dtmfContacts: m.dtmfContacts.length, aprs: m.aprs.length,
		},
	};
}

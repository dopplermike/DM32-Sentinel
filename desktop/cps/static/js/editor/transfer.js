// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The Transfer tab: read the source radio, then copy its codeplug to the target radio. The target keeps its own
// identity, buttons and hardware settings; fitForTarget() trims records past the target's memory limits first.

import { LIMITS } from "../codeplug/records.js";
import { LISTS_MAX as SCAN_LISTS_MAX } from "../codeplug/scanlists.js";

export function transferTab(ctx) {
	const { model: m, t, h, button, api } = ctx;
	const rows = [
		["channels", m.channels.length, LIMITS.channels],
		["zones", m.zones.length, LIMITS.zones],
		["contacts", m.contacts.length, LIMITS.contacts],
		["rxLists", m.rxLists.length, LIMITS.rxLists],
		["dtmfContacts", m.dtmfContacts.length, LIMITS.dtmfContacts],
		["aprs", m.aprs.length, LIMITS.aprs],
		["scanLists", m.scanLists?.length ?? 0, SCAN_LISTS_MAX],
	];
	const over = rows.some(([, n, max]) => n > max);
	const source = api.fileName || "codeplug";
	const target = api.radio?.name || t("editor.status.disconnected");
	return h("div", { class: "w2-transfer" },
		h("section", { class: "w2-sec" },
			h("h3", {}, t("editor.transfer.title")),
			h("p", { class: "small muted" }, t("editor.transfer.help")),
			h("p", { class: "small" }, t("editor.transfer.source", { source })),
			h("p", { class: "small" }, t("editor.transfer.target", { target })),
			h("table", { class: "w2-transfer-limits" },
				h("thead", {}, h("tr", {}, h("th", {}, t("editor.transfer.col_item")), h("th", {}, t("editor.transfer.col_now")), h("th", {}, t("editor.transfer.col_limit")))),
				h("tbody", {}, ...rows.map(([k, n, max]) => h("tr", { class: n > max ? "ed-err" : "" },
					h("td", {}, t(`editor.transfer.${k}`)), h("td", {}, String(n)), h("td", {}, String(max)))))),
			over ? h("p", { class: "small w2-err" }, t("editor.transfer.over")) : null,
			h("p", { class: "small muted" }, t("editor.transfer.fit_help")),
			h("p", { class: "small muted" }, t("editor.transfer.kept")),
			h("div", { class: "w2-btns" },
				button(t("editor.transfer.read"), () => api.readSourceRadio(), { quiet: true }),
				button(t("editor.transfer.copy"), () => api.transferRadio(), { primary: true }))));
}

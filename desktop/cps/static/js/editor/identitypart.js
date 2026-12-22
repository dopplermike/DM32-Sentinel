// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 50, 62): the Radio tab's Identity section: each mode's ID, the DMR and NXDN talk alias
// (global or per zone) and the callsign. Kept in its own module so its DOM can be tested (identitypart.test.mjs).

import { NXDN_ALIAS_MAX } from "../codeplug/nxdnalias.js";
import { IDENT_IDS, DMR_ALIAS_MAX, CALLSIGN_MAX, callsignOk, identAliasOk, emptyIdent, parseIdentId, showIdentId } from "../codeplug/ident.js";
import { h } from "../flasher/dom.js";

// The sub-tab shown, and how each P25 and MDC ID is typed (the other form is shown beside it)
export const identView = { mode: "dmr", fmt: { p25: "dec", mdc: "hex" } };
const IDENT_MODES = [
	{ mode: "dmr", label: "DMR", alias: DMR_ALIAS_MAX, hex: false },
	{ mode: "nxdn", label: "NXDN", alias: NXDN_ALIAS_MAX, hex: false },
	{ mode: "p25", label: "P25", alias: 0, hex: true, digits: 6 },
	{ mode: "mdc", label: "MDC-1200", alias: 0, hex: true, digits: 4 },
];

// ctx: { S: the editor state, t: the page's strings, change(label, fn): one undoable edit, refresh(): redraw }
export function identityPart({ S, t, change, refresh }) {
	const m = S.model, g = m.general;
	const scope = g.identZone || {};
	const cur = IDENT_MODES.find((x) => x.mode === identView.mode) || IDENT_MODES[0];
	const range = IDENT_IDS.find((d) => d.mode === cur.mode);
	const fmt = cur.hex ? identView.fmt[cur.mode] : "dec";
	const KIND = { nxdn: 4, p25: 2 };
	// the global ID where each mode keeps it
	const globalId = () => (cur.mode === "dmr" ? g.dmrId || 0 : cur.mode === "mdc" ? g.mdcId || 0 : m.modeSettings?.[KIND[cur.mode]]?.unitId || 0);
	const setGlobalId = (n) => change(t("editor.undo.edit"), () => {
		if (cur.mode === "dmr") S.model.general = { ...S.model.general, dmrId: n };
		else if (cur.mode === "mdc") S.model.general = { ...S.model.general, mdcId: n || null };
		else S.model.modeSettings = { ...S.model.modeSettings, [KIND[cur.mode]]: { ...(S.model.modeSettings?.[KIND[cur.mode]] ?? {}), unitId: n } };
	});
	const aliasKey = cur.mode + "Alias";
	const errText = (r) => t("editor.ident.id_range", { min: showIdentId(r.min, fmt, cur.digits), max: showIdentId(r.max, fmt, cur.digits) });
	// an ID input, with the other form shown beside it for P25 and MDC
	const idInput = (value, label, put, id = null) => {
		const inp = h("input", { type: "text", id, value: showIdentId(value, fmt, cur.digits), spellcheck: "false", "aria-label": label,
			inputmode: fmt === "hex" ? "text" : "numeric", maxlength: 10 });
		const other = h("span", { class: "small muted ident-other" });
		const err = h("span", { class: "small ed-err" });
		const show = (n) => {
			other.textContent = cur.hex && n ? (fmt === "hex" ? t("editor.ident.as_dec", { v: String(n) }) : t("editor.ident.as_hex", { v: showIdentId(n, "hex", cur.digits) })) : "";
		};
		show(value);
		inp.addEventListener("input", () => {
			const r = parseIdentId(inp.value, fmt, range.min, range.max);
			show(r.value);
		});
		inp.addEventListener("change", () => {
			const r = parseIdentId(inp.value, fmt, range.min, range.max);
			err.textContent = "value" in r ? "" : errText(r);
			if ("value" in r) put(r.value);
		});
		return [inp, other, err];
	};
	const scopeSel = (key, id) => {
		const sel = h("select", { id }, h("option", { value: "0" }, t("editor.ident.global")), h("option", { value: "1" }, t("editor.ident.per_zone")));
		sel.value = scope[key] ? "1" : "0";
		sel.addEventListener("change", () => change(t("editor.undo.edit"),
			() => (S.model.general = { ...S.model.general, identZone: { ...(S.model.general.identZone || {}), [key]: sel.value === "1" } })));
		return sel;
	};
	const tabs = h("div", { class: "ident-tabs", role: "tablist", "aria-label": t("editor.ident.title") },
		...IDENT_MODES.map((x) => {
			const b = h("button", { type: "button", role: "tab", class: "ident-tab" + (x.mode === cur.mode ? " on" : ""),
				"aria-selected": x.mode === cur.mode ? "true" : "false" }, x.label);
			b.addEventListener("click", () => { identView.mode = x.mode; refresh(); });
			return b;
		}));
	const rows = [];
	const idLabel = t("editor.ident.id_" + cur.mode);
	const idDom = "ident-id-" + cur.mode;
	rows.push(h("div", { class: "form-row" }, h("label", { for: "ident-scope-id" }, t("editor.ident.id_scope")), scopeSel(cur.mode + "Id", "ident-scope-id"),
		h("span", { class: "small muted" }, t("editor.ident.id_scope_help"))));
	if (cur.hex) {
		const f = h("select", { id: "ident-fmt" }, h("option", { value: "dec" }, t("editor.ident.fmt_dec")), h("option", { value: "hex" }, t("editor.ident.fmt_hex")));
		f.value = fmt;
		f.addEventListener("change", () => { identView.fmt[cur.mode] = f.value; refresh(); });
		rows.push(h("div", { class: "form-row" }, h("label", { for: "ident-fmt" }, t("editor.ident.fmt")), f,
			h("span", { class: "small muted" }, t("editor.ident.fmt_help"))));
	}
	rows.push(h("div", { class: "form-row" }, h("label", { for: idDom }, scope[cur.mode + "Id"] ? t("editor.ident.global_id_fallback", { id: idLabel }) : idLabel),
		...idInput(globalId(), idLabel, setGlobalId, idDom), h("span", { class: "small muted" }, t("editor.ident.help_" + cur.mode))));
	if (cur.alias) {
		rows.push(h("div", { class: "form-row" }, h("label", { for: "ident-scope-alias" }, t("editor.ident.alias_scope")), scopeSel(aliasKey, "ident-scope-alias")));
		const a = h("input", { type: "text", id: "ident-alias", value: g[aliasKey] ?? "", maxlength: cur.alias, spellcheck: "false", "aria-label": t("editor.ident.alias") });
		const aerr = h("span", { class: "small ed-err" });
		a.addEventListener("change", () => {
			if (!identAliasOk(a.value, cur.alias)) {
				aerr.textContent = t("editor.ident.alias_err", { max: cur.alias });
				return;
			}
			aerr.textContent = "";
			change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, [aliasKey]: a.value === "" ? null : a.value }));
		});
		rows.push(h("div", { class: "form-row" }, h("label", { for: "ident-alias" }, scope[aliasKey] ? t("editor.ident.global_alias_fallback") : t("editor.ident.alias")), a,
			h("span", { class: "small muted" }, t("editor.ident.alias_help_" + cur.mode, { max: cur.alias })), aerr));
	} else {
		rows.push(h("p", { class: "small muted" }, t("editor.ident.no_alias_" + cur.mode)));
	}
	// the callsign the radio sends: the CW ID and APRS (never the radio name, w2wfp.md 50)
	const cs = h("input", { type: "text", id: "ident-callsign", value: g.callsign ?? "", maxlength: CALLSIGN_MAX, spellcheck: "false",
		autocapitalize: "characters" });
	const cserr = h("span", { class: "small ed-err" });
	cs.addEventListener("change", () => {
		const v = cs.value.trim().toUpperCase();
		if (!callsignOk(v)) return void (cserr.textContent = t("editor.ident.callsign_err", { max: CALLSIGN_MAX }));
		cserr.textContent = "";
		cs.value = v;
		change(t("editor.undo.edit"), () => (S.model.general = { ...S.model.general, callsign: v }));
	});
	const csRow = h("div", { class: "form-grid ed-radio-form form-list" }, h("div", { class: "form-row" }, h("label", { for: "ident-callsign" }, t("editor.ident.callsign")), cs,
		h("span", { class: "small muted" }, t("editor.ident.callsign_help")), cserr));
	// one field per line: the panel's rows are full-width fields, not form-grid cells in narrow auto-filled columns
	// (w2wfp.md 62); the form-grid classes stay for the shared field styling
	const out = [h("h3", {}, t("editor.ident.title")), h("p", { class: "small muted" }, t("editor.ident.help")), csRow, tabs,
		h("div", { class: "form-grid ed-radio-form form-list ident-panel", role: "tabpanel" }, ...rows)];
	// the zones' own values, when this mode's ID or alias is per zone
	const zId = !!scope[cur.mode + "Id"], zAlias = !!(cur.alias && scope[aliasKey]);
	if (zId || zAlias) {
		const put = (z, key, v) => change(t("editor.undo.edit"), () => { z.ident = { ...(z.ident || emptyIdent()), [key]: v }; });
		const head = h("tr", {}, h("th", {}, t("editor.ident.zone")), zId ? h("th", {}, idLabel) : null, zId && cur.hex ? h("th", {}) : null,
			zAlias ? h("th", {}, t("editor.ident.alias")) : null);
		const body = m.zones.map((z) => {
			const zi = z.ident || emptyIdent();
			const cells = [h("td", {}, z.name)];
			if (zId) {
				const [inp, other, err] = idInput(zi[cur.mode + "Id"] || 0, `${z.name} ${idLabel}`, (n) => put(z, cur.mode + "Id", n));
				inp.placeholder = t("editor.ident.uses_global");
				cells.push(h("td", {}, inp, err), cur.hex ? h("td", {}, other) : null);
			}
			if (zAlias) {
				const a = h("input", { type: "text", value: zi[aliasKey] || "", maxlength: cur.alias, spellcheck: "false",
					"aria-label": `${z.name} ${t("editor.ident.alias")}`, placeholder: t("editor.ident.uses_global") });
				const aerr = h("span", { class: "small ed-err" });
				a.addEventListener("change", () => {
					if (!identAliasOk(a.value, cur.alias)) return void (aerr.textContent = t("editor.ident.alias_err", { max: cur.alias }));
					aerr.textContent = "";
					put(z, aliasKey, a.value);
				});
				cells.push(h("td", {}, a, aerr));
			}
			return h("tr", {}, ...cells);
		});
		out.push(h("h4", {}, t("editor.ident.zones_title", { mode: cur.label })),
			m.zones.length ? h("table", { class: "ident-zones" }, h("thead", {}, head), h("tbody", {}, ...body))
				: h("p", { class: "small muted" }, t("editor.ident.no_zones")));
	}
	return out;
}

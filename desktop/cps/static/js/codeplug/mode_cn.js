// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The Motorola Connect Plus mode module (beta, docs/spec/dmr-connect-plus.md): kind 7 and system type 7.
// Block, little endian: version (1), options (monitor 0x01, private 0x02, anyCC 0x04), site count 1..4;
// per site: site (1..250), net (u16 1..4095), colour code (0..15 or 0xFF any), LCN count (1..15), control count;
// per LCN row: LCN|ctrl<<7, RX Hz (u32); then talkgroup count (0..16) and 24-bit group addresses.
// Connect Plus is receive-only on this radio: no transmit path exists.

import { u8, u16, u32, put16, put32 } from "./modebytes.js";
import { parseSpec, formatSpec, label } from "../editor/modefields.js";

export const CN_SITES = 4, CN_LCNS = 15, CN_TGS = 16, CN_CC_ANY = 0xFF;
export const CN_BLOCK = 4 + CN_SITES * (7 + CN_LCNS * 5) + 1 + CN_TGS * 3;
export const CN_OPTS = { monitor: 0x01, privateCalls: 0x02, anyColorCode: 0x04 };

export function newCnSystem() {
	return { monitor: false, privateCalls: true, anyColorCode: false, sites: [], talkgroups: [] };
}

function decodeBlock(v) {
	const s = newCnSystem();
	if (!v || v.length < 4 || u8(v, 0) !== 1) return s;
	for (const [k, bit] of Object.entries(CN_OPTS)) s[k] = (u8(v, 1) & bit) !== 0;
	const ns = Math.min(u8(v, 2), CN_SITES);
	let at = 4;
	for (let i = 0; i < ns && at + 7 <= v.length; i++) {
		const site = { site: u8(v, at), net: u16(v, at + 1), cc: u8(v, at + 3), lcns: [] };
		site.cc = site.cc === CN_CC_ANY ? null : site.cc & 0x0F;
		const nl = Math.min(u8(v, at + 4), CN_LCNS);
		at += 7;
		for (let j = 0; j < nl && at + 5 <= v.length; j++, at += 5) {
			const b = u8(v, at);
			site.lcns.push({ lcn: b & 0x7F, ctrl: (b & 0x80) !== 0, hz: u32(v, at + 1) });
		}
		s.sites.push(site);
	}
	if (at + 1 <= v.length) {
		const ntg = Math.min(u8(v, at++), CN_TGS);
		for (let i = 0; i < ntg && at + 3 <= v.length; i++, at += 3) {
			const g = u8(v, at) | (u8(v, at + 1) << 8) | (u8(v, at + 2) << 16);
			if (g) s.talkgroups.push({ addr: g });
		}
	}
	return s;
}

function encodeBlock(s) {
	const sites = [];
	for (const x of s.sites ?? []) {
		if (sites.length >= CN_SITES) break;
		const lcns = [];
		for (const r of x.lcns ?? []) {
			if (lcns.length >= CN_LCNS) break;
			if (!(r.lcn >= 1 && r.lcn <= CN_LCNS) || !(r.hz > 0)) continue;
			lcns.push({ lcn: r.lcn, ctrl: !!r.ctrl, hz: r.hz });
		}
		if (!lcns.length || !(x.site >= 1 && x.site <= 250) || !(x.net >= 1 && x.net <= 4095)) continue;
		sites.push({ site: x.site, net: x.net, cc: x.cc == null ? CN_CC_ANY : x.cc & 0x0F, lcns });
	}
	const tgs = (s.talkgroups ?? []).filter((x) => x.addr >= 1 && x.addr <= 0xFFFFFF).slice(0, CN_TGS);
	let len = 4;
	for (const x of sites) len += 7 + x.lcns.length * 5;
	len += 1 + tgs.length * 3;
	const v = new Uint8Array(len);
	v[0] = 1;
	v[1] = Object.entries(CN_OPTS).reduce((a, [k, bit]) => a | (s[k] ? bit : 0), 0);
	v[2] = sites.length;
	let at = 4;
	for (const x of sites) {
		v[at] = x.site;
		put16(v, at + 1, x.net);
		v[at + 3] = x.cc;
		v[at + 4] = x.lcns.length;
		v[at + 5] = x.lcns.filter((r) => r.ctrl).length;
		at += 7;
		for (const r of x.lcns) {
			v[at] = r.lcn | (r.ctrl ? 0x80 : 0);
			put32(v, at + 1, r.hz);
			at += 5;
		}
	}
	v[at++] = tgs.length;
	for (const x of tgs) {
		v[at++] = x.addr & 0xFF;
		v[at++] = (x.addr >>> 8) & 0xFF;
		v[at++] = (x.addr >>> 16) & 0xFF;
	}
	return v;
}

export function cnTalkgroups(m, s) {
	const out = [];
	for (const c of m.channels ?? []) {
		if (c.kind !== 7 || c.system !== s) continue;
		const id = c.contact?.id;
		if (!(id >= 1) || out.some((x) => x.addr === id)) continue;
		out.push({ addr: id, name: c.contact?.name ?? "", number: c.number, channel: c });
	}
	return out;
}

const OPT_HELP = new Set(["monitor", "privateCalls", "anyColorCode"]);
const optionFields = () => Object.keys(CN_OPTS).map((k) =>
	({ key: k, label: `editor.cn.opt.${k}`, type: "bool", section: "calls", help: OPT_HELP.has(k) ? `editor.cn.opt.${k}_help` : undefined }));

// One flat table of site/LCN rows. Rows sharing site+net form one site; Ctrl marks a control channel.
function siteTable(api, s) {
	const { t, h, button } = api;
	const rows = [];
	for (const x of s.fields?.sites ?? []) for (const r of x.lcns ?? [])
		rows.push({ site: x.site, net: x.net, cc: x.cc ?? null, lcn: r.lcn, ctrl: !!r.ctrl, hz: r.hz, _text: {} });
	const cols = [
		{ key: "site", label: "editor.cn.site_no", type: "int", min: 1, max: 250 },
		{ key: "net", label: "editor.cn.net", type: "int", min: 1, max: 4095 },
		{ key: "cc", label: "editor.col.cc", type: "select", options: (tt) => [[null, tt("editor.cp.cc_any")], ...[...Array(16).keys()].map((n) => [n, String(n)])] },
		{ key: "lcn", label: "editor.cn.lcn", type: "int", min: 1, max: CN_LCNS },
		{ key: "ctrl", label: "editor.cn.ctrl", type: "bool" },
		{ key: "hz", label: "editor.col.rx", type: "freq" },
	];
	const tbody = h("tbody", {});
	const cell = (col, r) => {
		if (col.type === "bool") {
			const c = h("input", { type: "checkbox", "aria-label": label(t, col.label) });
			c.checked = !!r[col.key];
			c.addEventListener("change", () => (r[col.key] = c.checked));
			return c;
		}
		if (col.type === "select") {
			const opts = col.options(t);
			const sel = h("select", { "aria-label": label(t, col.label) }, ...opts.map(([, l], i) => h("option", { value: String(i) }, label(t, l))));
			sel.selectedIndex = Math.max(0, opts.findIndex(([v]) => v === r[col.key]));
			sel.addEventListener("change", () => (r[col.key] = opts[sel.selectedIndex][0]));
			return sel;
		}
		const input = h("input", { type: "text", size: col.type === "freq" ? 9 : 5, spellcheck: "false",
			"aria-label": label(t, col.label), value: r._text?.[col.key] ?? formatSpec(col, r[col.key], t) });
		input.addEventListener("input", () => (r._text = { ...r._text, [col.key]: input.value }));
		return input;
	};
	const draw = () => tbody.replaceChildren(...rows.map((r, i) => h("tr", {},
		...cols.map((col) => h("td", {}, cell(col, r))),
		h("td", {}, h("div", { class: "ed-actions" }, button("−", () => { rows.splice(i, 1); draw(); }, { quiet: true, danger: true }))))));
	draw();
	const addRow = (copy) => {
		if (!rows.length || rows.length >= CN_SITES * CN_LCNS) return rows.push({ site: 1, net: 1, cc: null, lcn: 1, ctrl: true, hz: 0, _text: {} });
		const last = copy ?? rows[rows.length - 1];
		const has = rows.some((r) => r.site === last.site && r.lcn === last.lcn + 1);
		const lcn = last.lcn < CN_LCNS && !has ? last.lcn + 1 : 1;
		rows.push({ site: last.site, net: last.net, cc: last.cc, lcn, ctrl: false, hz: 0, _text: {} });
	};
	const addSite = button(`+ ${t("editor.cn.add_site")}`, () => {
		const last = rows[rows.length - 1];
		if (rows.length >= CN_SITES * CN_LCNS) return;
		rows.push({ site: Math.min(250, (last?.site ?? 0) + 1), net: last?.net ?? 1, cc: last?.cc ?? null, lcn: 1, ctrl: true, hz: 0, _text: {} });
		draw();
	}, { quiet: true });
	const add = button(`+ ${t("editor.cn.add_lcn")}`, () => { addRow(); draw(); }, { quiet: true });
	const table = h("div", { class: "form-table" }, h("div", { class: "table-wrap" }, h("table", { class: "data" },
		h("thead", {}, h("tr", {}, ...cols.map((c) => h("th", {}, label(t, c.label))), h("th", {}, ""))), tbody)),
		h("div", { class: "w2-btns" }, add, addSite));
	return [
		{ group: t("editor.cn.sites") },
		{ type: "note", key: "sys.cn_sites", text: () => t("editor.cn.sites_help", { sites: CN_SITES, lcns: CN_LCNS }) },
		{ type: "custom", key: "sys.cn_sites_table", render: () => table, parse: (form) => {
			const bad = [], by = new Map();
			rows.forEach((r, i) => {
				const e = {};
				for (const col of cols) {
					if (col.type === "bool" || col.type === "select") { e[col.key] = r[col.key] ?? null; continue; }
					const res = parseSpec(col, r._text?.[col.key] ?? formatSpec(col, r[col.key], t), t, e);
					if (res.error) bad.push(`${t("editor.cn.row")} ${i + 1}, ${label(t, col.label)}: ${res.error}`);
					else e[col.key] = res.value;
				}
				if (!(e.hz > 0)) { bad.push(`${t("editor.cn.row")} ${i + 1}: ${t("editor.cp.need_rx")}`); return; }
				if (!(e.site >= 1 && e.site <= 250) || !(e.net >= 1 && e.net <= 4095)) return;
				const k = `${e.site}:${e.net}`;
				if (!by.has(k)) by.set(k, { site: e.site, net: e.net, cc: e.cc, lcns: [] });
				by.get(k).lcns.push({ lcn: e.lcn, ctrl: !!e.ctrl, hz: e.hz });
			});
			if (!bad.length) form.fields = { ...form.fields, sites: [...by.values()] };
			return bad;
		} },
	];
}

function talkgroupTable(api, s) {
	const { model: m, t, h } = api;
	const list = cnTalkgroups(m, s);
	const rows = list.length
		? list.map((x) => h("tr", {}, h("td", {}, x.number ? String(x.number) : ""), h("td", {}, x.name || "—"),
			h("td", {}, String(x.addr)), h("td", {}, x.addr <= 0xFFFFFF ? "" : t("editor.cn.too_big_row"))))
		: [h("tr", {}, h("td", { colspan: "4", class: "muted" }, t("editor.cp.no_tgs")))];
	const table = h("div", { class: "form-table" }, h("div", { class: "table-wrap" }, h("table", { class: "data" },
		h("thead", {}, h("tr", {}, ...["#", t("editor.col.name"), t("editor.cp.address"), ""].map((x) => h("th", {}, x)))),
		h("tbody", {}, ...rows))));
	return [
		{ group: t("editor.cp.tgs") },
		{ type: "note", key: "sys.cn_tgs", text: () => t("editor.cn.tgs_help", { max: CN_TGS }) },
		// shown, not typed: nothing is read from this table on Save (syncFields writes the list from the channels)
		{ type: "custom", key: "sys.cn_tgs_table", render: () => table, parse: () => [] },
	];
}

export function cnTables(api, s) {
	return { before: siteTable(api, s), after: talkgroupTable(api, s) };
}

export const cnSystem = {
	id: 7,
	idLen: 0,
	defaultTx: false,
	label: "editor.mode_name.DMR_CN",
	newFields: newCnSystem,
	decode: decodeBlock,
	encode: encodeBlock,
	identity: (s) => `${(s.sites ?? []).length} sites × ${(s.talkgroups ?? []).length}`,
	sections: [
		{ id: "identity", intro: "editor.cn.intro.identity" },
		{ id: "calls", intro: "editor.cn.intro.calls" },
		{ id: "sharing" },
	],
	fields: () => optionFields(),
	classes: [],
	tables: cnTables,
	syncFields(s, m) {
		s.fields = { ...(s.fields ?? newCnSystem()), talkgroups: cnTalkgroups(m, s).filter((x) => x.addr <= 0xFFFFFF).slice(0, CN_TGS).map((x) => ({ addr: x.addr })) };
	},
	noTx: () => true,	// never transmits on Connect Plus
	validate(s, f, chans, problem) {
		const sites = f.sites ?? [];
		if (!sites.length) problem.err("fields", "cp_no_repeaters");
		if (sites.length > CN_SITES) problem.err("fields", "too_many", { max: CN_SITES, count: sites.length });
		const seen = new Set();
		for (const x of sites) {
			if (!(x.site >= 1 && x.site <= 250) || !(x.net >= 1 && x.net <= 4095)) problem.err("fields", "range", { min: 1, max: 4095 });
			const k = `${x.site}:${x.net}`;
			if (seen.has(k)) problem.err("fields", "duplicate", { value: k });
			seen.add(k);
			if (!x.lcns?.length || x.lcns.length > CN_LCNS) problem.err("fields", "too_many", { max: CN_LCNS, count: x.lcns?.length ?? 0 });
			if (!x.lcns?.some((r) => r.ctrl)) problem.err("fields", "cn_no_ctrl");
			const ls = new Set();
			for (const r of x.lcns ?? []) {
				if (!(r.lcn >= 1 && r.lcn <= CN_LCNS)) problem.err("fields", "range", { min: 1, max: CN_LCNS });
				if (ls.has(r.lcn)) problem.err("fields", "duplicate", { value: r.lcn });
				ls.add(r.lcn);
				if (!(r.hz > 0)) problem.err("fields", "cp_rep_no_freq");
			}
			if (x.cc != null && !(Number.isInteger(x.cc) && x.cc >= 0 && x.cc <= 15)) problem.err("fields", "range", { min: 0, max: 15 });
		}
		// Connect Plus is receive-only: the editor warns if an old/imported record claims transmit
		if (s.tx) problem.warn("fields", "cn_listen_only");
	},
};

export const cnKind = {
	id: 7,
	systemType: 7,
	contacts: true,
	recordFields: ["contact"],
	ownFreqs: false,
	standInHz: (s) => {
		for (const site of s.fields?.sites ?? []) for (const r of site.lcns ?? []) if (r.ctrl) return r.hz;
		return 0;
	},
	defaultTx: false,
	fallback: true,
	flags: {},
	newParams: () => ({}),
	decode: () => ({}),
	encode: (p, prev) => prev ?? new Uint8Array(0),
	fields: () => [],
	validate(c, p, { err }) {
		const id = c.contact?.id;
		if (!(id >= 1)) err("contact", "no_contact");
		else if (id > 0xFFFFFF) err("contact", "cn_addr_range", { max: 0xFFFFFF });
	},
};

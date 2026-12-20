// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/paging.md 3): the Paging tab of the Codeplug Editor, laid out as the 2-tone (Analog) page of a KPG
// is: a list of pages (No., single tone, name, the tones), an Encode section with the durations a page keys for, the
// gap between its tones, the silence before its first and the sidetone, and a Decode section with the tones the radio
// listens for — a page may carry two, three or four of them (A to D). The layout follows KPG's; the code is ours.
// Mode/Channel's Channel Information gives a channel a page, and the radio's own pager page lists them to send from.
// ctx: { model, t, h, button, change, refresh }
import { PAGERS_MAX, PAGER_NAME_MAX, PAGER_TWO_TONE, PAGER_QCII, PAGER_CAP_MIN, PAGER_CAP_MAX, PAGER_HZ10_MIN, PAGER_HZ10_MAX, PAGER_LEN_MAX, newPager, hz10Text, lenText, lenUnits,
	PAGER_TONES_MAX, PAGER_GAP_MAX, PAGER_DELAY_MAX, pagerTones, pagerSingle, pagerCodes,
	PAGER_ALERT_MAX, PAGER_ALERT_HZ_MIN, PAGER_ALERT_HZ_MAX, PAGER_ALERT_MS_MIN, PAGER_ALERT_MS_MAX, PAGER_ALERT_DEFAULT,
	alertSoundError, alertSoundMs } from "../codeplug/pagers.js";

const sel = { pager: 0 };

// "Pager n", the lowest n no pager is named
function freeName(list, t) {
	const names = new Set(list.map((p) => p.name));
	let n = 1;
	while (names.has(t("editor.paging.pager_n", { n }))) n++;
	return t("editor.paging.pager_n", { n });
}

export function pagingTab(ctx) {
	const { model: m, t, h, button, change } = ctx;
	m.pagers ??= [];
	m.settings ??= {};
	const list = m.pagers;
	if (sel.pager >= list.length) sel.pager = Math.max(0, list.length - 1);
	const p = list[sel.pager];
	const redraw = () => ctx.refresh();
	const edit = (fn) => change(t("editor.undo.edit"), fn);

	// A new pager, or a copy of the one selected (the channels that used it now use its copy)
	const add = (copy) => edit(() => {
		if (list.length >= PAGERS_MAX) return false;
		const made = copy ? { ...p, name: `${p.name} 2`.slice(0, PAGER_NAME_MAX) } : newPager({ name: freeName(list, t) });
		const at = copy ? sel.pager + 1 : list.length;
		list.splice(at, 0, made);
		for (const c of m.channels) {
			if (c.pager != null && c.pager >= at) c.pager++;
			if (c.pagers) c.pagers = c.pagers.map((i) => (i >= at ? i + 1 : i));
		}
		sel.pager = at;
	});
	const del = () => p && edit(() => {
		const at = sel.pager;
		list.splice(at, 1);
		for (const c of m.channels) {
			if (c.pager != null) {
				if (c.pager === at) delete c.pager;
				else if (c.pager > at) c.pager--;
			}
			if (c.pagers) {
				c.pagers = c.pagers.filter((i) => i !== at).map((i) => (i > at ? i - 1 : i));
				if (!c.pagers.length) delete c.pagers;
			}
		}
		sel.pager = Math.max(0, at - 1);
	});

	const err = h("p", { class: "small w2-err" });
	const field = (label, el, help) => h("div", { class: "form-row" }, h("label", {}, label), el, help ? h("span", { class: "small muted" }, help) : null);
	const textIn = (value, max, onSet) => {
		const el = h("input", { type: "text", value: value ?? "", maxlength: max, spellcheck: "false" });
		el.addEventListener("change", () => onSet(el.value.trim(), el));
		return el;
	};
	const numIn = (value, max, onSet) => {
		const el = h("input", { type: "number", value: String(value ?? 0), min: "0", max: String(max) });
		el.addEventListener("change", () => onSet(Number(el.value), el));
		return el;
	};
	const select = (opts, value, onSet) => {
		const el = h("select", {}, ...opts.map(([v, txt]) => h("option", { value: String(v) }, txt)));
		el.value = String(value);
		el.addEventListener("change", () => onSet(el.value));
		return el;
	};
	const check = (label, on, onSet) => {
		const el = h("input", { type: "checkbox" });
		el.checked = !!on;
		el.addEventListener("change", () => onSet(el.checked));
		return h("label", { class: "w2-check" }, el, " ", label);
	};
	// A tone as typed, in Hz: 0.1 Hz is the record's own step, and empty is a group call's missing tone A
	const hzField = (key, label, help, empty) => field(label, textIn(hz10Text(p[key]), 6, (v, el) => {
		if (!v && empty) {
			err.textContent = "";
			return edit(() => { p[key] = 0; });
		}
		const n = Math.round(Number(v) * 10);
		if (!v || !Number.isFinite(n) || n < PAGER_HZ10_MIN || n > PAGER_HZ10_MAX) {
			err.textContent = t("editor.paging.hz_bad", { min: "200.0", max: "3000.0" });
			el.value = hz10Text(p[key]);
			return;
		}
		err.textContent = "";
		edit(() => { p[key] = n; });
	}), help);
	// The tones the page is SENT with (a Kenwood's Encode tones, the record's version 4 pair): empty sends the pair it
	// listens for, so a page that only hears a department's pair is not made to type it twice
	const encField = (key, label, help) => field(label, textIn(hz10Text(p[key]), 6, (v, el) => {
		if (!v) {
			err.textContent = "";
			return edit(() => { p[key] = 0; });
		}
		const n = Math.round(Number(v) * 10);
		if (!Number.isFinite(n) || n < PAGER_HZ10_MIN || n > PAGER_HZ10_MAX) {
			err.textContent = t("editor.paging.hz_bad", { min: "200.0", max: "3000.0" });
			el.value = hz10Text(p[key]);
			return;
		}
		err.textContent = "";
		edit(() => { p[key] = n; });
	}), help);
	// A length as typed, in seconds: the record holds 100 ms units, and 0 is the standard (1.0 s for tone A, 3.0 s
	// for tone B: pager.h PAGER_STD_*_MS). KPG shows the standard rather than an empty box, so an untouched page reads
	// 1.0 and 3.0; the record keeps its 0 until the operator types a length
	const lenField = (key, label, help, std) => field(label, textIn(lenText(p[key] || std), 6, (v, el) => {
		const n = v ? lenUnits(Number(v)) : 0;
		if (!Number.isFinite(n) || n < 0 || n > PAGER_LEN_MAX) {
			err.textContent = t("editor.paging.len_bad", { max: (PAGER_LEN_MAX / 10).toFixed(1) });
			el.value = lenText(p[key] || std);
			return;
		}
		err.textContent = "";
		edit(() => { p[key] = n; });
	}), help);
	// A radio setting (the gap, the lead-in, the sidetone): the whole radio pages with it, as KPG's page does
	const setSetting = (key, v, max) => {
		const n = Number(v);
		if (!Number.isFinite(n) || n < 0 || n > max) {
			err.textContent = t("editor.paging.timing_bad", { max });
			redraw();
			return;
		}
		err.textContent = "";
		edit(() => { m.settings[key] = Math.round(n); });
	};

	const four = list.some((x) => x.dHz10);
	const three = four || list.some((x) => x.cHz10);
	const toneHz = (v) => (v ? hz10Text(v) : "");

	// --- The pages, as KPG's 2-tone list: the row picked is the one the sections below edit
	const head = [t("editor.w2k.no"), t("editor.paging.single_tone"), t("editor.paging.name"), t("editor.paging.tone_1"), t("editor.paging.tone_2")];
	if (three) head.push(t("editor.paging.tone_3"));
	if (four) head.push(t("editor.paging.tone_4"));
	const left = h("div", { class: "w2-col w2-narrow" },
		h("h3", {}, t("editor.paging.list"), h("span", { class: "small muted" }, `  ${list.length}/${PAGERS_MAX}`)),
		h("div", { class: "w2-list-scroll" }, h("table", { class: "w2-list" },
			h("thead", {}, h("tr", {}, ...head.map((x) => h("th", {}, x)))),
			h("tbody", {}, ...list.map((x, i) => {
				const cells = [String(i + 1), pagerSingle(x) ? t("editor.paging.yes") : t("editor.paging.no"),
					x.name || t("editor.paging.pager_n", { n: i + 1 }), toneHz(x.aHz10), toneHz(x.bHz10)];
				if (three) cells.push(toneHz(x.cHz10));
				if (four) cells.push(toneHz(x.dHz10));
				const tr = h("tr", { class: i === sel.pager ? "w2-sel" : "", tabindex: "0" }, ...cells.map((c) => h("td", {}, c)));
				tr.addEventListener("click", () => { sel.pager = i; redraw(); });
				return tr;
			})))),
		h("div", { class: "w2-btns" }, button(t("editor.w2k.add"), () => add(false), { disabled: list.length >= PAGERS_MAX }),
			button(t("editor.w2k.copy"), () => add(true), { disabled: !p || list.length >= PAGERS_MAX }),
			button(t("editor.w2k.delete"), del, { disabled: !p })),
		h("p", { class: "small muted" }, t("editor.paging.help")));

	if (!p) {
		return h("div", { class: "w2-kpg" }, left, h("div", { class: "w2-col" }, h("p", { class: "muted" }, t("editor.paging.none"))));
	}

	const single = pagerSingle(p);
	const tones = pagerTones(p);

	// --- Encode: what the page keys with, as KPG's Encode section has it
	const encode = h("div", { class: "w2-box" },
		h("h4", {}, t("editor.paging.encode")),
		h("p", { class: "small muted" }, p.kind === PAGER_QCII ? t("editor.paging.enc_qcii") : t("editor.paging.enc_help")),
		h("div", { class: "form-grid" },
			// The tones that go out, as KPG's Encode section has them; the Decode box below is what the radio hears
			encField("encAHz10", t("editor.paging.enc_tone_1"), t("editor.paging.enc_tone_help")),
			encField("encBHz10", t("editor.paging.enc_tone_2"), null),
			lenField("aLen", t("editor.paging.dur_1st"), single ? t("editor.paging.dur_1st_single") : t("editor.paging.dur_help"), 10),
			lenField("bLen", single ? t("editor.paging.dur_single") : t("editor.paging.dur_2nd"), single ? t("editor.paging.dur_single_help") : t("editor.paging.dur_help"), 30),
			// A page of three or four tones gives the extra tones their own lengths (pager.h version 3): empty is tone
			// B's, which is what a record without them means
			tones >= 3 ? lenField("cLen", t("editor.paging.dur_3rd"), t("editor.paging.dur_cd_help"), 0) : null,
			tones >= 4 ? lenField("dLen", t("editor.paging.dur_4th"), t("editor.paging.dur_cd_help"), 0) : null,
			field(t("editor.paging.gap"), numIn(m.settings.pagerGap ?? 0, PAGER_GAP_MAX, (v, el) => setSetting("pagerGap", v, PAGER_GAP_MAX)), t("editor.paging.gap_help")),
			field(t("editor.paging.delay"), numIn(m.settings.pagerDelay ?? 0, PAGER_DELAY_MAX, (v, el) => setSetting("pagerDelay", v, PAGER_DELAY_MAX)), t("editor.paging.delay_help")),
			h("div", { class: "form-row" }, check(t("editor.paging.sidetone"), m.settings.pagerSidetone, (on) => edit(() => { m.settings.pagerSidetone = on ? 1 : 0; })),
				h("span", { class: "small muted" }, t("editor.paging.sidetone_help")))));

	// --- The page itself: its name, its kind, and the tones it carries
	const pages = [field(t("editor.paging.name"), textIn(p.name, PAGER_NAME_MAX, (v, el) => {
		if (!v) return void (el.value = p.name);
		edit(() => { p.name = v; });
	})),
	field(t("editor.paging.kind"), select([[PAGER_QCII, t("editor.paging.qcii")], [PAGER_TWO_TONE, t("editor.paging.two_tone")]], p.kind, (v) => edit(() => {
		p.kind = Number(v);
		if (p.kind === PAGER_QCII) {	// the plan picks a cap code's tones: the page's own are not used
			p.aHz10 = 0;
			p.bHz10 = 0;
			p.cHz10 = 0;
			p.dHz10 = 0;
		} else {
			p.cap = 0;			// a two-tone page has no cap code: the record would carry the QCII default
			if (!p.aHz10 && !p.bHz10) {	// and it starts as a pair, not as a group call
				p.aHz10 = 3217;
				p.bHz10 = 9281;
			}
		}
	})))];
	if (p.kind === PAGER_QCII) {
		pages.push(field(t("editor.paging.cap"), textIn(p.cap || "", 3, (v, el) => {
			const n = Number(v);
			if (!(Number.isInteger(n) && n >= PAGER_CAP_MIN && n <= PAGER_CAP_MAX)) {
				err.textContent = t("editor.paging.cap_bad", { min: PAGER_CAP_MIN, max: PAGER_CAP_MAX });
				el.value = p.cap || "";
				return;
			}
			err.textContent = "";
			edit(() => { p.cap = n; });
		}), t("editor.paging.cap_help")));
	} else {
		pages.push(check(t("editor.paging.single_tone"), single, (on) => edit(() => {
			p.aHz10 = on ? 0 : Math.max(PAGER_HZ10_MIN, p.bHz10 || 3217);
			if (on) {	// a page's tones are contiguous: a single tone page has no third or fourth
				p.cHz10 = 0;
				p.dHz10 = 0;
			}
		})));
		pages.push(h("p", { class: "small muted" }, t("editor.paging.decode_help", { tones })));
		pages.push(field(t("editor.paging.tone_count"), select([2, 3, 4].slice(0, PAGER_TONES_MAX - 1).map((n) => [n, String(n)]), tones,
			(v) => edit(() => {
				const n = Number(v);
				p.tones = n;
				if (n < 4) p.dHz10 = 0;
				if (n < 3) p.cHz10 = 0;
			})), t("editor.paging.tone_count_help")));
		// The tones the radio listens for: A to D, as KPG's Decode section has them
		pages.push(hzField("aHz10", t("editor.paging.tone_a"), t("editor.paging.tone_a_help"), true),
			hzField("bHz10", t("editor.paging.tone_b"), null, false));
		if (tones >= 3) pages.push(hzField("cHz10", t("editor.paging.tone_c"), null, true));
		if (tones >= 4) pages.push(hzField("dHz10", t("editor.paging.tone_d"), null, true));
	}

	const decode = h("div", { class: "w2-box" },
		h("h4", {}, t("editor.paging.decode")),
		p.kind === PAGER_QCII ? h("p", { class: "small muted" }, t("editor.paging.decode_qcii")) : null,
		h("div", { class: "form-grid" }, ...pages), err);

	// The alert sound (paging.md 5): the radio's own, one sound for the whole radio, played when a page is decoded.
	// 1 to 3 tones, each a frequency and a length, 1.0 to 2.5 s in all
	m.pagerAlert ??= [];
	const alert = m.pagerAlert;
	const alertErr = alertSoundError(alert.length ? alert : null);
	const alertNote = h("p", { class: "small muted" },
		t("editor.paging.alert_total_note", { total: (alertSoundMs(alert) / 1000).toFixed(2) }));
	const alertRows = alert.map((tone, i) => h("div", { class: "form-row w2-alert-tone" },
		h("label", {}, t("editor.paging.alert_tone", { n: i + 1 })),
		numIn(tone.hz, PAGER_ALERT_HZ_MAX, (v) => edit(() => { alert[i].hz = Math.round(v); })),
		h("span", { class: "small muted" }, t("editor.paging.alert_hz_short")),
		numIn(tone.ms, PAGER_ALERT_MS_MAX, (v) => edit(() => { alert[i].ms = Math.round(v); })),
		h("span", { class: "small muted" }, t("editor.paging.alert_ms_short")),
		button(t("editor.paging.alert_remove"), () => edit(() => { alert.splice(i, 1); }),
			{ disabled: alert.length <= 1 })));
	const alertBox = h("div", { class: "w2-box" },
		h("h4", {}, t("editor.paging.alert_sound")),
		h("p", { class: "small muted" }, t("editor.paging.alert_help")),
		...alertRows,
		h("div", { class: "w2-btns" },
			button(t("editor.paging.alert_add"), () => edit(() => {
				const last = alert[alert.length - 1] ?? PAGER_ALERT_DEFAULT[0];
				alert.push({ hz: last.hz, ms: 200 });
			}), { disabled: alert.length >= PAGER_ALERT_MAX }),
			button(t("editor.paging.alert_default"), () => edit(() => {
				m.pagerAlert = PAGER_ALERT_DEFAULT.map((x) => ({ ...x }));
			}))),
		h("p", { class: "small" }, alertErr ? h("span", { class: "w2-err" }, t(alertErr,
			{ min: PAGER_ALERT_HZ_MIN, max: PAGER_ALERT_HZ_MAX, msmin: PAGER_ALERT_MS_MIN, msmax: PAGER_ALERT_MS_MAX, n: PAGER_ALERT_MAX })) : null),
		alertNote);

	const users = m.channels.filter((c) => pagerCodes(c).includes(sel.pager));
	const right = h("div", { class: "w2-col" },
		h("p", { class: "small muted" }, [t("editor.tab.w2pager"), p.name || t("editor.paging.pager_n", { n: sel.pager + 1 })].join(" \u203a ")),
		encode,
		decode,
		alertBox,
		h("div", { class: "w2-box" }, h("h4", {}, t("editor.paging.used_by"), h("span", { class: "small muted" }, `  ${users.length}`)),
			users.length ? h("ul", { class: "w2-list-plain" }, ...users.slice(0, 32).map((c) => h("li", {}, `${c.number ?? ""} \u00b7 ${c.name}`)))
				: h("p", { class: "small muted" }, t("editor.paging.unused"))));
	return h("div", { class: "w2-kpg" }, left, right);
}

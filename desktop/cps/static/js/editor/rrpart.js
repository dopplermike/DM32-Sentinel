// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/w2wfp.md 17): the EZ Importer (Import from RadioReference) in the Codeplug Editor. The dialog takes a table pasted from
// a RadioReference page or a CSV file (RadioReference's download, or a spreadsheet), shows what it found, and adds it
// as one undoable change. Open File sends a CSV with RadioReference's columns here too. A whole P25 trunked system page
// pasted makes (or updates) that trunked system: its identity, sites, control channels and talkgroups.

import { register } from "./extensions.js";
import { parseRr, importRr, previewRr, parseRrSystem, previewRrSystem, importRrSystem, parseSheet, importSheet, pickTrunk, RrError, PHASE2_RX } from "../codeplug/rr.js";
import { validate } from "../codeplug/model.js";
import { TRUNK } from "../codeplug/kpg.js";
import { T3_CHANS, T3_CTRL } from "../codeplug/mode_t3.js";
import { CP_REPS, CP_TGS } from "../codeplug/mode_cp.js";

// A CSV that is a RadioReference table (and not one of the editor's own tables or a CHIRP file): RadioReference's
// "Alpha Tag" column, and a table parseRr reads
function looksRr(text) {
	if (!/alpha\s*tag/i.test(String(text).slice(0, 2000))) return false;
	try {
		parseRr(text);
		return true;
	} catch {
		return false;
	}
}

register({
	async openText(f, name, api) {
		if (f.kind !== "csv" || !looksRr(f.text)) return false;
		openRrImport(api, f.text, name.replace(/\.[^.]*$/, ""));
		return true;
	},
});

export function openRrImport(api, text = "", zoneName = "RadioReference") {
	const { t, h, model: m } = api;
	const area = h("textarea", { rows: 10, class: "w2-rr-paste", spellcheck: "false", placeholder: t("editor.rr.paste_ph") });
	area.value = text;
	const file = h("input", { type: "file", accept: ".csv,.txt,.tsv,text/csv" });
	const zoneIn = h("input", { type: "text", value: zoneName.slice(0, 16), maxlength: 16 });
	const perSection = h("input", { type: "checkbox", id: "rr-zones", checked: true });
	const skipDep = h("input", { type: "checkbox", id: "rr-dep", checked: true });
	const hamTx = h("input", { type: "checkbox", id: "rr-ham", checked: true });
	const trunks = (m.w2systems ?? []).map((s, i) => [s, i]).filter(([s]) => TRUNK[s.proto] && s.trunk);
	const trunkSel = h("select", {}, h("option", { value: "-1" }, t("editor.rr.tg_contacts_only")),
		...trunks.map(([s, i]) => h("option", { value: String(i) }, s.name)));
	const tgRow = h("div", { class: "form-row", hidden: true }, h("label", {}, t("editor.rr.tg_system")), trunkSel);
	// W2WFP (w2wfp.md 28): a system's talkgroups as its own contacts only, no channels
	const tgCh = h("input", { type: "checkbox", id: "rr-tgch", checked: true });
	const tgChRow = h("div", { class: "form-row", hidden: true }, h("label", { for: tgCh.id }, tgCh, " ", t("editor.rr.tg_channels")));
	const showTgCh = () => (tgChRow.hidden = tgRow.hidden || trunkSel.value === "-1");
	// Until the user picks a system, the dialog picks the one the talkgroups most likely belong to (pickTrunk): a
	// talkgroup CSV that lands in Conventional is not what its uploader meant
	let trunkPicked = false;
	trunkSel.addEventListener("change", () => {
		trunkPicked = true;
		showTgCh();
	});
	const tgNone = h("p", { class: "small muted", hidden: true }, t("editor.rr.tg_none"));
	const skipEnc = h("input", { type: "checkbox", id: "rr-enc", checked: true });
	const encRow = h("div", { class: "form-row", hidden: true }, h("label", { for: skipEnc.id }, skipEnc, " ", t("editor.rr.skip_encrypted")));
	const zoneRow = h("div", { class: "form-row" }, h("label", {}, t("editor.rr.zone")), zoneIn);
	const hamRow = h("div", { class: "form-row" }, h("label", { for: hamTx.id }, hamTx, " ", t("editor.rr.ham_tx")));
	// A TMR brand page this radio doesn't follow (Hytera XPT, unknown brand): its sites' carriers are DMR channels it
	// hears, so they can come in as those. Capacity Plus and Connect Plus are followed now.
	const freqCh = h("input", { type: "checkbox", id: "rr-freqs", checked: true });
	const freqRow = h("div", { class: "form-row", hidden: true }, h("label", { for: freqCh.id }, freqCh, " ", t("editor.rr.freqs")));
	const preview = h("p", { class: "small" });
	const sysBox = h("div", { class: "w2-rr-sys", hidden: true });
	// A system page's categories, each with a checkbox (w2wfp.md 43): a big system (a region's eight counties, 800
	// talkgroups) is more than the settings area holds, and most people want their own county's. Kept by the page's
	// text, so retyping elsewhere in the dialog doesn't lose the choice
	const catBox = h("div", { class: "w2-rr-cats", hidden: true });
	let cats = null, catsFor = "";
	let parsed = null, system = null, sheet = null, wasSystem = false;
	// The system page with only the categories ticked
	const picked = (sp) => (!sp.talkgroups || !cats ? sp :
		{ ...sp, talkgroups: { ...sp.talkgroups, sections: sp.talkgroups.sections.filter((s, i) => cats[i]?.checked !== false) } });
	const showCats = (sp) => {
		const secs = sp.talkgroups?.sections ?? [];
		catBox.hidden = secs.length < 2;
		if (catBox.hidden) {
			cats = null;
			return;
		}
		if (catsFor !== area.value) {
			catsFor = area.value;
			cats = secs.map((s, i) => h("input", { type: "checkbox", id: `rr-cat-${i}`, checked: true }));
			cats.forEach((c) => c.addEventListener("change", () => showSystem(system)));
		}
		const heard = (s) => previewRr({ ...sp.talkgroups, sections: [s] },
			{ skipDeprecated: skipDep.checked, skipEncrypted: skipEnc.checked, skipPhase2: !PHASE2_RX && sp.proto === "p25" }).rows;
		const all = (on) => () => {
			cats.forEach((c) => (c.checked = on));
			showSystem(system);
		};
		catBox.replaceChildren(
			h("p", { class: "small" }, h("strong", {}, t("editor.rr.cats.title")), " ",
				h("button", { type: "button", class: "linkish", onclick: all(true) }, t("editor.rr.cats.all")), " · ",
				h("button", { type: "button", class: "linkish", onclick: all(false) }, t("editor.rr.cats.none"))),
			h("div", { class: "w2-rr-cat-list" }, ...secs.map((s, i) => h("label", { for: cats[i].id, class: "small" }, cats[i], " ",
				`${s.name || "—"} (${heard(s)})`))),
		);
	};
	// A problem of the codeplug, as a string that tells two of them apart: what an import must not add any of
	const problemKey = (p) => `${p.table}|${p.field}|${p.code}|${p.item?.name ?? p.item?.number ?? ""}|${JSON.stringify(p.params ?? {})}`;
	const hex = (v, n) => (v == null ? t("editor.rr.sys.any") : v.toString(16).toUpperCase().padStart(n, "0"));
	// A system page: what it found, and what the radio can't do with it
	const showSystem = (whole) => {
		showCats(whole);
		const sp = picked(whole);
		const p = previewRrSystem(sp, { skipDeprecated: skipDep.checked, skipEncrypted: skipEnc.checked });
		const line = (key, params, cls = "small") => h("p", { class: cls }, t(key, params));
		const warn = (key, params) => line(key, params, "small notice");
		const nac = sp.nacs > 1 ? t("editor.rr.sys.nac_sites", { n: sp.nacs }) : hex(sp.ccNac, 3);
		const dmr = sp.proto === "dmrt", cp = sp.proto === "capplus";
		sysBox.replaceChildren(
			h("p", { class: "small" }, h("strong", {}, sp.name || "—"), sp.type ? ` · ${sp.type}` : ""),
			dmr ? line("editor.rr.sys.dmr_identity", { cc: sp.colorCode == null ? t("editor.rr.sys.any") : sp.colorCode })
				: cp ? line("editor.rr.sys.cp_identity", { reps: p.repeaters, max: CP_REPS })
					: sp.proto === "dmr" ? line("editor.rr.sys.brand_identity", { type: sp.type })
						: line("editor.rr.sys.identity", { wacn: hex(sp.wacn, 5), sysid: hex(sp.sysid, 3), nac }),
			line("editor.rr.sys.sites", p),
			...(p.t3 ? [line("editor.rr.sys.t3_limits", { max: T3_CTRL, chans: T3_CHANS })] : []),
			...(p.t3 && p.noLcn ? [line("editor.rr.sys.t3_lcn", { n: p.noLcn })] : []),
			line("editor.rr.sys.talkgroups", p),
			...(p.unmarked ? [warn("editor.rr.sys.unmarked", { n: p.unmarked })] : []),
			...(!p.sites ? [warn("editor.rr.sys.no_sites")] : []),
			...(!p.fits ? [warn(cats ? "editor.rr.sys.too_big_cats" : "editor.rr.sys.too_big")] : []),
			// What the radio can hear is the talkgroups' own mode (D FDMA, T TDMA), not the page's System Type
			...(p.phase2 ? [warn("editor.rr.sys.phase2", { n: p.phase2 })] : []),
			...(!p.phase2 && sp.phase2 && p.talkgroups ? [warn("editor.rr.sys.phase2_fdma", { n: p.talkgroups })] : []),
			...(!p.phase2 && sp.phase2 && !p.talkgroups ? [line("editor.rr.sys.phase2_label", {}, "small notice")] : []),
			...(dmr ? [line("editor.rr.sys.dmr_learn")] : []),
			...(p.capmax ? [line("editor.rr.sys.capmax_beta")] : []),
			...(cp ? [line("editor.rr.sys.cp_follow", { tgs: CP_TGS })] : []),
			...(cp && p.sites > 1 ? [line("editor.rr.sys.cp_sites", { n: Math.min(p.sites, 8), max: 8 })] : []),
			...(cp && p.repsLeft ? [warn("editor.rr.sys.cp_reps_left", { n: p.repsLeft })] : []),
			...(p.encrypted ? [line(skipEnc.checked ? "editor.rr.sys.encrypted_skip" : "editor.rr.sys.encrypted", { n: p.encrypted })] : []),
			...(p.partial ? [line("editor.rr.sys.partial", { n: p.partial })] : []),
			line("editor.rr.sys.listen", {}, "small muted"),
		);
	};
	const update = () => {
		parsed = system = sheet = null;
		tgRow.hidden = encRow.hidden = sysBox.hidden = tgNone.hidden = catBox.hidden = true;
		zoneRow.hidden = hamRow.hidden = false;
		if (!area.value.trim()) {
			preview.textContent = t("editor.rr.nothing");
			preview.className = "small muted";
			return;
		}
		// A spreadsheet with the editor's own channel or contact columns (w2wfp.md 17.2): first, since its Name and
		// Talkgroup columns would read as a RadioReference talkgroup table
		sheet = parseSheet(area.value);
		if (sheet) {
			hamRow.hidden = true;
			if (wasSystem) {
				perSection.checked = true;
				wasSystem = false;
			}
			preview.textContent = t(`editor.rr.found_sheet_${sheet.table}`, { n: sheet.rows });
			preview.className = "small";
			return;
		}
		const sp = parseRrSystem(area.value);
		if (sp) {
			zoneRow.hidden = hamRow.hidden = true;
			// A whole system page's talkgroups go into one zone named for the system, not one zone per category: a
			// county page's 40-odd categories would otherwise fill the radio with two-channel zones. The checkbox
			// still offers the per-category split
			if (!wasSystem) perSection.checked = false;
			wasSystem = true;
			// the TMR brands this radio can't follow (Connect Plus, XPT): their carriers alone can come in
			const brand = sp.proto === "dmr" || sp.proto === "other";
			const carriers = brand && sp.sites.some((s) => s.freqs.length);
			freqRow.hidden = !carriers;
			if (brand && !carriers) {
				preview.textContent = t(`editor.rr.err.trunk_${sp.proto}`, { type: sp.type });
				preview.className = "small ed-err";
				return;
			}
			system = sp;
			preview.textContent = t(sp.proto === "dmrt" ? (sp.capmax ? "editor.rr.sys.found_capmax" : "editor.rr.sys.found_dmr") : sp.proto === "capplus" ? "editor.rr.sys.found_capplus" : sp.proto === "cnplus" ? "editor.rr.sys.found_cnplus"
				: carriers ? "editor.rr.sys.found_brand" : "editor.rr.sys.found");
			preview.className = "small";
			encRow.hidden = sysBox.hidden = false;
			showSystem(sp);
			return;
		}
		try {
			parsed = parseRr(area.value);
			if (wasSystem) {
				perSection.checked = true;
				wasSystem = false;
			}
			tgRow.hidden = encRow.hidden = parsed.kind !== "tg";
			if (parsed.kind === "tg" && !trunkPicked) trunkSel.value = String(pickTrunk(m, zoneIn.value));
			// a P25 system's TDMA talkgroups aren't imported: the preview leaves them out, as the import does
			const tr = parsed.kind === "tg" ? m.w2systems[Number(trunkSel.value)] : null;
			const p = previewRr(parsed, { skipDeprecated: skipDep.checked, skipEncrypted: skipEnc.checked, phase2: tr?.proto === "p25t", skipPhase2: !PHASE2_RX && tr?.proto === "p25t" });
			if (parsed.kind === "tg") tgNone.hidden = trunks.length > 0;
			showTgCh();
			preview.textContent = t(parsed.kind === "tg" ? "editor.rr.found_tg" : "editor.rr.found",
				{ ...p, phase2: p.phase2 ? t("editor.rr.found_phase2", { n: p.phase2 }) : "" }) +
				(parsed.kind === "conv" ? " " + parsed.sections.map((s) => s.name || zoneIn.value).filter((x, i, a) => a.indexOf(x) === i).join(", ") : "");
			preview.className = "small";
		} catch (e) {
			if (!(e instanceof RrError)) throw e;
			preview.textContent = t("editor.rr.err.not_rr");
			preview.className = "small ed-err";
		}
	};
	area.addEventListener("input", update);
	skipDep.addEventListener("change", update);
	skipEnc.addEventListener("change", update);
	zoneIn.addEventListener("input", update);
	file.addEventListener("change", async () => {
		const f = file.files?.[0];
		if (!f) return;
		area.value = await f.text();
		if (zoneIn.value === "RadioReference") zoneIn.value = f.name.replace(/\.[^.]*$/, "").slice(0, 16);
		update();
	});
	update();
	const check = (el, key) => h("div", { class: "form-row" }, h("label", { for: el.id }, el, " ", t(key)));
	const body = [
		h("p", { class: "small muted" }, t("editor.rr.help")),
		area,
		h("div", { class: "form-row" }, h("label", {}, t("editor.rr.or_file")), file),
		preview,
		sysBox,
		catBox,
		h("div", { class: "form-grid" },
			zoneRow,
			check(perSection, "editor.rr.per_section"), check(skipDep, "editor.rr.skip_deprecated"), hamRow, encRow, freqRow,
			tgRow, tgChRow, tgNone),
		h("p", { class: "small muted" }, t("editor.rr.tx_note")),
	];
	api.dialog(t("editor.rr.title"), body, t("editor.rr.import"), (close) => {
		update();
		if (!parsed && !system && !sheet) return;
		let result = null, error = null;
		// All of it or none of it: an import that can't make a codeplug the radio will take (a zone too long for the
		// codeplug's records, a list past its limit) or that hits an importer bug leaves the editor exactly as it was,
		// never a half-imported codeplug
		const errorsOf = () => validate(api.model).filter((x) => x.level === "error");
		const before = new Set(errorsOf().map(problemKey));
		api.change(t("editor.rr.undo"), () => {
			try {
				result = sheet
					? importSheet(api.model, sheet, { zones: perSection.checked, zoneName: zoneIn.value.trim() || "Spreadsheet" })
					: system
					? importRrSystem(api.model, picked(system), {
						skipDeprecated: skipDep.checked, skipEncrypted: skipEnc.checked, zones: perSection.checked, frequencies: freqCh.checked,
					})
					: importRr(api.model, parsed, {
						skipDeprecated: skipDep.checked, hamTx: hamTx.checked, zones: perSection.checked, skipEncrypted: skipEnc.checked,
						zoneName: zoneIn.value.trim() || "RadioReference", trunk: Number(trunkSel.value), tgChannels: tgCh.checked,
					});
			} catch (e) {
				error = e instanceof RrError ? e : new RrError("failed", { message: String(e?.message ?? e) });
				return false;
			}
			const added = errorsOf().filter((x) => !before.has(problemKey(x)));
			if (added.length) {
				// The first of them, named, so the message says what the radio would refuse rather than only that it would
				const first = added[0];
				const what = t(`editor.problem.${first.code}`, { ...first.params, field: first.field ? t(`editor.field.${first.field}`) : "" });
				error = new RrError("unsafe", { n: added.length, first: (first.item?.name ? `${first.item.name}: ` : "") + what });
				return false;
			}
		});
		if (error) {
			// Why every row went (the notes), not just that none did
			const notes = (error.params?.notes ?? []).map((x) => t(`editor.rr.note.${x.code}`, { n: x.n })).join(" ");
			preview.textContent = t(`editor.rr.err.${error.code}`, { ...(error.params ?? {}), type: system?.type ?? "" }) + (notes ? " " + notes : "");
			preview.className = "small ed-err";
			return;
		}
		close();
		const notes = result.notes.map((x) => t(`editor.rr.note.${x.code}`, { n: x.n })).join(" ");
		const warn = result.notes.some((x) => x.code !== "updated");
		api.say(t(system ? "editor.rr.imported_sys" : "editor.rr.imported", result.counts) + (notes ? " " + notes : ""), warn ? "warn" : "ok");
	});
}

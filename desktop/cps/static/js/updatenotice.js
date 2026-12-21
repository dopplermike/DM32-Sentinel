// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The page's update notice (docs/spec/w2wfp.md 6): reads the desktop program's /api/update-check result and shows a
// quiet notice with the new version and the release page. The flasher and editor report the radio's firmware version
// here when they read it, so the notice can name the CPS, the firmware on the radio, or both. A missing endpoint
// (static pages, tests) or an offline check just shows nothing.

import { page } from "./i18n.js";

const DISMISSED = "rfoundry-update-dismissed";
let active = null;

// What the radio reported, in the shape the check compares: its VERSION release= name when it has one, else its commit
// and commit time
export function radioVersionFromProbe(probe) {
	if (!probe || typeof probe !== "object") return null;
	const v = probe.version && typeof probe.version === "object" ? probe.version : {};
	const version = typeof v.release === "string" && v.release.trim() ? v.release.trim() : null;
	const git = typeof probe.git === "string" && probe.git.trim() ? probe.git.trim() : null;
	const gitTime = Number(v.git_time) > 0 ? Number(v.git_time) : null;
	return version || git ? { version, git, gitTime } : null;
}

// The text key and placeholders for a check result, or null when nothing is out of date
export function noticeModel(result) {
	if (!result || !result.url || !["cps", "firmware", "both"].includes(result.kind)) return null;
	const kind = result.kind;
	const cps = result.cps?.current || "";
	const firmware = result.firmware?.version || result.firmware?.git || "?";
	const key = `update.notice_${kind}`;
	const params = kind === "cps" ? { version: result.latest, current: cps }
		: kind === "firmware" ? { version: result.latest, current: firmware }
			: { version: result.latest, cps, firmware };
	return { kind, key, params, url: result.url, version: result.latest };
}

function isDismissed(version) {
	try {
		return !!version && globalThis.localStorage?.getItem(DISMISSED) === version;
	} catch {
		return false;
	}
}

function rememberDismissed(version) {
	try {
		if (version) globalThis.localStorage?.setItem(DISMISSED, version);
	} catch { /* not remembered: the notice shows again on the next page */ }
}

function removeNotice(doc) {
	doc.querySelector(".update-notice-wrap")?.remove();
}

function applyNotice(doc, model) {
	if (!doc?.querySelector) return;
	if (isDismissed(model.version)) {
		removeNotice(doc);
		return;
	}
	const t = page.t;
	const wrap = doc.createElement("div");
	wrap.className = "wrap section update-notice-wrap";
	const box = doc.createElement("div");
	box.className = "notice info update-notice";
	box.setAttribute("role", "status");
	const text = doc.createElement("p");
	text.textContent = t(model.key, model.params);
	const actions = doc.createElement("div");
	actions.className = "actions";
	const link = doc.createElement("a");
	link.className = "btn";
	link.href = model.url;
	link.target = "_blank";
	link.rel = "noopener";
	link.textContent = t("update.release_page");
	const dismiss = doc.createElement("button");
	dismiss.type = "button";
	dismiss.className = "btn btn-quiet";
	dismiss.textContent = t("update.dismiss");
	dismiss.addEventListener("click", () => {
		rememberDismissed(model.version);
		wrap.remove();
	});
	actions.append(link, dismiss);
	box.append(text, actions);
	wrap.append(box);
	const existing = doc.querySelector(".update-notice-wrap");
	if (existing) existing.replaceWith(wrap);
	else doc.querySelector("main#main")?.prepend(wrap);
}

async function checkAndShow(doc, fetchFn, firmware) {
	try {
		const q = new URLSearchParams();
		if (firmware) {
			q.set("radio", "1");
			if (firmware.version) q.set("firmware", firmware.version);
			if (firmware.git) q.set("git", firmware.git);
			if (firmware.gitTime) q.set("gitTime", String(firmware.gitTime));
		}
		const r = await fetchFn(`/api/update-check${q.toString() ? "?" + q : ""}`, { cache: "no-store", headers: { Accept: "application/json" } });
		if (!r?.ok) return;
		const data = await r.json();
		const model = noticeModel(data?.update);
		if (model) applyNotice(doc, model);
		else removeNotice(doc);
	} catch { /* offline or not the desktop program: no notice */ }
}

export function initUpdateNotice(doc = globalThis.document, fetchFn = globalThis.fetch) {
	if (!doc?.querySelector || typeof fetchFn !== "function") return;
	active = { doc, fetchFn };
	checkAndShow(doc, fetchFn, null);
}

// Called by the flasher and editor when a radio's VERSION reply is read. Fire and forget: it never touches the flash.
export function reportRadioFirmware(probe) {
	const firmware = radioVersionFromProbe(probe);
	if (!firmware) return;
	if (!active) {
		const doc = globalThis.document, fetchFn = globalThis.fetch;
		if (!doc?.querySelector || typeof fetchFn !== "function") return;
		active = { doc, fetchFn };
	}
	checkAndShow(active.doc, active.fetchFn, firmware);
}

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The low-key thank-you after a successful firmware flash (docs/spec/w2wfp.md 6). The donation link lives in one
// place here; an empty string hides the coffee button and leaves only the thank-you line. The state transitions keep
// the reminder from appearing before or during a write, after a failed write, or more than once per flash.

import { h, t, button } from "./dom.js";

export const DONATE_URL = "https://ko-fi.com/w2wfp";

export function donateHref(url = DONATE_URL) {
	if (typeof url !== "string" || !url.trim()) return null;
	try {
		const u = new URL(url.trim());
		return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
	} catch {
		return null;
	}
}

export const THANKS_NONE = "none";
export const THANKS_PENDING = "pending";
export const THANKS_READY = "ready";
export const THANKS_SHOWN = "shown";

// A firmware flash starts: only install and update arm the reminder. A backup leaves it alone.
export function thanksStarted(state, task) {
	return task === "install" || task === "update" ? THANKS_PENDING : state;
}

// The flash ended: a successful firmware write arms the reminder; a failure clears it.
export function thanksFinished(state, error) {
	if (state !== THANKS_PENDING) return state;
	return error ? THANKS_NONE : THANKS_READY;
}

// The done view asks for the reminder at most once: ready -> shown and show it, otherwise nothing.
export function thanksTake(state) {
	return state === THANKS_READY ? [THANKS_SHOWN, true] : [state, false];
}

export function thanksModel(url = DONATE_URL) {
	const href = donateHref(url);
	return { href, textKey: "flash.thanks.text", linkKey: href ? "flash.thanks.coffee" : null, dismissKey: "flash.thanks.dismiss" };
}

export function thanksNotice(model = thanksModel()) {
	const note = h("div", { class: "notice thanks-note", role: "note" },
		h("p", {}, t(model.textKey)),
		h("div", { class: "actions" },
			model.linkKey ? h("a", { class: "btn", href: model.href, target: "_blank", rel: "noopener" }, t(model.linkKey)) : null,
			button(t(model.dismissKey), () => note.closest?.(".thanks-note")?.remove(), { quiet: true })));
	return note;
}

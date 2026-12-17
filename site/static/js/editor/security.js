// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP: the Security tab (docs/spec/codeplug-lock.md 7): the codeplug password, set, changed or removed on the
// connected radio, and the wipe that erases everything on it. The same in the P and E lines. Nothing here keeps the
// password.

// CP_LOCK_* results (debuglink.md 3.35): 0 ok, 1 wrong, 2 wait, 3 bad length, 4 failed, 5 busy converting
const result = (t, r) => [t("editor.lock.set_ok"), t("editor.lock.wrong"), t("editor.lock.wait", { s: 30 }), t("editor.lock.bad_len"),
	t("editor.lock.failed"), t("editor.lock.busy")][r] ?? String(r);

// What the radio said when last asked (null: not asked since the program started)
let status = null;

export function securityTab(ctx) {
	const { t, h, button, api } = ctx;
	const a = h("input", { type: "password", autocomplete: "new-password", maxlength: 32, size: 20 });
	const b = h("input", { type: "password", autocomplete: "new-password", maxlength: 32, size: 20 });
	// What the password guards (codeplug-lock.md 3): reading the codeplug, writing it, or both. Either way the radio's
	// memory, firmware updates and the network controls need it
	const guard = h("select", {}, ...[[3, t("editor.lock.guard_both")], [1, t("editor.lock.guard_read")], [2, t("editor.lock.guard_write")]]
		.map(([v, l]) => h("option", { value: String(v) }, l)));
	if (status?.mode) guard.value = String(status.mode);
	const set = () => {
		if (a.value !== b.value) return api.say(t("editor.lock.mismatch"), "bad");
		if (a.value.length < 4 || a.value.length > 32) return api.say(t("editor.lock.bad_len"), "bad");
		const pw = a.value, mode = Number(guard.value);
		a.value = b.value = "";
		api.lockLink(async (link) => {
			const r = await link.lockSet(pw, mode);
			if (r !== 0) throw new Error(result(t, r));
			status = (await link.lockStatus().catch(() => null)) ?? { set: true, busy: true, mode };
		}, t("editor.lock.set_ok"));
	};
	const shown = status == null ? t("editor.sec.status_unknown")
		: status.busy ? t("editor.lock.converting", { p: status.progress ?? 0 })
			: status.set ? `${t("editor.sec.status_set")} ${t(`editor.lock.guarding${status.mode ?? 3}`)}` : t("editor.sec.status_none");
	return h("div", { class: "w2-sec" },
		h("section", { class: "w2-enc-lock" },
			h("h3", {}, t("editor.lock.section")),
			h("p", { class: "small muted" }, t("editor.lock.help")),
			h("p", {}, h("strong", {}, shown), " ", button(t("editor.sec.check"), () => api.lockLink(async (link) => {
				const st = await link.lockStatus();
				if (!st) throw new Error(t("editor.sec.not_in_firmware"));
				status = st;
			}), { quiet: true })),
			h("div", { class: "form-row" }, h("label", {}, t("editor.lock.new")), a),
			h("div", { class: "form-row" }, h("label", {}, t("editor.lock.again")), b),
			h("div", { class: "form-row" }, h("label", {}, t("editor.lock.guard")), guard),
			h("div", { class: "w2-btns" },
				button(t("editor.lock.set"), set),
				button(t("editor.lock.remove"), () => api.lockLink(async (link) => {
					const r = await link.lockRemove();
					if (r !== 0) throw new Error(result(t, r));
					status = { set: false, busy: true };
				}, t("editor.lock.removed")), { quiet: true, danger: true }))),
		// The wipe: the same one a forgotten password leads to, asked for on purpose. Connecting to a locked radio asks
		// for the password first, and offers this there
		h("section", { class: "w2-sec-reset" },
			h("h3", {}, t("editor.sec.reset_section")),
			h("p", { class: "small muted" }, t("editor.sec.reset_help")),
			h("div", { class: "w2-btns" },
				button(t("editor.lock.wipe"), () => api.confirmDialog(t("editor.lock.wipe_ask"), t("editor.lock.wipe"), () => api.lockLink(async (link) => {
					await link.lockWipe();
					status = null;
				}, t("editor.lock.wiped"))), { danger: true }))));
}

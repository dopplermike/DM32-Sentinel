// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP: the codeplug password in the CPS (docs/spec/codeplug-lock.md 7): the link's CPLOCK requests
// (debuglink.md 3.35), the Security tab, and every string the editor and the update page use for it in every catalog
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Link } from "../static/js/flasher/link.js";

test("codeplug password: the link's CPLOCK requests, debuglink.md 3.35", async () => {
	const sent = [];
	const link = Object.create(Link.prototype);
	link.request = async (cmd, payload) => {
		sent.push([cmd, [...payload]]);
		if (payload[0] === 1) return new Uint8Array([1, 1, 30, 1, 42]);
		return new Uint8Array([0]);
	};
	// A 2.3.0 radio sends no mode: both guarded
	assert.deepEqual(await link.lockStatus(), { set: true, locked: true, wait: 30, busy: true, progress: 42, mode: 3 });
	assert.equal(await link.lockUnlock("Fire1234"), 0);
	assert.deepEqual(sent.at(-1), [0x72, [2, 8, ...new TextEncoder().encode("Fire1234")]]);
	assert.equal(await link.lockSet("abcd"), 0);
	assert.deepEqual(sent.at(-1)[1], [3, 4, ...new TextEncoder().encode("abcd"), 3]);	// both, unless asked
	assert.equal(await link.lockSet("abcd", 2), 0);
	assert.deepEqual(sent.at(-1)[1].at(-1), 2);
	assert.equal(await link.lockRemove(), 0);
	await link.lockWipe();
	assert.deepEqual(sent.slice(-2).map((x) => x[1]), [[4], [5]]);
	// W2WFP: the guard mode, the sixth byte; none set reads 0
	link.request = async () => new Uint8Array([1, 1, 0, 0, 0, 2]);
	assert.equal((await link.lockStatus()).mode, 2);
	link.request = async () => new Uint8Array([0, 0, 0, 0, 0, 0]);
	assert.equal((await link.lockStatus()).mode, 0);
	// Firmware without it: null, not an error
	link.request = async () => { throw Object.assign(new (await import("../static/js/flasher/link.js")).LinkError("x"), { status: 1 }); };
	assert.equal(await link.lockStatus(), null);
});

test("Security tab: the password, its state and the wipe", async () => {
	const { securityTab } = await import("../static/js/editor/security.js");
	const words = [];
	const h = (tag, attrs, ...kids) => ({ tag, attrs, kids: kids.flat() });
	const button = (label, fn, opts = {}) => {
		words.push(label);
		return { tag: "button", label, fn, opts };
	};
	const t = (k) => {
		words.push(k);
		return k;
	};
	const calls = [];
	const api = { say: () => {}, lockLink: (fn) => calls.push(fn), confirmDialog: (msg, ok, fn) => fn() };
	securityTab({ t, h, button, api });
	for (const k of ["editor.lock.section", "editor.lock.set", "editor.lock.remove", "editor.sec.check", "editor.sec.reset_section",
		"editor.lock.wipe", "editor.sec.status_unknown", "editor.lock.guard", "editor.lock.guard_read", "editor.lock.guard_write"]) assert.ok(words.includes(k), k);
});

test("codeplug password: every string in every catalog", () => {
	const used = new Set();
	for (const f of ["../static/js/editor/security.js", "../static/js/editor/app.js", "../static/js/flasher/c7000ui.js"]) {
		const src = readFileSync(new URL(f, import.meta.url), "utf8");
		for (const m of src.matchAll(/t\("((?:editor\.(?:lock|sec)|flash\.c7\.lock)\.[a-z_]+)"/g)) used.add(m[1]);
	}
	used.add("editor.tab.w2sec");
	used.add("editor.radio_err.locked");
	for (const k of ["guarding1", "guarding2", "guarding3", "without_read"]) used.add(`editor.lock.${k}`);	// built names
	assert.ok(used.size > 20);
	for (const lang of ["en", "es", "it", "zh"]) {
		const cat = JSON.parse(readFileSync(new URL(`../i18n/${lang}.json`, import.meta.url), "utf8"));
		for (const k of used) assert.ok(typeof cat[k] === "string" && cat[k].length > 0, `${lang}: ${k}`);
	}
});

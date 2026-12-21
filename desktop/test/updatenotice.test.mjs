// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The page's update notice helpers (desktop/cps/static/js/updatenotice.js): what a probe reports as the radio's
// firmware version, and the notice wording for the CPS, the firmware or both. Run with desktop/test/run.sh.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { initUpdateNotice, noticeModel, radioVersionFromProbe } from "../cps/static/js/updatenotice.js";

const en = JSON.parse(readFileSync(new URL("../cps/i18n/en.json", import.meta.url), "utf8"));
const URL_PAGE = "https://github.com/w2wfp/radioworks/releases/tag/P2.4.0";

test("the radio's readable version: release name when present, else commit and commit time", () => {
	assert.equal(radioVersionFromProbe(null), null);
	assert.equal(radioVersionFromProbe({}), null);
	assert.deepEqual(radioVersionFromProbe({ git: "0231e84b", version: { release: "P2.4.0", git_time: "1794900000", git: "0231e84b" } }),
		{ version: "P2.4.0", git: "0231e84b", gitTime: 1794900000 });
	assert.deepEqual(radioVersionFromProbe({ git: "0231e84b", version: { git_time: "1794900000" } }),
		{ version: null, git: "0231e84b", gitTime: 1794900000 });
	assert.deepEqual(radioVersionFromProbe({ git: "0231e84b", version: {} }), { version: null, git: "0231e84b", gitTime: null });
	assert.equal(radioVersionFromProbe({ version: { release: "" } }), null);
});

test("the notice names the new version and which thing is out of date", () => {
	const base = { latest: "P2.4.0", url: URL_PAGE, cps: { current: "2.3.0", latest: "P2.4.0", update: true }, firmware: null };
	const cps = noticeModel({ ...base, kind: "cps" });
	assert.deepEqual(cps, { kind: "cps", key: "update.notice_cps", params: { version: "P2.4.0", current: "2.3.0" }, url: URL_PAGE, version: "P2.4.0" });
	const fw = noticeModel({ ...base, kind: "firmware", cps: { ...base.cps, current: "2.4.0", update: false },
		firmware: { version: "P2.2.1", latest: "P2.4.0", update: true } });
	assert.deepEqual(fw.params, { version: "P2.4.0", current: "P2.2.1" });
	// a radio that reported only its commit shows that
	const git = noticeModel({ ...base, kind: "firmware", firmware: { version: null, git: "aaaa111b", update: true } });
	assert.equal(git.params.current, "aaaa111b");
	const both = noticeModel({ ...base, kind: "both", firmware: { version: "P2.2.1", update: true } });
	assert.deepEqual(both, { kind: "both", key: "update.notice_both",
		params: { version: "P2.4.0", cps: "2.3.0", firmware: "P2.2.1" }, url: URL_PAGE, version: "P2.4.0" });
	assert.equal(noticeModel({ ...base, kind: null }), null);
	assert.equal(noticeModel({ ...base, kind: "cps", url: "" }), null);
	assert.equal(noticeModel(null), null);
	// every key the notice can show exists in the English catalog
	for (const k of ["update.notice_cps", "update.notice_firmware", "update.notice_both", "update.release_page", "update.dismiss"]) assert.equal(typeof en[k], "string", k);
});

// A small DOM stand-in: enough for applyNotice (classes, children, querySelector, click and remove).
function fakeDom() {
	class El {
		constructor(tag, id = "") { this.tag = tag; this.id = id; this.children = []; this.parent = null; this.attrs = {}; this.className = ""; this._text = ""; this.listeners = {}; }
		set textContent(v) { this._text = String(v); }
		get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
		setAttribute(k, v) { this.attrs[k] = String(v); }
		getAttribute(k) { return this.attrs[k]; }
		addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
		append(...ns) { for (const n of ns) { if (n == null) continue; n.parent = this; this.children.push(n); } }
		prepend(...ns) { for (const n of ns.reverse()) { if (n == null) continue; n.parent = this; this.children.unshift(n); } }
		remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
		replaceWith(n) { if (!this.parent) return; const i = this.parent.children.indexOf(this); n.parent = this.parent; this.parent.children[i] = n; }
		replaceChildren(...ns) { this.children = []; this.append(...ns); }
		hasClass(c) { return this.className.split(/\s+/).includes(c); }
		querySelector(sel) {
			if (sel === "main#main") return this.tag === "main" && this.id === "main" ? this : this.walk((e) => e.tag === "main" && e.id === "main");
			if (sel.startsWith(".")) return this.walk((e) => e.hasClass(sel.slice(1)));
			return null;
		}
		closest(sel) { for (let e = this; e; e = e.parent) if (e.tag === "main") return e; return null; }
		walk(fn) { for (const c of this.children) { if (fn(c)) return c; const hit = c.walk(fn); if (hit) return hit; } return null; }
	}
	const root = new El("body");
	const main = new El("main", "main");
	root.append(main);
	const doc = { documentElement: { lang: "en" }, createElement: (tag) => new El(tag), querySelector: (sel) => root.querySelector(sel) };
	return { doc, root, main, El };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function withStorage(value, fn) {
	const had = Object.prototype.hasOwnProperty.call(globalThis, "localStorage");
	const old = globalThis.localStorage;
	const store = value === null ? null : { getItem: () => value, setItem: () => {} };
	try {
		if (store === null) delete globalThis.localStorage; else globalThis.localStorage = store;
		await fn();
	} finally {
		if (had) globalThis.localStorage = old; else delete globalThis.localStorage;
	}
}

test("the notice inserts at the top of main, links the release page and dismisses quietly", async () => {
	await withStorage(null, async () => {
		const { doc, main, El } = fakeDom();
		const result = { kind: "cps", latest: "P9.9.9", url: URL_PAGE, cps: { current: "2.4.0", latest: "P9.9.9" }, firmware: null };
		initUpdateNotice(doc, async (url) => {
			assert.equal(url, "/api/update-check");
			return { ok: true, json: async () => ({ update: result }) };
		});
		await tick();
		const wrap = doc.querySelector(".update-notice-wrap");
		assert.ok(wrap);
		assert.equal(main.children[0], wrap);
		const box = wrap.querySelector(".update-notice");
		assert.equal(box.getAttribute("role"), "status");
		const link = box.walk((e) => e.tag === "a");
		assert.equal(link.href, URL_PAGE);
		assert.equal(link.target, "_blank");
		assert.equal(link.rel, "noopener");
		const dismiss = box.walk((e) => e.tag === "button");
		assert.ok(dismiss);
		dismiss.listeners.click[0]();
		assert.equal(doc.querySelector(".update-notice-wrap"), null);
	});
});

test("a failed check, a current version or a dismissed version shows nothing and throws nothing", async () => {
	for (const fetchFn of [async () => { throw new Error("offline"); }, async () => ({ ok: false, status: 503 }),
		async () => ({ ok: true, json: async () => ({ update: null }) }),
		async () => ({ ok: true, json: async () => ({ update: { kind: "cps", latest: "P9.9.9", url: URL_PAGE, cps: { current: "2.4.0" } } }) })]) {
		await withStorage("P9.9.9", async () => {
			const { doc } = fakeDom();
			initUpdateNotice(doc, fetchFn);
			await tick();
			assert.equal(doc.querySelector(".update-notice-wrap"), null);
		});
	}
});

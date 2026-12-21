// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The post-flash thank-you (desktop/cps/static/js/flasher/donate.js): one configurable link, no button when it is
// empty, and the state machine that shows it at most once after a successful flash only. Run with desktop/test/run.sh.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { DONATE_URL, donateHref, thanksModel, thanksStarted, thanksFinished, thanksTake,
	THANKS_NONE, THANKS_PENDING, THANKS_READY, THANKS_SHOWN } from "../cps/static/js/flasher/donate.js";

test("the donation link is one HTTPS constant; empty or unsafe links leave no button", () => {
	assert.match(DONATE_URL, /^https:\/\//);
	assert.equal(donateHref(), DONATE_URL);
	assert.equal(donateHref("http://example.test/coffee"), "http://example.test/coffee");
	for (const bad of ["", "  ", "javascript:alert(1)", "file:///x", "not a url", null, 3]) assert.equal(donateHref(bad), null, String(bad));
	const withLink = thanksModel();
	assert.deepEqual([withLink.textKey, withLink.linkKey, withLink.dismissKey], ["flash.thanks.text", "flash.thanks.coffee", "flash.thanks.dismiss"]);
	assert.equal(withLink.href, DONATE_URL);
	const noLink = thanksModel("");
	assert.equal(noLink.linkKey, null);
	assert.equal(noLink.href, null);
	assert.equal(noLink.textKey, "flash.thanks.text");
	assert.equal(thanksModel("javascript:alert(1)").linkKey, null);
});

test("reminder state: never before or during a flash, never after a failure, at most once after success", () => {
	let s = THANKS_NONE;
	// a backup is not a firmware flash
	assert.equal(thanksStarted(s, "backup"), THANKS_NONE);
	assert.equal(thanksFinished(s, null), THANKS_NONE);
	assert.equal(thanksStarted(s, "restore"), THANKS_NONE);
	// install: pending while it writes, not shown
	s = thanksStarted(THANKS_SHOWN, "install");
	assert.equal(s, THANKS_PENDING);
	assert.deepEqual(thanksTake(s), [THANKS_PENDING, false]);
	// failure clears it
	assert.equal(thanksFinished(s, new Error("failed")), THANKS_NONE);
	assert.deepEqual(thanksTake(THANKS_NONE), [THANKS_NONE, false]);
	// success arms it once
	s = thanksStarted(THANKS_NONE, "update");
	s = thanksFinished(s, null);
	assert.equal(s, THANKS_READY);
	let shown;
	[s, shown] = thanksTake(s);
	assert.deepEqual([s, shown], [THANKS_SHOWN, true]);
	assert.deepEqual(thanksTake(s), [THANKS_SHOWN, false]);
	// a backup during/after a successful install doesn't consume or clear the thank-you
	assert.equal(thanksStarted(THANKS_READY, "backup"), THANKS_READY);
	assert.equal(thanksFinished(THANKS_READY, new Error("backup failed")), THANKS_READY);
	// the next flash can show it once again
	s = thanksStarted(THANKS_SHOWN, "install");
	assert.equal(s, THANKS_PENDING);
	s = thanksFinished(s, null);
	[s, shown] = thanksTake(s);
	assert.deepEqual([s, shown], [THANKS_SHOWN, true]);
});

test("the done views call takeThanks once; write views never show the reminder", () => {
	const read = (name) => readFileSync(new URL(`../cps/static/js/flasher/${name}`, import.meta.url), "utf8");
	const app = read("app.js");
	const done = app.slice(app.indexOf("function doneView()"), app.indexOf("// The original firmware's channels"));
	assert.match(done, /takeThanks\(\)/);
	assert.doesNotMatch(app.slice(app.indexOf("function writeView()"), app.indexOf("// The post-flash thank-you appears")), /takeThanks|thanksNotice/);
	assert.match(app, /S\.thanks = thanksStarted\(S\.thanks, what\?\.task\)/);
	assert.match(app, /S\.thanks = thanksFinished\(S\.thanks, error\)/);
	for (const name of ["c7000ui.js", "anytoneui.js"]) {
		const src = read(name);
		const start = src.indexOf("export function doneView()");
		assert.ok(start > 0, name);
		const end = src.indexOf("\n}\n", start);
		assert.match(src.slice(start, end), /ctx\.takeThanks\?\.\(\)/, name);
	}
});

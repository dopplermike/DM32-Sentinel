// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { sameOrigin, webLink, inside } = require("../guard.js");

const ORIGIN = "http://127.0.0.1:1234";

test("sameOrigin takes the program's own pages only", () => {
	assert.ok(sameOrigin(`${ORIGIN}/codeplug/index.html`, ORIGIN));
	assert.ok(sameOrigin(ORIGIN, ORIGIN));
	assert.ok(!sameOrigin("http://127.0.0.1:1234@evil.example/", ORIGIN));
	assert.ok(!sameOrigin("http://127.0.0.1:12345/", ORIGIN));
	assert.ok(!sameOrigin("http://127.0.0.1:1234.evil.example/", ORIGIN));
	assert.ok(!sameOrigin("https://127.0.0.1:1234/", ORIGIN));
	assert.ok(!sameOrigin("not a url", ORIGIN));
	assert.ok(!sameOrigin("about:blank", ORIGIN));
	assert.ok(!sameOrigin(`${ORIGIN}/`, ""));
});

test("webLink allows http and https only", () => {
	assert.ok(webLink("https://github.com/w2wfp/radioworks"));
	assert.ok(webLink("http://radioid.net/"));
	for (const u of ["file:///etc/passwd", "javascript:alert(1)", "smb://host/share", "ms-settings:", "x", ""]) {
		assert.ok(!webLink(u), u);
	}
});

test("inside rejects paths outside the root and its siblings", () => {
	const root = path.join(path.sep, "opt", "cps", "app");
	assert.ok(inside(root, root));
	assert.ok(inside(root, path.join(root, "codeplug", "index.html")));
	assert.ok(!inside(root, path.normalize(path.join(root, "..", "appx", "secret"))));
	assert.ok(!inside(root, root + "x"));
	assert.ok(!inside(root, path.normalize(path.join(root, "..", "main.js"))));
});

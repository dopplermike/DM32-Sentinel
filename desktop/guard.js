// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The program's checks on where a page may go and what it may open, kept apart from Electron so they can be tested
"use strict";
const path = require("node:path");

// A URL on the program's own server: compared by origin, so a look-alike such as http://127.0.0.1:1234@elsewhere or
// another port doesn't pass. A URL that doesn't parse doesn't either
function sameOrigin(url, origin) {
	try {
		return new URL(url).origin === origin;
	} catch {
		return false;
	}
}

// A link the system's browser may open: web pages only, never file:, a custom scheme or a program's handler
function webLink(url) {
	try {
		return ["http:", "https:"].includes(new URL(url).protocol);
	} catch {
		return false;
	}
}

// A normalized path is root itself or under it; a sibling such as root + "x" is not
function inside(root, file) {
	return file === root || file.startsWith(root + path.sep);
}

module.exports = { sameOrigin, webLink, inside };

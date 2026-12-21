// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The CPS program's small settings file (docs/spec/w2wfp.md 6), kept outside Electron so the load and save paths
// have host tests. A missing, unreadable or damaged file means the defaults: an update check setting never stops the
// program from starting.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const DEFAULTS = Object.freeze({ autoUpdateCheck: true });

function loadSettings(file) {
	try {
		const raw = JSON.parse(fs.readFileSync(file, "utf8"));
		return { ...DEFAULTS, autoUpdateCheck: raw?.autoUpdateCheck !== false };
	} catch {
		return { ...DEFAULTS };
	}
}

function saveSettings(file, settings) {
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, JSON.stringify({ ...DEFAULTS, ...settings }, null, 2) + "\n");
		return true;
	} catch {
		return false;
	}
}

module.exports = { DEFAULTS, loadSettings, saveSettings };

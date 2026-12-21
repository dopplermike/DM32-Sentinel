// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The desktop CPS update check (desktop/updater.js, desktop/settings.js): release parsing from GitHub, version compare
// against the CPS and the radio's firmware, and the quiet offline path. Run with desktop/test/run.sh, or:
// node --test desktop/test/

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { parseVersion, compareVersions, normalizeRelease, fetchLatestRelease, evaluateUpdate } = require("../updater.js");
const { loadSettings, saveSettings } = require("../settings.js");

const TAG = "P2.4.0";
const SHA = "390fc2a931eb16fe5241b5e2435b0f12fbe6354b";
const AT = 1794960000;
const releaseRaw = {
	tag_name: TAG, draft: false, prerelease: false,
	html_url: "https://github.com/w2wfp/radioworks/releases/tag/P2.4.0",
	published_at: "2026-12-19T02:17:04Z",
	assets: [{ name: "radioworks_dm32.bin" }, { name: "W2WFP-RadioWorks-CPS-Setup-2.4.0.exe" }],
};
const commitRaw = { sha: SHA, commit: { committer: { date: "2026-12-18T00:00:00Z" } } };
const rel = (over = {}) => ({ tag: TAG, version: TAG, url: `https://github.com/w2wfp/radioworks/releases/tag/${TAG}`,
	assets: ["radioworks_dm32.bin"], ...over, commit: over.commit === undefined ? { sha: SHA, time: AT } : over.commit });

test("version names: P, v and plain product versions; the older v calendar line sorts below P", () => {
	assert.deepEqual(parseVersion("P2.4.0").parts, [2, 4, 0]);
	assert.equal(parseVersion("P2.4.0").legacy, false);
	assert.equal(parseVersion("v26.11").legacy, true);
	assert.deepEqual(parseVersion("2.4"), { parts: [2, 4], legacy: false });
	assert.equal(parseVersion("P2.4.0-rc1"), null);
	assert.equal(parseVersion("main"), null);
	assert.equal(compareVersions("P2.4.0", "2.4.0"), 0);
	assert.equal(compareVersions("2.3.0", "P2.4.0"), -1);
	assert.equal(compareVersions("2.4.10", "2.4.9"), 1);
	assert.equal(compareVersions("v26.11", "P2.4.0"), -1);
	assert.equal(compareVersions("P2.4.0", "v26.11"), 1);
	assert.equal(compareVersions("main", "P2.4.0"), null);
});

test("release reply: tag, assets and canonical release page; drafts, pre-releases and bad tags are ignored", () => {
	const r = normalizeRelease(releaseRaw);
	assert.equal(r.tag, TAG);
	assert.deepEqual(r.assets, ["radioworks_dm32.bin", "W2WFP-RadioWorks-CPS-Setup-2.4.0.exe"]);
	assert.equal(r.url, "https://github.com/w2wfp/radioworks/releases/tag/P2.4.0");
	assert.equal(normalizeRelease({ ...releaseRaw, draft: true }), null);
	assert.equal(normalizeRelease({ ...releaseRaw, prerelease: true }), null);
	assert.equal(normalizeRelease({ ...releaseRaw, tag_name: "test-build" }), null);
	// a foreign or non-https link is replaced by the repository's own release page
	assert.equal(normalizeRelease({ ...releaseRaw, html_url: "javascript:alert(1)" }).url, `https://github.com/w2wfp/radioworks/releases/tag/${TAG}`);
	assert.equal(normalizeRelease({ ...releaseRaw, html_url: "https://example.test/releases/tag/P2.4.0" }).url, `https://github.com/w2wfp/radioworks/releases/tag/${TAG}`);
});

test("fetchLatestRelease reads the latest release and its tag commit", async () => {
	const calls = [];
	const fetchFn = async (url, opts) => {
		calls.push(url);
		assert.match(opts.headers["User-Agent"], /RadioWorks CPS/);
		if (url === "https://api.github.com/repos/w2wfp/radioworks/releases/latest") return { ok: true, status: 200, json: async () => releaseRaw };
		if (url.endsWith(`/commits/${TAG}`)) return { ok: true, status: 200, json: async () => commitRaw };
		throw new Error(`unexpected ${url}`);
	};
	const r = await fetchLatestRelease(fetchFn);
	assert.equal(r.tag, TAG);
	assert.deepEqual(r.assets, ["radioworks_dm32.bin", "W2WFP-RadioWorks-CPS-Setup-2.4.0.exe"]);
	assert.equal(r.commit.sha, SHA);
	assert.equal(r.commit.time, Math.floor(Date.parse(commitRaw.commit.committer.date) / 1000));
	assert.equal(calls.length, 2);
});

test("offline, a failed release feed, a bad reply or a missing commit never throws", async () => {
	const offline = async () => { throw new Error("ENETUNREACH"); };
	assert.equal(await fetchLatestRelease(offline), null);
	const down = async () => ({ ok: false, status: 503, json: async () => ({}) });
	assert.equal(await fetchLatestRelease(down), null);
	const badJson = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("bad"); } });
	assert.equal(await fetchLatestRelease(badJson), null);
	assert.equal(await fetchLatestRelease(null), null);
	// the release is still usable when only the tag-commit lookup fails
	const fetchFn = async (url) => url.endsWith("/releases/latest")
		? { ok: true, status: 200, json: async () => releaseRaw }
		: { ok: false, status: 404, json: async () => ({}) };
	const r = await fetchLatestRelease(fetchFn);
	assert.equal(r.tag, TAG);
	assert.equal(r.commit, null);
	// a timeout with no answer returns null
	const slow = (url, { signal }) => new Promise((resolve, reject) => {
		signal?.addEventListener("abort", () => reject(new Error("aborted")));
	});
	assert.equal(await fetchLatestRelease(slow, { timeoutMs: 10 }), null);
});

test("compare: CPS, radio firmware or both out of date; current when equal or newer", () => {
	assert.equal(evaluateUpdate({ currentVersion: "2.4.0", release: null }), null);
	const current = evaluateUpdate({ currentVersion: "2.4.0", release: rel() });
	assert.deepEqual([current.kind, current.cps.update, current.firmware], [null, false, null]);

	const cps = evaluateUpdate({ currentVersion: "2.3.0", release: rel() });
	assert.deepEqual([cps.kind, cps.cps.update, cps.latest, cps.url], ["cps", true, TAG, rel().url]);

	// a radio that reports the release name
	const fwRelease = evaluateUpdate({ currentVersion: "2.4.0", firmware: { version: "P2.3.0" }, release: rel() });
	assert.deepEqual([fwRelease.kind, fwRelease.firmware.update], ["firmware", true]);
	const fwCurrent = evaluateUpdate({ currentVersion: "2.4.0", firmware: { version: "P2.4.0" }, release: rel() });
	assert.deepEqual([fwCurrent.kind, fwCurrent.firmware.update], [null, false]);

	// a radio that reports only its commit and commit time
	const commitSame = evaluateUpdate({ currentVersion: "2.4.0", firmware: { git: SHA.slice(0, 8), gitTime: AT }, release: rel() });
	assert.deepEqual([commitSame.kind, commitSame.firmware.update], [null, false]);
	const commitOld = evaluateUpdate({ currentVersion: "2.4.0", firmware: { git: "aaaa111b", gitTime: AT - 60 }, release: rel() });
	assert.deepEqual([commitOld.kind, commitOld.firmware.update], ["firmware", true]);
	const commitNewer = evaluateUpdate({ currentVersion: "2.4.0", firmware: { git: "bbbb222c", gitTime: AT + 60 }, release: rel() });
	assert.deepEqual([commitNewer.kind, commitNewer.firmware.update], [null, false]);
	// no commit time: the build can't be placed against the release, so nothing is claimed
	const commitUnknown = evaluateUpdate({ currentVersion: "2.4.0", firmware: { git: "cccc333d" }, release: rel() });
	assert.deepEqual([commitUnknown.kind, commitUnknown.firmware.update], [null, false]);

	const both = evaluateUpdate({ currentVersion: "2.3.0", firmware: { version: "P2.2.1" }, release: rel() });
	assert.deepEqual([both.kind, both.cps.update, both.firmware.update], ["both", true, true]);
	// unreadable firmware leaves the CPS verdict alone
	const cpsOnly = evaluateUpdate({ currentVersion: "2.3.0", firmware: {}, release: rel() });
	assert.deepEqual([cpsOnly.kind, cpsOnly.firmware], ["cps", null]);
});

test("settings: defaults survive a missing or damaged file and the automatic check choice persists", () => {
	const dir = mkdtempSync(join(tmpdir(), "radioworks-settings-"));
	try {
		const file = join(dir, "nested", "settings.json");
		assert.deepEqual(loadSettings(file), { autoUpdateCheck: true });
		assert.equal(saveSettings(file, { autoUpdateCheck: false }), true);
		assert.deepEqual(loadSettings(file), { autoUpdateCheck: false });
		assert.equal(saveSettings(file, { autoUpdateCheck: true }), true);
		assert.deepEqual(loadSettings(file), { autoUpdateCheck: true });
		writeFileSync(file, "{ broken");
		assert.deepEqual(loadSettings(file), { autoUpdateCheck: true });
		// an unreadable or unwritable path never throws
		assert.deepEqual(loadSettings(dir), { autoUpdateCheck: true });
		const blocked = join(dir, "file");
		writeFileSync(blocked, "x");
		assert.equal(saveSettings(join(blocked, "settings.json"), { autoUpdateCheck: false }), false);
		assert.match(readFileSync(blocked, "utf8"), /^x$/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

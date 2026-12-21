// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Update checks for the desktop CPS (docs/spec/w2wfp.md 6): the public GitHub releases of w2wfp/radioworks, compared
// with the running CPS version and, when a radio reported it, the firmware version on the radio. Kept apart from
// Electron so the version compare, release parsing and offline behavior have host tests.

const REPO = "w2wfp/radioworks";
const API = "https://api.github.com/repos/" + REPO;
const RELEASES = "https://github.com/" + REPO + "/releases";

// P2.4.0, v2.4.0 and 2.4.0 are product versions. v26.11 is the older calendar name, so a v name is older than a P or
// plain product name (w2wfp.md 34: the P line comes after the upstream v line).
function parseVersion(text) {
	if (typeof text !== "string") return null;
	const m = /^([Pp]|[Vv])?(\d+(?:\.\d+){0,3})$/.exec(text.trim());
	if (!m) return null;
	return { parts: m[2].split(".").map(Number), legacy: m[1]?.toLowerCase() === "v" };
}

// -1, 0 or 1 when both are version names; null when either is not one
function compareVersions(a, b) {
	const x = parseVersion(a), y = parseVersion(b);
	if (!x || !y) return null;
	if (x.legacy !== y.legacy) return x.legacy ? -1 : 1;
	const n = Math.max(x.parts.length, y.parts.length);
	for (let i = 0; i < n; i++) {
		const d = (x.parts[i] || 0) - (y.parts[i] || 0);
		if (d) return d < 0 ? -1 : 1;
	}
	return 0;
}

function releaseUrl(url, tag) {
	const fallback = `${RELEASES}/tag/${encodeURIComponent(tag)}`;
	try {
		const u = new URL(url);
		if (u.protocol === "https:" && u.origin === "https://github.com" && u.pathname.startsWith(`/${REPO}/releases/`)) return u.href;
	} catch { /* fall back to the known repository */ }
	return fallback;
}

function normalizeRelease(raw) {
	if (!raw || typeof raw !== "object" || raw.draft || raw.prerelease) return null;
	const tag = typeof raw.tag_name === "string" ? raw.tag_name.trim() : "";
	if (!parseVersion(tag)) return null;
	const assets = Array.isArray(raw.assets) ? raw.assets.map((a) => a?.name).filter((n) => typeof n === "string" && n) : [];
	return { tag, version: tag, url: releaseUrl(raw.html_url, tag), publishedAt: raw.published_at || null, assets, commit: null };
}

async function fetchJson(fetchFn, url, timeoutMs) {
	const ctl = typeof AbortController === "function" ? new AbortController() : null;
	const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
	try {
		const r = await fetchFn(url, {
			headers: { Accept: "application/vnd.github+json", "User-Agent": "W2WFP RadioWorks CPS update check" },
			cache: "no-store", ...(ctl ? { signal: ctl.signal } : {}),
		});
		if (!r || !r.ok) throw new Error(`release feed answered ${r?.status || "nothing"}`);
		return await r.json();
	} finally {
		if (timer) clearTimeout(timer);
	}
}

// The newest published release and its firmware commit (needed when a radio reports a commit, not a release name).
// Any network failure, timeout or bad reply returns null: an offline computer gets no update notice.
async function fetchLatestRelease(fetchFn, { repo = REPO, timeoutMs = 8000 } = {}) {
	if (typeof fetchFn !== "function") return null;
	const base = `https://api.github.com/repos/${repo}`;
	try {
		const rel = normalizeRelease(await fetchJson(fetchFn, `${base}/releases/latest`, timeoutMs));
		if (!rel) return null;
		try {
			const c = await fetchJson(fetchFn, `${base}/commits/${encodeURIComponent(rel.tag)}`, timeoutMs);
			const sha = typeof c?.sha === "string" && /^[0-9a-f]{40}$/i.test(c.sha) ? c.sha.toLowerCase() : null;
			const at = Date.parse(c?.commit?.committer?.date || c?.commit?.author?.date || "");
			if (sha) rel.commit = { sha, time: Number.isFinite(at) ? Math.floor(at / 1000) : null };
		} catch { /* the compare can still use a release name, or no firmware verdict */ }
		return rel;
	} catch {
		return null;
	}
}

function sameCommit(git, sha) {
	const g = String(git || "").trim().toLowerCase().replace(/-dirty$/, "");
	return g.length >= 7 && !!sha && (sha.startsWith(g) || g.startsWith(sha));
}

// Which of the CPS and the radio's firmware are older than the latest release. firmware is { version, git, gitTime }
// (version is the VERSION release= name; git and gitTime identify a build without a release name). null: no release or
// the firmware version is not readable.
function evaluateUpdate({ currentVersion, firmware = null, release } = {}) {
	if (!release || !release.version || !release.url) return null;
	const cpsCmp = compareVersions(currentVersion, release.version);
	const cpsOut = cpsCmp === -1;
	let fwOut = null;
	let fw = null;
	if (firmware && (firmware.version || firmware.git)) {
		fw = { version: firmware.version || null, git: firmware.git || null, gitTime: firmware.gitTime || null, latest: release.tag, update: false };
		const cmp = firmware.version ? compareVersions(firmware.version, release.version) : null;
		if (cmp !== null) {
			fwOut = cmp === -1;
		} else if (firmware.git && release.commit?.sha) {
			if (sameCommit(firmware.git, release.commit.sha)) fwOut = false;
			else if (Number(firmware.gitTime) > 0 && Number(release.commit.time) > 0) fwOut = Number(firmware.gitTime) < Number(release.commit.time);
		}
		if (fwOut !== null) fw.update = fwOut;
	}
	const kind = cpsOut && fwOut ? "both" : cpsOut ? "cps" : fwOut ? "firmware" : null;
	return {
		kind,
		cps: { current: String(currentVersion || ""), latest: release.tag, update: cpsOut, known: cpsCmp !== null },
		firmware: fw,
		latest: release.tag,
		url: release.url,
		assets: release.assets || [],
	};
}

module.exports = { parseVersion, compareVersions, normalizeRelease, fetchLatestRelease, evaluateUpdate, REPO };

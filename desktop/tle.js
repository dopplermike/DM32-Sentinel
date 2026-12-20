// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The satellite page's AMSAT bulletin (tletool.js): the desktop program's own server fetches it for the page,
// because AMSAT's server doesn't let a page from another origin read it. Through Electron's net in the program,
// so the system's proxy settings apply; capped at 1 MB and 20 s.
"use strict";

const AMSAT_TLE = "https://www.amsat.org/tle/daily-bulletin.txt";
const TLE_MAX = 1000000;

// Returns { status, body, cacheControl }: 200 with the bulletin, or 502 when AMSAT fails or the bulletin is too big
async function fetchAmsatTle(fetchFn, timeoutMs = 20000) {
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), timeoutMs);
	try {
		const r = await fetchFn(AMSAT_TLE, {
			headers: { Accept: "text/plain", "User-Agent": "W2WFP RadioWorks CPS TLE updater" },
			cache: "no-store", signal: ctl.signal,
		});
		if (!r.ok) throw new Error(`AMSAT answered ${r.status}`);
		const body = Buffer.from(await r.arrayBuffer());
		if (body.length > TLE_MAX) return { status: 502, body: Buffer.from("AMSAT bulletin exceeds the size limit") };
		return { status: 200, body, cacheControl: "no-store" };
	} catch {
		return { status: 502, body: Buffer.from("AMSAT bulletin is temporarily unavailable") };
	} finally {
		clearTimeout(timer);
	}
}

module.exports = { AMSAT_TLE, TLE_MAX, fetchAmsatTle };

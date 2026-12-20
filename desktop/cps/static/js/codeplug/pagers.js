// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP (docs/spec/paging.md 3): the pagers the Paging tab builds and a channel is given. A pager is the ten byte
// record the radio reads (core/radio/pager.h): a kind, the QCII cap code or the two tones, and the two lengths. The
// same pager serves every channel that names it, so a department's tone pair is typed once.

// Tones are held as the record holds them, Hz x 10: the plan's tones are 288.5 Hz and up, and 0.1 Hz is its own grid
export const PAGER_TWO_TONE = 1;	// the two frequencies typed in
export const PAGER_QCII = 2;		// a Quik-Call II cap code: the plan picks both tones
export const PAGER_KINDS = [PAGER_TWO_TONE, PAGER_QCII];
export const PAGERS_MAX = 64;
export const PAGER_NAME_MAX = 16;
// A channel answers up to this many page codes (pager.h PAGER_CODES_MAX): one is its own byte in key 0x8045, and two
// or more are a page group (paging.md 3.1), a record of up to ten pager indexes at key 0x8060 + g
export const PAGER_CODES_PER_CHANNEL = 10;
export const PAGER_GROUPS_MAX = 64;
export const PAGER_GROUP_LEN = 11;

// The page codes a channel carries, as the model holds them: the list when it has several, the single pager otherwise
// (a codeplug read by an older editor has only the single one, which is what its key 0x8045 byte means)
export const pagerCodes = (c) => [...new Set((c?.pagers ?? (c?.pager != null ? [c.pager] : [])).filter((i) => Number.isInteger(i)))];
export const PAGER_CAP_MIN = 100, PAGER_CAP_MAX = 899;
export const PAGER_HZ10_MIN = 2000, PAGER_HZ10_MAX = 30000;	// 200.0 to 3000.0 Hz
export const PAGER_LEN_MAX = 600;				// 60 s, in 100 ms units: each tone has its own length (pager.h PAGER_LEN_MAX_MS)
// A length of 0 is the standard the radio uses: 1.0 s for tone A, 3.0 s for tone B (pager.h PAGER_STD_*_MS)
export const PAGER_LEN_UNIT_MS = 100;

// The encode timings the whole radio pages with (paging.md 3), as a Kenwood's Encode section: the silence between a
// page's tones and the silence before its first one, and whether the page is played through the speaker as it goes out
export const PAGER_GAP_MAX = 2000, PAGER_DELAY_MAX = 2000;

export function newPager(fields = {}) {
	return { name: "", kind: PAGER_QCII, cap: 123, aHz10: 0, bHz10: 0, aLen: 0, bLen: 0, cLen: 0, dLen: 0, cHz10: 0, dHz10: 0, tones: 2,
		encAHz10: 0, encBHz10: 0, ...fields };
}

// The tones a page is SENT with (docs/spec/paging.md 3, the record's version 4 pair, a Kenwood's Encode tones): its own
// where it has them, else the ones it listens for
// (a 1st tone of its own may stand alone, so each falls back on its own)
export const pagerEncA = (p) => p?.encAHz10 || p?.aHz10 || 0;
export const pagerEncB = (p) => p?.encBHz10 || p?.bHz10 || 0;
// Whether the page sends tones of its own, rather than the pair it listens for
export const pagerHasEnc = (p) => !!(p?.encAHz10 || p?.encBHz10);

// A page carries two, three or four tones (pager.h PAGER_TONES_MAX), as a Kenwood's decoded pages do: the third and the
// fourth are the record's bytes 10-13, and a page has them when they are set
export const PAGER_TONES_MIN = 2, PAGER_TONES_MAX = 4;
// The count the Paging tab's selector keeps (a field only the CPS has: the record says it by its tones C and D)
export const pagerTones = (p) => Math.max(p?.tones ?? 2, p?.dHz10 ? 4 : p?.cHz10 ? 3 : 2);
// A two-tone page with no first tone is a single tone page: tone B alone, which the radio plays for its length
// (a QCII page has no tones of its own: its cap code picks the two, so it is neither)
export const pagerSingle = (p) => p?.kind === PAGER_TWO_TONE && !p?.aHz10;

// The tones, lengths and cap code as the editor shows them: Hz x 10 as "953.7", the record's 100 ms units as "3.0"
// (a second is 1000 / PAGER_LEN_UNIT_MS units: 10 of them)
export const hz10Text = (v) => (v ? (v / 10).toFixed(1) : "");
export const lenUnits = (seconds) => Math.round(seconds * (1000 / PAGER_LEN_UNIT_MS));
export const lenText = (v) => (v ? (v / (1000 / PAGER_LEN_UNIT_MS)).toFixed(1) : "");

// The alert sound (docs/spec/paging.md 5): what the radio plays when a pager's pair is decoded. One sound for the whole
// radio, 1 to 3 tones, each a frequency and a length, 1.0 to 2.5 s in all; an absent key is the radio's own three beeps
export const PAGER_ALERT_MIN = 1, PAGER_ALERT_MAX = 3;
export const PAGER_ALERT_HZ_MIN = 200, PAGER_ALERT_HZ_MAX = 3000;
export const PAGER_ALERT_MS_MIN = 50, PAGER_ALERT_MS_MAX = 1500;
export const PAGER_ALERT_TOTAL_MS = 2500;
export const PAGER_ALERT_DEFAULT = Object.freeze([{ hz: 1000, ms: 180 }, { hz: 1200, ms: 180 }, { hz: 1000, ms: 350 }]);

// The tones as the record holds them, or the reason they are not: null when the sound is one the radio plays
export function alertSoundError(tones) {
	const list = tones ?? [];
	if (!list.length) return "editor.paging.alert_empty";
	if (list.length > PAGER_ALERT_MAX) return "editor.paging.alert_count";
	let total = 0;
	for (const x of list) {
		if (!Number.isInteger(x.hz) || x.hz < PAGER_ALERT_HZ_MIN || x.hz > PAGER_ALERT_HZ_MAX) return "editor.paging.alert_hz";
		if (!Number.isInteger(x.ms) || x.ms < PAGER_ALERT_MS_MIN || x.ms > PAGER_ALERT_MS_MAX) return "editor.paging.alert_ms";
		total += x.ms;
	}
	if (total > PAGER_ALERT_TOTAL_MS) return "editor.paging.alert_total";
	return null;
}

export const alertSoundMs = (tones) => (tones ?? []).reduce((n, x) => n + (x.ms || 0), 0);

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The MOTOTRBO Capacity Plus follower: see cp_ms.h and docs/spec/dmr-capacity-plus.md.
#include "dmr/trunk/cp_ms.h"

#include <string.h>

#define CP_SEG_CONT	0	// a middle block of a multi-block status
#define CP_SEG_LAST	1
#define CP_SEG_FIRST	2
#define CP_SEG_SINGLE	3

static cp_act_t none(cp_ms_t *ms)
{
	cp_act_t a;

	memset(&a, 0, sizeof a);
	a.state = ms->state;
	a.rest_lsn = ms->rest_lsn;
	a.site = ms->site;
	a.call = ms->call;
	return a;
}

bool cp_lsn_chan(uint8_t lsn, uint8_t *rep, uint8_t *slot)
{
	if (!lsn || lsn > CP_LSN_MAX)
		return false;
	*rep = (uint8_t)((lsn + 1) / 2);
	*slot = (lsn & 1) ? 1 : 2;
	return true;
}

bool cp_slc_rest(uint8_t slco, const uint8_t p[3], uint8_t *rest_lsn, uint8_t *site)
{
	if (slco != CP_SLCO_REST || p[0] != CP_FID)
		return false;
	*rest_lsn = (uint8_t)(p[1] & 0x1F);
	if (site)
		*site = (uint8_t)(p[2] >> 3);	// 0 on a single-site system
	return *rest_lsn != 0;
}

bool cp_csbk_site_status(const uint8_t d[12], uint8_t *rest_lsn, uint8_t *segment, bool *slot2,
			 const uint8_t **activity)
{
	if ((d[0] & 0x3F) != CP_CSBK_SITE_STATUS || d[1] != CP_FID)
		return false;
	*rest_lsn = (uint8_t)(d[2] & 0x1F);
	*segment = (uint8_t)(d[2] >> 6);
	*slot2 = (d[2] & 0x20) != 0;
	*activity = &d[3];
	return *rest_lsn != 0;
}

bool cp_csbk_preamble(const uint8_t d[12], uint8_t *rest_lsn)
{
	if ((d[0] & 0x3F) != CP_CSBK_PREAMBLE || d[1] != CP_FID)
		return false;
	*rest_lsn = (uint8_t)(d[7] & 0x1F);
	return *rest_lsn != 0;
}

bool cp_csbk_neighbors(const uint8_t d[12], uint8_t *rest_lsn, uint8_t *site, uint8_t nb[CP_NEIGHBORS],
		       uint8_t *count)
{
	if ((d[0] & 0x3F) != CP_CSBK_NEIGHBORS || d[1] != CP_FID)
		return false;
	*rest_lsn = (uint8_t)(d[2] & 0x1F);
	*site = (uint8_t)((d[3] >> 3) & 0x0F);
	*count = (uint8_t)(d[3] & 0x07);
	if (*count > CP_NEIGHBORS)
		*count = CP_NEIGHBORS;
	memcpy(nb, &d[4], CP_NEIGHBORS);
	return true;
}

bool cp_lc_grant(uint8_t flco, uint8_t fid, const uint8_t lc[7], cp_grant_t *g, uint8_t *rest_lsn)
{
	if (fid != CP_FID)
		return false;

	memset(g, 0, sizeof *g);
	*rest_lsn = (uint8_t)(lc[4] & 0x1F);
	g->src = (uint16_t)(((uint16_t)lc[5] << 8) | lc[6]);

	if (flco == CP_FLCO_GROUP_GRANT) {
		g->addr = lc[3];	// an 8-bit group address
		return true;
	}
	if (flco == CP_FLCO_PRIVATE_GRANT) {
		g->addr = ((uint32_t)lc[1] << 16) | ((uint32_t)lc[2] << 8) | lc[3];
		g->individual = true;
		return true;
	}
	return false;
}

// --- the site status activity stream

typedef struct {
	const uint8_t *b;
	uint8_t n;
	uint8_t off;
} rd_t;

static bool rd_next(rd_t *r, uint8_t *v)
{
	if (r->off >= r->n)
		return false;
	*v = r->b[r->off++];
	return true;
}

// One bank of 8 LSNs: a flag octet, then the talkgroup or the 16-bit radio of each LSN it marks
static bool rd_bank(rd_t *r, uint16_t *bitmap, uint8_t base, uint8_t *tgs, uint16_t *rids)
{
	uint8_t flags;

	if (!rd_next(r, &flags))
		return false;
	for (uint8_t i = 0; i < 8; i++) {
		if (!(flags & (0x80 >> i)))
			continue;
		uint8_t hi;

		if (!rd_next(r, &hi))
			return false;
		if (rids) {
			uint8_t lo;

			if (!rd_next(r, &lo))
				return false;
			rids[base + i] = (uint16_t)(((uint16_t)hi << 8) | lo);
		} else {
			tgs[base + i] = hi;
		}
		*bitmap |= (uint16_t)(1u << (base + i));
	}
	return true;
}

static void act_reset(cp_ms_t *ms)
{
	ms->seg_len = 0;
	ms->seg_blocks = 0;
	ms->seg_open = false;
	ms->seg_rest = 0;
}

// Add one status block; true when it completes a status, which is decoded into ms->act
static bool act_add(cp_ms_t *ms, uint8_t segment, uint8_t rest_lsn, const uint8_t activity[CP_ACT_OCTETS])
{
	rd_t r;

	if (segment == CP_SEG_FIRST || segment == CP_SEG_SINGLE) {
		act_reset(ms);
		ms->seg_rest = rest_lsn;
	} else if (!ms->seg_open || ms->seg_blocks >= CP_ACT_MAX_BLOCKS) {
		act_reset(ms);
		return false;
	}
	if ((uint32_t)ms->seg_len + CP_ACT_OCTETS > (uint32_t)sizeof ms->seg) {
		act_reset(ms);
		return false;
	}
	memcpy(&ms->seg[ms->seg_len], activity, CP_ACT_OCTETS);
	ms->seg_len = (uint8_t)(ms->seg_len + CP_ACT_OCTETS);
	ms->seg_blocks++;
	ms->seg_open = segment == CP_SEG_FIRST || segment == CP_SEG_CONT;

	if (segment != CP_SEG_SINGLE && segment != CP_SEG_LAST)
		return false;

	memset(&ms->act, 0, sizeof ms->act);
	ms->act.rest_lsn = ms->seg_rest;
	r.b = ms->seg;
	r.n = ms->seg_len;
	r.off = 0;
	if (!rd_bank(&r, &ms->act.voice, 0, ms->act.tg, NULL) ||
	    !rd_bank(&r, &ms->act.voice, 8, ms->act.tg, NULL) ||
	    !rd_next(&r, &ms->act.options) ||
	    ((ms->act.options & 0x80) &&
	     (!rd_bank(&r, &ms->act.radio, 0, NULL, ms->act.rid) ||
	      !rd_bank(&r, &ms->act.radio, 8, NULL, ms->act.rid)))) {
		act_reset(ms);
		return false;
	}
	act_reset(ms);
	ms->has_act = true;
	return true;
}

// --- the engine

// --- the explicit site list: each entry maps one 4-bit site number to a contiguous slice of the one pool ---

static bool site_ok(const cp_ms_t *ms, uint8_t i)
{
	if (i >= ms->cfg.nsites || i >= CP_SITES_MAX)
		return false;
	const cp_site_t *s = &ms->cfg.site[i];
	return s->site >= 1 && s->site <= CP_SITE_NO_MAX && s->nrep >= 1 && s->first >= 1 &&
	       s->first <= ms->cfg.nrep && s->nrep <= ms->cfg.nrep &&
	       (uint16_t)s->first + s->nrep - 1u <= ms->cfg.nrep;
}

static int find_site(const cp_ms_t *ms, uint8_t site)
{
	for (uint8_t i = 0; i < ms->cfg.nsites && i < CP_SITES_MAX; i++) {
		if (site_ok(ms, i) && ms->cfg.site[i].site == site)
			return (int)i;
	}
	return -1;
}

static uint8_t site_first(const cp_ms_t *ms)
{
	return ms->site_i < ms->cfg.nsites && site_ok(ms, ms->site_i) ? ms->cfg.site[ms->site_i].first : 1;
}

static uint8_t site_last(const cp_ms_t *ms)
{
	return ms->site_i < ms->cfg.nsites && site_ok(ms, ms->site_i) ?
		(uint8_t)(ms->cfg.site[ms->site_i].first + ms->cfg.site[ms->site_i].nrep - 1u) : ms->cfg.nrep;
}

// A site-local LSN (1..16) to the pool repeater and timeslot. In an explicit site its local repeater is offset by the
// site's first pool repeater; a local repeater past that site's repeaters is unmapped.
static bool site_lsn_chan(const cp_ms_t *ms, uint8_t lsn, uint8_t *rep, uint8_t *slot)
{
	if (!cp_lsn_chan(lsn, rep, slot))
		return false;
	if (ms->site_i < ms->cfg.nsites) {
		if (!site_ok(ms, ms->site_i) || *rep > ms->cfg.site[ms->site_i].nrep)
			return false;
		*rep = (uint8_t)(ms->cfg.site[ms->site_i].first + *rep - 1u);
	}
	return *rep >= 1 && *rep <= ms->cfg.nrep;
}

static bool cc_ok(const cp_ms_t *ms, uint8_t cc)
{
	uint8_t want;

	if (ms->cfg.opts & CP_OPT_ANY_CC)
		return true;
	if (!ms->tuned || ms->tuned > CP_REP_MAX)
		return true;
	want = ms->cfg.rep[ms->tuned - 1].cc;
	return want == CP_CC_ANY || want == cc;
}

static void heard(cp_ms_t *ms, uint32_t now)
{
	ms->last_pdu_ms = now;
	ms->pdus++;
}

static bool wants_group(const cp_ms_t *ms, uint8_t tg)
{
	if ((ms->cfg.opts & CP_OPT_MONITOR) || ms->cfg.ntg == 0)
		return true;
	for (uint8_t i = 0; i < ms->cfg.ntg && i < CP_TG_MAX; i++)
		if (ms->cfg.tg[i] == tg)
			return true;
	return false;
}

static bool wants_private(const cp_ms_t *ms, uint32_t addr)
{
	if (!(ms->cfg.opts & CP_OPT_PRIVATE) || !ms->cfg.own_id)
		return false;
	return addr == ms->cfg.own_id || addr == 0xFFFFFFu;	// all calls to any radio
}

// Ask the radio core for a repeater and a slot at the next poll
static bool retune(cp_ms_t *ms, uint8_t rep, uint8_t slot, uint8_t why)
{
	if (!rep || rep > ms->cfg.nrep) {
		ms->unmapped++;
		return false;
	}
	ms->tuned = rep;
	ms->tuned_slot = slot;
	memset(&ms->pending, 0, sizeof ms->pending);
	ms->pending.kind = CP_ACT_TUNE;
	ms->pending.why = why;
	ms->pending.rep = rep;
	ms->pending.slot = slot;
	ms->has_pending = true;
	return true;
}

static cp_act_t take(cp_ms_t *ms)
{
	cp_act_t a = ms->pending;

	ms->has_pending = false;
	a.state = ms->state;
	a.rest_lsn = ms->rest_lsn;
	a.site = ms->site;
	a.call = ms->call;
	return a;
}

static void leave(cp_ms_t *ms, uint32_t now)
{
	ms->left_ms = now;
	ms->left_lsn = ms->call.lsn;
	memset(&ms->call, 0, sizeof ms->call);
	ms->in_hang = false;
}

static void rest_seen(cp_ms_t *ms, uint32_t now, uint8_t lsn, uint8_t site)
{
	bool moved;
	uint8_t rep, slot;

	if (!lsn || lsn > CP_LSN_MAX)
		return;
	if (ms->cfg.nsites) {
		if (site) {
			int idx = find_site(ms, site);
			if (idx < 0) {
				ms->offlist++;
				return;
			}
			if (ms->state == CP_STATE_CALL) {
				if (ms->site_i >= ms->cfg.nsites || ms->cfg.site[ms->site_i].site != site)
					return;	// another site's rest LSN does not replace the active site's while in a call
			} else {
				ms->site_i = (uint8_t)idx;
			}
		} else if (ms->site_i >= ms->cfg.nsites) {
			ms->site_i = 0;
		}
		if (!site_ok(ms, ms->site_i) || !site_lsn_chan(ms, lsn, &rep, &slot)) {
			ms->unmapped++;
			return;
		}
		ms->site = ms->cfg.site[ms->site_i].site;
		ms->has_site = true;
	} else {
		if (!cp_lsn_chan(lsn, &rep, &slot) || rep > ms->cfg.nrep) {	// not in the programmed pool
			ms->unmapped++;
			return;
		}
		if (site) {
			ms->site = site;
			ms->has_site = true;
		}
	}
	moved = !ms->has_rest || ms->rest_lsn != lsn;
	ms->rest_lsn = lsn;
	ms->has_rest = true;
	heard(ms, now);
	if (ms->state == CP_STATE_HUNT) {
		ms->state = CP_STATE_REST;
		(void)retune(ms, rep, 0, CP_WHY_REST);
	} else if (ms->state == CP_STATE_REST && (moved || ms->tuned != rep)) {
		(void)retune(ms, rep, 0, CP_WHY_REST);
	}
}

static void follow(cp_ms_t *ms, uint32_t now, uint8_t lsn, const cp_grant_t *g, bool late)
{
	uint8_t rep, slot;

	if (!site_lsn_chan(ms, lsn, &rep, &slot)) {
		ms->unmapped++;
		return;
	}
	if (ms->left_lsn == lsn && ms->left_ms && now - ms->left_ms < CP_REGRANT_MS)
		return;
	ms->call = *g;
	ms->call.lsn = lsn;
	ms->call.rep = rep;
	ms->call.slot = slot;
	ms->call.late = late;
	ms->state = CP_STATE_CALL;
	ms->call_ms = now;
	ms->last_burst_ms = now;
	ms->in_hang = false;
	ms->grants++;
	(void)retune(ms, rep, slot, CP_WHY_CALL);
}

// Try the neighbour report's sites, in report order: the first one in the explicit site list and different from the
// active site is tuned directly on the rest repeater the report names (or the site's first repeater when it names none).
// The report is consumed so a stale one cannot move the radio twice; no listed neighbour leaves the normal hunt.
static bool roam_try(cp_ms_t *ms, uint32_t now)
{
	if (ms->cfg.nsites < 2 || ms->nb_count == 0)
		return false;
	uint8_t cur = ms->site_i < ms->cfg.nsites && site_ok(ms, ms->site_i) ? ms->cfg.site[ms->site_i].site : 0;
	if (!cur || (ms->nb_site && ms->nb_site != cur))
		return false;
	for (uint8_t k = 0; k < ms->nb_count && k < CP_NEIGHBORS; k++) {
		uint8_t b = ms->nb[k];
		uint8_t ns = (uint8_t)((b >> 4) & 0x0Fu), nl = (uint8_t)(b & 0x0Fu);
		if (!ns || ns == cur)
			continue;
		int idx = find_site(ms, ns);
		if (idx < 0) {
			ms->offlist++;
			continue;
		}
		if (!site_ok(ms, (uint8_t)idx))
			continue;
		const cp_site_t *s = &ms->cfg.site[idx];
		uint8_t lrep = 1;
		if (nl) {
			uint8_t r, sl;
			if (!cp_lsn_chan(nl, &r, &sl) || r > s->nrep) {
				ms->unmapped++;
				continue;
			}
			lrep = r;	// both slots are heard while hunting: the rest beacon is on one of them
		}
		uint8_t rep = (uint8_t)(s->first + lrep - 1u);
		ms->site_i = (uint8_t)idx;
		ms->site = s->site;
		ms->has_site = true;
		ms->nb_count = 0;
		ms->nb_site = 0;
		ms->has_rest = false;
		ms->rest_lsn = 0;
		ms->state = CP_STATE_HUNT;
		ms->hunt = rep;
		ms->hunt_ms = now;
		ms->in_hang = false;
		memset(&ms->call, 0, sizeof ms->call);
		ms->roams++;
		(void)retune(ms, rep, 0, CP_WHY_ROAM);
		return true;
	}
	return false;
}

void cp_ms_start(cp_ms_t *ms, const cp_cfg_t *cfg, uint32_t now)
{
	memset(ms, 0, sizeof *ms);
	ms->cfg = *cfg;
	if (ms->cfg.nrep > CP_REP_MAX)
		ms->cfg.nrep = CP_REP_MAX;
	if (ms->cfg.ntg > CP_TG_MAX)
		ms->cfg.ntg = CP_TG_MAX;
	if (ms->cfg.nsites > CP_SITES_MAX)
		ms->cfg.nsites = CP_SITES_MAX;
	ms->site_i = ms->cfg.nsites ? 0 : 0xFF;
	ms->site = ms->cfg.nsites ? ms->cfg.site[0].site : 0;
	ms->state = CP_STATE_HUNT;
	ms->last_pdu_ms = now;
}

void cp_ms_stop(cp_ms_t *ms)
{
	memset(ms, 0, sizeof *ms);
	ms->state = CP_STATE_HUNT;
}

void cp_ms_level(cp_ms_t *ms, int16_t dbm)
{
	ms->dbm = dbm;
}

void cp_ms_slc(cp_ms_t *ms, uint32_t now, uint8_t slco, const uint8_t p[3])
{
	uint8_t rest, site = 0;

	if (!cp_slc_rest(slco, p, &rest, &site))
		return;
	rest_seen(ms, now, rest, site);
}

void cp_ms_csbk(cp_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, const uint8_t d[12])
{
	const uint8_t *activity;
	uint8_t rest, segment, site, count, nb[CP_NEIGHBORS];
	bool slot2;

	(void)slot;
	if (!cc_ok(ms, cc))
		return;

	if (cp_csbk_site_status(d, &rest, &segment, &slot2, &activity)) {
		bool done;

		(void)slot2;
		heard(ms, now);
		rest_seen(ms, now, rest, 0);
		done = act_add(ms, segment, rest, activity);
		if (!done || ms->state != CP_STATE_REST || !(ms->cfg.opts & CP_OPT_LATE))
			return;
		for (uint8_t lsn = 1; lsn <= CP_LSN_MAX; lsn++) {
			cp_grant_t g;

			if (!(ms->act.voice & (1u << (lsn - 1))) || !wants_group(ms, ms->act.tg[lsn - 1]))
				continue;
			memset(&g, 0, sizeof g);
			g.addr = ms->act.tg[lsn - 1];
			follow(ms, now, lsn, &g, true);
			return;
		}
		for (uint8_t lsn = 1; lsn <= CP_LSN_MAX; lsn++) {
			cp_grant_t g;

			if (!(ms->act.radio & (1u << (lsn - 1))) || !wants_private(ms, ms->act.rid[lsn - 1]))
				continue;
			memset(&g, 0, sizeof g);
			g.addr = ms->act.rid[lsn - 1];
			g.individual = true;
			follow(ms, now, lsn, &g, true);
			return;
		}
		return;
	}

	if (cp_csbk_preamble(d, &rest)) {
		heard(ms, now);
		rest_seen(ms, now, rest, 0);
		return;
	}

	if (cp_csbk_neighbors(d, &rest, &site, nb, &count)) {
		heard(ms, now);
		rest_seen(ms, now, rest, site);
		ms->nb_site = site;
		ms->nb_count = count;
		memcpy(ms->nb, nb, sizeof ms->nb);
	}
}

void cp_ms_grant(cp_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, uint8_t flco, uint8_t fid, const uint8_t lc[7])
{
	cp_grant_t g;
	uint8_t rest, lsn;

	(void)slot;
	if (!cc_ok(ms, cc))
		return;
	if (!cp_lc_grant(flco, fid, lc, &g, &rest))
		return;
	heard(ms, now);
	/* the call takes the rest channel it started on; the grant names the rest channel for everyone else */
	lsn = ms->rest_lsn;
	if (ms->state == CP_STATE_HUNT) {	// the header alone proves the rest channel
		ms->state = CP_STATE_REST;
		ms->has_rest = true;
	}
	rest_seen(ms, now, rest, 0);
	if (ms->state == CP_STATE_CALL)
		return;
	if (g.individual ? wants_private(ms, g.addr) : wants_group(ms, (uint8_t)g.addr))
		follow(ms, now, lsn, &g, false);
}

void cp_ms_burst(cp_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, bool term)
{
	if (ms->state != CP_STATE_CALL)
		return;
	if (ms->call.slot && slot && slot != ms->call.slot)
		return;
	if (!cc_ok(ms, cc))
		return;
	ms->last_burst_ms = now;
	ms->in_hang = term;
	if (term)
		ms->term_ms = now;
}

void cp_ms_lost(cp_ms_t *ms, uint32_t now)
{
	ms->state = CP_STATE_HUNT;
	ms->has_rest = false;
	ms->hunt = 0;
	ms->tuned = 0;
	ms->tuned_slot = 0;
	ms->has_pending = false;
	memset(&ms->call, 0, sizeof ms->call);
	ms->in_hang = false;
	(void)roam_try(ms, now);	// a lost site moves to a listed neighbour before hunting this one
}

cp_act_t cp_ms_poll(cp_ms_t *ms, uint32_t now)
{
	uint8_t rep, slot;

	if (ms->has_pending)
		return take(ms);

	switch (ms->state) {
	case CP_STATE_HUNT: {
		if (!ms->cfg.nrep)
			return none(ms);
		uint8_t first = site_first(ms), last = site_last(ms);
		if (!first || first > last || last > ms->cfg.nrep)
			return none(ms);
		if (!ms->hunt || ms->hunt < first || ms->hunt > last) {
			ms->hunt = first;
			ms->hunt_ms = now;
			(void)retune(ms, first, 0, CP_WHY_HUNT);
			break;
		}
		if (now - ms->hunt_ms < CP_DWELL_MS)
			return none(ms);
		ms->hunt = (uint8_t)(ms->hunt >= last ? first : ms->hunt + 1);
		ms->hunt_ms = now;
		(void)retune(ms, ms->hunt, 0, CP_WHY_HUNT);
		break;
	}

	case CP_STATE_REST: {
		bool weak = ms->cfg.leave_dbm && ms->dbm && ms->dbm < ms->cfg.leave_dbm;

		if (!ms->has_rest || weak || now - ms->last_pdu_ms >= CP_NOSIG_MS) {
			if (roam_try(ms, now))
				break;	// pending retune to the neighbour site
			ms->state = CP_STATE_HUNT;
			ms->hunt = 0;
			ms->has_rest = false;
			return none(ms);
		}
		if (!site_lsn_chan(ms, ms->rest_lsn, &rep, &slot) || rep > ms->cfg.nrep) {
			ms->state = CP_STATE_HUNT;
			ms->hunt = 0;
			return none(ms);
		}
		if (ms->tuned != rep)
			(void)retune(ms, rep, 0, CP_WHY_REST);
		break;
	}

	case CP_STATE_CALL:
		if (ms->cfg.leave_dbm && ms->dbm && ms->dbm < ms->cfg.leave_dbm)
			leave(ms, now);
		else if (now - ms->last_burst_ms >= CP_INACTIVE_MS ||
			 (ms->in_hang && now - ms->term_ms >= CP_HANG_MS) ||
			 now - ms->call_ms >= CP_CALL_MAX_MS)
			leave(ms, now);
		else
			return none(ms);
		/* a call ended: back to the rest channel, or hunting when none is known */
		if (ms->has_rest && site_lsn_chan(ms, ms->rest_lsn, &rep, &slot) && rep <= ms->cfg.nrep) {
			ms->state = CP_STATE_REST;
			(void)retune(ms, rep, 0, CP_WHY_REST);
		} else if (!roam_try(ms, now)) {
			ms->state = CP_STATE_HUNT;
			ms->hunt = 0;
		}
		break;
	}

	if (ms->has_pending)
		return take(ms);
	return none(ms);
}

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// MOTOTRBO Connect Plus receive-only follower: see cn_ms.h and docs/spec/dmr-connect-plus.md.
#include "dmr/trunk/cn_ms.h"

#include <string.h>

static cn_act_t none(cn_ms_t *ms)
{
	cn_act_t a;
	memset(&a, 0, sizeof a);
	a.state = ms->state;
	a.site = ms->site_i == 0xFF ? 0 : (uint8_t)(ms->site_i + 1u);
	a.site_no = ms->rx_valid ? ms->rx_site : (ms->site_i < ms->cfg.nsites ? ms->cfg.site[ms->site_i].site : 0);
	a.net = ms->rx_valid ? ms->rx_net : (ms->site_i < ms->cfg.nsites ? ms->cfg.site[ms->site_i].net : 0);
	a.call = ms->call;
	a.encrypted = ms->last_encrypted;
	return a;
}

bool cn_slc_net_site(uint8_t slco, const uint8_t p[3], uint16_t *net, uint8_t *site)
{
	// Beta: SLCO 0x0A; 12-bit net in p[0] low nibble/p[1], 8-bit site in p[2]
	if (slco != CN_SLCO_NET_SITE || !p)
		return false;
	uint16_t n = (uint16_t)(((uint16_t)(p[0] & 0x0F) << 8) | p[1]);
	uint8_t s = p[2];
	if (n == 0 || n > 4095 || s == 0)
		return false;
	if (net)
		*net = n;
	if (site)
		*site = s;
	return true;
}

bool cn_csbk_neighbor(const uint8_t d[12], uint16_t *net, uint8_t *site, uint8_t *rest)
{
	if (!d || (d[0] & 0x3F) != CN_CSBK_NEIGHBOR || d[1] != CN_FID)
		return false;
	uint16_t n = (uint16_t)(((uint16_t)(d[2] & 0x0F) << 8) | d[3]);
	uint8_t s = d[4];
	if (n == 0 || n > 4095 || s == 0)
		return false;
	if (net)
		*net = n;
	if (site)
		*site = s;
	if (rest)
		*rest = d[5];
	return true;
}

bool cn_csbk_grant(const uint8_t d[12], cn_grant_t *g)
{
	if (!d || !g || (d[0] & 0x3F) != CN_CSBK_GRANT || d[1] != CN_FID)
		return false;
	memset(g, 0, sizeof *g);
	// Beta capture-derived layout: 24-bit source, 24-bit group, 5-bit LCN, tail with the timeslot bit
	g->src = ((uint32_t)d[2] << 16) | ((uint32_t)d[3] << 8) | d[4];
	g->group = ((uint32_t)d[5] << 16) | ((uint32_t)d[6] << 8) | d[7];
	g->lcn = (uint8_t)(d[8] & 0x1F);
	g->slot = (d[9] & 0x01) ? 2u : 1u;
	g->individual = (d[9] & 0x80) != 0;
	if (g->lcn == 0 || g->lcn > CN_LCN_MAX || g->src == 0 || g->group == 0)
		return false;
	return true;
}

bool cn_site_lcn(const cn_cfg_t *cfg, uint8_t site_i, uint8_t lcn, const cn_lcn_t **out)
{
	if (!cfg || site_i >= cfg->nsites || site_i >= CN_SITES_MAX || lcn == 0)
		return false;
	const cn_site_t *s = &cfg->site[site_i];
	for (uint8_t i = 0; i < s->nlcn && i < CN_LCN_MAX; i++) {
		if (s->lcn[i].lcn == lcn) {
			if (out)
				*out = &s->lcn[i];
			return true;
		}
	}
	return false;
}

bool cn_lcn_freq(const cn_cfg_t *cfg, uint8_t site_i, uint8_t lcn, uint32_t *hz)
{
	const cn_lcn_t *r = NULL;
	if (!cn_site_lcn(cfg, site_i, lcn, &r) || !r->hz)
		return false;
	if (hz)
		*hz = r->hz;
	return true;
}

static int find_prog(cn_ms_t *ms, uint16_t net, uint8_t site)
{
	for (uint8_t i = 0; i < ms->cfg.nsites && i < CN_SITES_MAX; i++) {
		if (ms->cfg.site[i].net == net && ms->cfg.site[i].site == site && ms->cfg.site[i].nlcn)
			return i;
	}
	return -1;
}

static bool cc_match(const cn_cfg_t *cfg, uint8_t site_i, uint8_t cc)
{
	if (site_i >= cfg->nsites)
		return false;
	uint8_t want = cfg->site[site_i].cc;
	return want == CN_CC_ANY || cc == CN_CC_ANY || want == cc;
}

static void pending_tune(cn_ms_t *ms, uint32_t hz, uint8_t slot, uint8_t why)
{
	memset(&ms->pending, 0, sizeof ms->pending);
	ms->pending.kind = CN_ACT_TUNE;
	ms->pending.why = why;
	ms->pending.hz = hz;
	ms->pending.slot = slot;
	ms->has_pending = true;
}

static void tune_control(cn_ms_t *ms, uint8_t why)
{
	if (ms->site_i >= ms->cfg.nsites || ms->site_i >= CN_SITES_MAX)
		return;
	const cn_site_t *s = &ms->cfg.site[ms->site_i];
	const cn_lcn_t *row = NULL;
	if (ms->ctrl_i >= s->nlcn) {
		ms->ctrl_i = 0;
	}
	for (uint8_t k = 0; k < s->nlcn; k++) {
		uint8_t i = (uint8_t)((ms->ctrl_i + k) % s->nlcn);
		if (s->lcn[i].ctrl) {
			row = &s->lcn[i];
			ms->ctrl_i = i;
			break;
		}
	}
	if (!row)
		return;
	ms->tuned_hz = row->hz;
	ms->tuned_slot = 0;
	pending_tune(ms, row->hz, 0, why);
}

static void hunt_next(cn_ms_t *ms, uint32_t now)
{
	for (uint8_t step = 0; step < CN_SITES_MAX * CN_LCN_MAX; step++) {
		if (ms->site_i >= ms->cfg.nsites) {
			ms->site_i = 0;
			ms->ctrl_i = 0;
		}
		const cn_site_t *s = &ms->cfg.site[ms->site_i];
		bool found = false;
		for (uint8_t k = 0; k < s->nlcn; k++) {
			uint8_t i = (uint8_t)((ms->ctrl_i + k) % s->nlcn);
			if (s->lcn[i].ctrl) {
				ms->ctrl_i = (uint8_t)((i + 1u) % s->nlcn);
				ms->tuned_hz = s->lcn[i].hz;
				ms->tuned_slot = 0;
				pending_tune(ms, s->lcn[i].hz, 0, CN_WHY_HUNT);
				found = true;
				break;
			}
		}
		if (found) {
			ms->hunt_ms = now;
			return;
		}
		ms->site_i++;
		ms->ctrl_i = 0;
	}
}

static bool wants_tg(const cn_ms_t *ms, uint32_t g)
{
	if (ms->cfg.ntg == 0 || (ms->cfg.opts & CN_OPT_MONITOR))
		return true;
	for (uint8_t i = 0; i < ms->cfg.ntg && i < CN_TG_MAX; i++) {
		if (ms->cfg.tg[i] == g)
			return true;
	}
	return false;
}

void cn_ms_start(cn_ms_t *ms, const cn_cfg_t *cfg, uint32_t now)
{
	memset(ms, 0, sizeof *ms);
	if (cfg)
		ms->cfg = *cfg;
	ms->site_i = ms->cfg.nsites ? 0 : 0xFF;
	ms->state = CN_STATE_HUNT;
	hunt_next(ms, now);
}

void cn_ms_stop(cn_ms_t *ms)
{
	if (ms)
		memset(ms, 0, sizeof *ms);
}

void cn_ms_slc(cn_ms_t *ms, uint32_t now, uint8_t slco, const uint8_t p[3])
{
	uint16_t net;
	uint8_t site;
	if (!cn_slc_net_site(slco, p, &net, &site))
		return;
	int i = find_prog(ms, net, site);
	if (i < 0)
		return;
	ms->rx_valid = true;
	ms->rx_net = net;
	ms->rx_site = site;
	ms->last_cc_ms = now;
	if (ms->state == CN_STATE_HUNT) {
		ms->site_i = (uint8_t)i;
		ms->ctrl_i = 0;
		ms->state = CN_STATE_CC;
		ms->call_ms = now;
	} else if (ms->state == CN_STATE_CC && ms->site_i != (uint8_t)i) {
		ms->site_i = (uint8_t)i;
		ms->ctrl_i = 0;
		tune_control(ms, CN_WHY_CC);
	}
}

void cn_ms_csbk(cn_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, const uint8_t d[12])
{
	uint16_t net;
	uint8_t site, rest;
	if (cn_csbk_neighbor(d, &net, &site, &rest)) {
		int i = find_prog(ms, net, site);
		if (i >= 0 && cc_match(&ms->cfg, (uint8_t)i, cc)) {
			ms->rx_valid = true;
			ms->rx_net = net;
			ms->rx_site = site;
			ms->rx_cc = cc;
			ms->last_cc_ms = now;
			if (ms->state == CN_STATE_HUNT) {
				ms->site_i = (uint8_t)i;
				ms->state = CN_STATE_CC;
				ms->call_ms = now;
			}
		}
		return;
	}
	cn_grant_t g;
	if (!cn_csbk_grant(d, &g))
		return;
	ms->grants++;
	if (ms->state != CN_STATE_CC || ms->site_i >= ms->cfg.nsites || !cc_match(&ms->cfg, ms->site_i, cc)) {
		ms->grants_ignored++;
		return;
	}
	ms->last_cc_ms = now;
	uint32_t hz = 0;
	if (!cn_lcn_freq(&ms->cfg, ms->site_i, g.lcn, &hz)) {
		ms->grants_ignored++;
		return;
	}
	bool want = g.individual ? ((ms->cfg.opts & CN_OPT_PRIVATE) && ms->cfg.own_id && g.group == ms->cfg.own_id)
				 : wants_tg(ms, g.group);
	if (!want) {
		ms->grants_ignored++;
		return;
	}
	g.slot = (slot == 2) ? 2u : g.slot;
	if (g.slot == 0)
		g.slot = 1;
	ms->call = g;
	ms->call_site = ms->site_i;
	ms->call_lcn = g.lcn;
	ms->state = CN_STATE_CALL;
	ms->call_ms = now;
	ms->last_burst_ms = now;
	ms->in_hang = false;
	ms->last_encrypted = false;
	ms->calls++;
	ms->tuned_hz = hz;
	ms->tuned_slot = g.slot;
	pending_tune(ms, hz, g.slot, CN_WHY_CALL);
}

void cn_ms_burst(cn_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, bool term)
{
	if (ms->state != CN_STATE_CALL)
		return;
	if (ms->call.slot && slot && slot != ms->call.slot)
		return;
	if (!cc_match(&ms->cfg, ms->call_site, cc))
		return;
	ms->last_burst_ms = now;
	ms->in_hang = term;
	if (term)
		ms->term_ms = now;
}

void cn_ms_lost(cn_ms_t *ms, uint32_t now)
{
	ms->state = CN_STATE_HUNT;
	ms->rx_valid = false;
	ms->has_pending = false;
	ms->site_i = ms->cfg.nsites ? 0 : 0xFF;
	ms->ctrl_i = 0;
	hunt_next(ms, now);
}

void cn_ms_level(cn_ms_t *ms, int16_t dbm)
{
	(void)ms;
	(void)dbm;
}

bool cn_ms_encrypted(cn_ms_t *ms, uint32_t now)
{
	if (ms->state != CN_STATE_CALL)
		return false;
	ms->call.encrypted = true;
	ms->encrypted_calls++;
	ms->last_encrypted = true;
	ms->state = CN_STATE_CC;
	ms->in_hang = false;
	ms->call_ms = now;
	tune_control(ms, CN_WHY_RETURN);
	return true;
}

static void leave_call(cn_ms_t *ms, uint32_t now)
{
	ms->state = CN_STATE_CC;
	ms->in_hang = false;
	ms->call_ms = now;
	tune_control(ms, CN_WHY_RETURN);
}

cn_act_t cn_ms_poll(cn_ms_t *ms, uint32_t now)
{
	if (ms->has_pending) {
		cn_act_t a = ms->pending;
		a.state = ms->state;
		a.site = ms->site_i == 0xFF ? 0 : (uint8_t)(ms->site_i + 1u);
		a.site_no = ms->rx_valid ? ms->rx_site : (ms->site_i < ms->cfg.nsites ? ms->cfg.site[ms->site_i].site : 0);
		a.net = ms->rx_valid ? ms->rx_net : (ms->site_i < ms->cfg.nsites ? ms->cfg.site[ms->site_i].net : 0);
		a.call = ms->call;
		a.encrypted = ms->last_encrypted;
		ms->has_pending = false;
		return a;
	}
	switch (ms->state) {
	case CN_STATE_HUNT:
		if (ms->cfg.nsites && now - ms->hunt_ms >= CN_DWELL_MS) {
			hunt_next(ms, now);
		}
		break;
	case CN_STATE_CC:
		if (now - ms->last_cc_ms >= CN_NOSIG_MS) {
			ms->state = CN_STATE_HUNT;
			ms->rx_valid = false;
			ms->site_i = ms->cfg.nsites ? 0 : 0xFF;
			ms->ctrl_i = 0;
			hunt_next(ms, now);
		}
		break;
	case CN_STATE_CALL:
		if (now - ms->last_burst_ms >= CN_INACTIVE_MS ||
		    (ms->in_hang && now - ms->term_ms >= CN_HANG_MS) ||
		    now - ms->call_ms >= CN_CALL_MAX_MS) {
			leave_call(ms, now);
		}
		break;
	default:
		break;
	}
	if (ms->has_pending) {
		cn_act_t a = ms->pending;
		a.state = ms->state;
		a.site = ms->site_i == 0xFF ? 0 : (uint8_t)(ms->site_i + 1u);
		a.site_no = ms->rx_valid ? ms->rx_site : (ms->site_i < ms->cfg.nsites ? ms->cfg.site[ms->site_i].site : 0);
		a.net = ms->rx_valid ? ms->rx_net : (ms->site_i < ms->cfg.nsites ? ms->cfg.site[ms->site_i].net : 0);
		a.call = ms->call;
		a.encrypted = ms->last_encrypted;
		ms->has_pending = false;
		return a;
	}
	return none(ms);
}

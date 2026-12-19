// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// A Capacity Plus system record read into the follower engine's settings (cp_plug.h, docs/spec/dmr-capacity-plus.md 1)
#include <string.h>
#include "dmr/trunk/cp_plug.h"

#if CONFIG_DMR_TRUNK

static uint16_t rd16(const uint8_t *p)
{
	return (uint16_t)(p[0] | (p[1] << 8));
}

static uint32_t rd32(const uint8_t *p)
{
	return (uint32_t)rd16(p) | ((uint32_t)rd16(p + 2) << 16);
}

void cp_plug_cfg(const cp_plug_t *p, uint32_t radio_id, bool monitor, int16_t leave_dbm, cp_cfg_t *out)
{
	memset(out, 0, sizeof *out);
	out->nrep = p->nrep;
	memcpy(out->rep, p->rep, sizeof out->rep);
	out->nsites = p->nsites > CP_SITES_MAX ? CP_SITES_MAX : p->nsites;
	memcpy(out->site, p->site, sizeof out->site);
	out->ntg = p->ntg;
	memcpy(out->tg, p->tg, sizeof out->tg);
	// The radio's own ID first: a private call's target is the ID the radio answers to
	out->own_id = p->own_id != 0 ? p->own_id : radio_id;
	if (p->opts & CP_PLUG_OPT_PRIVATE) {
		out->opts |= CP_OPT_PRIVATE;
	}
	if (p->opts & CP_PLUG_OPT_LATE) {
		out->opts |= CP_OPT_LATE;	// join a running call that a site status names (the follower never transmits)
	}
	if (p->opts & CP_PLUG_OPT_ANY_CC) {
		out->opts |= CP_OPT_ANY_CC;
	}
	if (monitor || p->ntg == 0) {
		out->opts |= CP_OPT_MONITOR;	// nothing listed means every talkgroup, as a Capacity Plus radio's all-call
	}
	out->leave_dbm = leave_dbm;
}

bool cp_plug_parse(const codeplug_system_t *h, const uint8_t *block, int len, cp_plug_t *out)
{
	memset(out, 0, sizeof *out);
	if (h == NULL || block == NULL) {
		return false;
	}
	if (h->type != CODEPLUG_SYSTYPE_DMR_CP) {
		return false;	// another type's block
	}
	if (h->id_len != 0) {
		return false;	// this type has no identity: a record with one is another type written over it
	}
	if (len < (int)CP_PLUG_HDR || (block[0] != CP_PLUG_VER && block[0] != CP_PLUG_VER_SITES)) {
		return false;
	}
	uint8_t nrep = block[2], ntg = block[3];
	if (nrep == 0 || nrep > CP_REP_MAX || ntg > CP_TG_MAX) {
		return false;	// refused whole: a pool the engine cannot hold is not a pool it half follows
	}
	uint16_t base = (uint16_t)(CP_PLUG_HDR + (uint16_t)nrep * CP_PLUG_REP + (uint16_t)ntg * CP_PLUG_TG);
	if (len < (int)base) {
		return false;	// short
	}
	if (block[0] == CP_PLUG_VER_SITES) {
		if (len < (int)(base + 1u) || block[base] > CP_SITES_MAX) {
			return false;
		}
		uint8_t nsites = block[base];
		if (len < (int)(base + 1u + (uint16_t)nsites * CP_PLUG_SITE)) {
			return false;	// site list cut short
		}
		bool used[CP_REP_MAX] = { false };
		for (uint8_t i = 0; i < nsites; i++) {
			const uint8_t *q = block + base + 1u + i * CP_PLUG_SITE;
			uint8_t site = q[0], first = q[1], count = q[2];
			if (site == 0 || site > CP_SITE_NO_MAX || first == 0 || count == 0 ||
			    (uint16_t)first + count - 1u > nrep) {
				return false;	// site number or pool slice out of range
			}
			for (uint8_t j = 0; j < i; j++) {
				if (out->site[j].site == site) {
					return false;	// the same site twice
				}
			}
			for (uint8_t r = first; r < (uint8_t)(first + count); r++) {
				if (used[r - 1u]) {
					return false;	// two sites claim one repeater: the slice is ambiguous
				}
				used[r - 1u] = true;
			}
			out->site[i].site = site;
			out->site[i].first = first;
			out->site[i].nrep = count;
		}
		out->nsites = nsites;
	}
	memcpy(out->name, h->name, sizeof out->name);
	out->name[CODEPLUG_NAME_LEN] = '\0';
	out->opts = block[1];
	out->listen_only = (h->flags & CODEPLUG_SYS_TX) == 0;
	out->own_id = h->own_id;
	out->fb_chan = h->fb_chan;
	out->fb_check = h->fb_check;
	const uint8_t *p = block + CP_PLUG_HDR;
	for (uint8_t i = 0; i < nrep; i++, p += CP_PLUG_REP) {
		out->rep[i].rx_hz = rd32(p);
		out->rep[i].tx_hz = rd32(p + 4);
		out->rep[i].cc = p[8];
		if (out->rep[i].rx_hz == 0) {
			return false;	// a repeater with no receive frequency is not one the radio can follow
		}
	}
	out->nrep = nrep;
	for (uint8_t i = 0; i < ntg; i++, p += CP_PLUG_TG) {
		if (p[0] == 0) {
			return false;	// group address 0 is the all-call's: never one to follow
		}
		out->tg[i] = p[0];
	}
	out->ntg = ntg;
	return true;
}

bool cp_plug_load(uint8_t n, cp_plug_t *out)
{
	memset(out, 0, sizeof *out);
	if (n >= CODEPLUG_SYSTEMS_RUN) {
		return false;
	}
	codeplug_system_t h;
	// codeplug_system reads the record's header into the buffer too: it needs CODEPLUG_SYS_HDR more than the block
	uint8_t block[CODEPLUG_SYS_HDR + CP_PLUG_MAX];
	int len = codeplug_system(n, &h, block, (uint16_t)CP_PLUG_MAX);
	if (len < 0) {
		return false;	// no system n
	}
	return cp_plug_parse(&h, block, len, out);
}

#endif

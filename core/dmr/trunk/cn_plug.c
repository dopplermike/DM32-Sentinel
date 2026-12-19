// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// A Connect Plus system record: see cn_plug.h and docs/spec/dmr-connect-plus.md.
#include "dmr/trunk/cn_plug.h"

#include <string.h>

static uint16_t rd16(const uint8_t *p) { return (uint16_t)(p[0] | ((uint16_t)p[1] << 8)); }
static uint32_t rd32(const uint8_t *p) { return (uint32_t)rd16(p) | ((uint32_t)rd16(p + 2) << 16); }

// out may be NULL: validate the record without building the decoded copy (the UI's usability check keeps its stack
// small: no cn_plug_t on the caller's stack, only the raw block).
static bool parse_impl(const codeplug_system_t *h, const uint8_t *block, int len, cn_plug_t *out)
{
	if (!h || !block || h->type != CODEPLUG_SYSTYPE_DMR_CN || h->id_len != 0)
		return false;
	if (len < (int)CN_PLUG_HDR || block[0] != CN_PLUG_VER)
		return false;
	uint8_t nsites = block[2];
	if (nsites == 0 || nsites > CN_SITES_MAX)
		return false;
	uint8_t opts = block[1];
	if (opts & (uint8_t)~0x07u)
		return false;
	if (out) {
		out->cfg.opts = (uint16_t)((opts & 1u ? CN_OPT_MONITOR : 0u) | (opts & 2u ? CN_OPT_PRIVATE : 0u) |
					   (opts & 4u ? CN_OPT_ANY_CC : 0u));
	}
	uint8_t seen_site[CN_SITES_MAX];
	uint16_t seen_net[CN_SITES_MAX];
	int at = (int)CN_PLUG_HDR;
	for (uint8_t i = 0; i < nsites; i++) {
		if (at + (int)CN_PLUG_SITE_HDR > len)
			return false;
		const uint8_t *p = block + at;
		uint8_t site = p[0], cc = p[3], nlcn = p[4], nctrl = p[5];
		uint16_t net = rd16(p + 1);
		if (site == 0 || site > 250 || net == 0 || net > 4095 || nlcn == 0 || nlcn > CN_LCN_MAX || nctrl > nlcn)
			return false;
		if (cc != CN_CC_ANY && cc > 15)
			return false;
		for (uint8_t j = 0; j < i; j++) {
			if (seen_site[j] == site && seen_net[j] == net)
				return false;
		}
		seen_site[i] = site;
		seen_net[i] = net;
		cn_site_t *s = out ? &out->cfg.site[i] : NULL;
		if (s) {
			s->site = site;
			s->net = net;
			s->cc = cc;
			s->nlcn = nlcn;
		}
		at += (int)CN_PLUG_SITE_HDR;
		if (at + (int)nlcn * (int)CN_PLUG_ROW > len)
			return false;
		uint16_t seen_lcn = 0;
		uint8_t ctrl = 0;
		for (uint8_t j = 0; j < nlcn; j++, at += (int)CN_PLUG_ROW) {
			uint8_t b = block[at], lcn = (uint8_t)(b & 0x7F);
			bool isctl = (b & 0x80) != 0;
			uint32_t hz = rd32(block + at + 1);
			if (lcn == 0 || lcn > CN_LCN_MAX || hz == 0)
				return false;
			uint16_t bit = (uint16_t)(1u << (lcn - 1u));
			if (seen_lcn & bit)
				return false;
			seen_lcn = (uint16_t)(seen_lcn | bit);
			if (s) {
				s->lcn[j].lcn = lcn;
				s->lcn[j].ctrl = isctl;
				s->lcn[j].hz = hz;
			}
			if (isctl)
				ctrl++;
		}
		if (ctrl != nctrl)
			return false;
		if (s) {
			// keep the rows in LCN order for mapping and hunting
			for (uint8_t a = 1; a < nlcn; a++) {
				cn_lcn_t t = s->lcn[a];
				uint8_t b = a;
				while (b > 0 && s->lcn[b - 1].lcn > t.lcn) {
					s->lcn[b] = s->lcn[b - 1];
					b--;
				}
				s->lcn[b] = t;
			}
			out->cfg.nsites++;
		}
	}
	if (at + 1 > len)
		return false;
	uint8_t ntg = block[at++];
	if (ntg > CN_TG_MAX || at + (int)ntg * 3 > len)
		return false;
	for (uint8_t i = 0; i < ntg; i++, at += 3) {
		uint32_t g = (uint32_t)block[at] | ((uint32_t)block[at + 1] << 8) | ((uint32_t)block[at + 2] << 16);
		if (g == 0)
			return false;
		if (out)
			out->cfg.tg[i] = g;
	}
	if (out) {
		out->cfg.ntg = ntg;
		for (size_t i = 0; i < CODEPLUG_NAME_LEN && i < sizeof h->name; i++)
			out->name[i] = h->name[i];
		out->name[CODEPLUG_NAME_LEN] = '\0';
		out->listen_only = (h->flags & CODEPLUG_SYS_TX) == 0;
		out->fb_chan = h->fb_chan;
		out->fb_check = h->fb_check;
	}
	return true;
}

bool cn_plug_check(const codeplug_system_t *h, const uint8_t *block, int len)
{
	return parse_impl(h, block, len, NULL);
}

bool cn_plug_parse(const codeplug_system_t *h, const uint8_t *block, int len, cn_plug_t *out)
{
	if (!out)
		return false;
	memset(out, 0, sizeof *out);
	return parse_impl(h, block, len, out);
}

bool cn_plug_load(uint8_t n, cn_plug_t *out)
{
	if (!out)
		return false;
	memset(out, 0, sizeof *out);
	if (n >= CODEPLUG_SYSTEMS_RUN)
		return false;
	codeplug_system_t h;
	uint8_t block[CODEPLUG_SYS_HDR + CN_PLUG_MAX];
	int len = codeplug_system(n, &h, block, (uint16_t)CN_PLUG_MAX);
	if (len < 0)
		return false;
	return cn_plug_parse(&h, block, len, out);
}

bool cn_plug_usable(uint8_t n)
{
	if (n >= CODEPLUG_SYSTEMS_RUN)
		return false;
	codeplug_system_t h;
	uint8_t block[CODEPLUG_SYS_HDR + CN_PLUG_MAX];
	int len = codeplug_system(n, &h, block, (uint16_t)CN_PLUG_MAX);
	return len >= 0 && cn_plug_check(&h, block, len);
}

void cn_plug_cfg(const cn_plug_t *p, uint32_t radio_id, bool monitor, int16_t leave_dbm, cn_cfg_t *out)
{
	*out = p->cfg;
	if (monitor)
		out->opts |= CN_OPT_MONITOR;
	else if (p->cfg.opts & CN_OPT_MONITOR)
		out->opts &= (uint16_t)~CN_OPT_MONITOR;
	out->own_id = radio_id;
	out->leave_dbm = leave_dbm;
}

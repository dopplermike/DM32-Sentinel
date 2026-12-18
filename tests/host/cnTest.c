// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Host tests for the Connect Plus receive-only follower (core/dmr/trunk/cn_ms.c, docs/spec/dmr-connect-plus.md).
#include <stdio.h>
#include <string.h>
#include "dmr/trunk/cn_ms.h"

static int checks, failures;
static void check(bool ok, const char *what)
{
	checks++;
	if (!ok) {
		failures++;
		printf("FAIL %s\n", what);
	}
}
static void eq_int(long got, long want, const char *what)
{
	checks++;
	if (got != want) {
		failures++;
		printf("FAIL %s: got %ld want %ld\n", what, got, want);
	}
}

static void csbk(uint8_t d[12], uint8_t op, uint8_t fid, const uint8_t p[8])
{
	memset(d, 0, 12);
	d[0] = (uint8_t)(op & 0x3F);
	d[1] = fid;
	memcpy(&d[2], p, 8);
}
static void grant_csbk(uint8_t d[12], uint32_t src, uint32_t grp, uint8_t lcn, uint8_t slot)
{
	uint8_t p[8] = { (uint8_t)(src >> 16), (uint8_t)(src >> 8), (uint8_t)src,
		(uint8_t)(grp >> 16), (uint8_t)(grp >> 8), (uint8_t)grp, lcn,
		(uint8_t)(slot == 2 ? 0x01 : 0x00) };
	csbk(d, CN_CSBK_GRANT, CN_FID, p);
}
static void neighbor_csbk(uint8_t d[12], uint16_t net, uint8_t site)
{
	uint8_t p[8] = { (uint8_t)((net >> 8) & 0x0F), (uint8_t)net, site, 0, 0, 0, 0, 0 };
	csbk(d, CN_CSBK_NEIGHBOR, CN_FID, p);
}
static void slc(uint8_t p[3], uint16_t net, uint8_t site)
{
	p[0] = (uint8_t)((net >> 8) & 0x0F);
	p[1] = (uint8_t)net;
	p[2] = site;
}

static cn_cfg_t cfg2(void)
{
	cn_cfg_t c;
	memset(&c, 0, sizeof c);
	c.nsites = 2;
	c.site[0].site = 1;
	c.site[0].net = 171;
	c.site[0].cc = 3;
	c.site[0].nlcn = 3;
	c.site[0].lcn[0] = (cn_lcn_t){ 1, true, 451000000 };
	c.site[0].lcn[1] = (cn_lcn_t){ 2, true, 451500000 };
	c.site[0].lcn[2] = (cn_lcn_t){ 3, false, 452000000 };
	c.site[1].site = 2;
	c.site[1].net = 171;
	c.site[1].cc = CN_CC_ANY;
	c.site[1].nlcn = 2;
	c.site[1].lcn[0] = (cn_lcn_t){ 1, true, 463000000 };
	c.site[1].lcn[1] = (cn_lcn_t){ 2, false, 464000000 };
	c.tg[0] = 500109;
	c.ntg = 1;
	c.own_id = 42;
	c.opts = CN_OPT_PRIVATE;
	return c;
}

int main(void)
{
	uint8_t d[12], p[3];
	uint16_t net;
	uint8_t site;
	cn_grant_t g;
	cn_cfg_t c = cfg2();
	uint32_t hz;

	// Decoders
	slc(p, 171, 1);
	check(cn_slc_net_site(CN_SLCO_NET_SITE, p, &net, &site), "SLCO 0x0A decodes");
	eq_int(net, 171, "net from short LC");
	eq_int(site, 1, "site from short LC");
	check(!cn_slc_net_site(0x09, p, &net, &site), "voice-channel SLCO is not the control net/site");
	neighbor_csbk(d, 171, 2);
	check(cn_csbk_neighbor(d, &net, &site, NULL) && net == 171 && site == 2, "neighbor/idle report decodes");
	check(!cn_csbk_neighbor(d, &net, &site, NULL) || d[1] == CN_FID, "FID is 0x06");
	d[1] = 0x10;
	check(!cn_csbk_neighbor(d, &net, &site, NULL), "another FID is not a Connect Plus report");
	grant_csbk(d, 0x102030, 500109, 3, 2);
	check(cn_csbk_grant(d, &g), "grant decodes");
	eq_int((long)g.src, 0x102030, "24-bit source");
	eq_int((long)g.group, 500109, "24-bit group");
	eq_int(g.lcn, 3, "LCN");
	eq_int(g.slot, 2, "timeslot bit");
	check(cn_lcn_freq(&c, 0, 3, &hz) && hz == 452000000, "LCN maps to the site's frequency");
	check(!cn_lcn_freq(&c, 0, 4, &hz), "unknown LCN has no frequency");
	check(!cn_lcn_freq(&c, 1, 3, &hz), "LCN is per site");

	// Hunt: control rows first, then dwell and move on
	cn_ms_t ms;
	cn_ms_start(&ms, &c, 0);
	cn_act_t a = cn_ms_poll(&ms, 0);
	eq_int(a.kind, CN_ACT_TUNE, "hunt tunes");
	eq_int(a.why, CN_WHY_HUNT, "first why is hunt");
	eq_int(a.hz, 451000000, "first control row");
	a = cn_ms_poll(&ms, CN_DWELL_MS + 1);
	eq_int(a.hz, 451500000, "next control row");

	// Net/site validates the site and locks on its control channel
	slc(p, 171, 1);
	cn_ms_slc(&ms, 1000, CN_SLCO_NET_SITE, p);
	check(ms.state == CN_STATE_CC, "SLCO locks the control channel");
	eq_int(ms.rx_site, 1, "received site data");
	eq_int(ms.rx_net, 171, "received net data");

	// Unlisted group is counted and ignored
	grant_csbk(d, 1000, 123456, 3, 1);
	cn_ms_csbk(&ms, 1100, 1, 3, d);
	a = cn_ms_poll(&ms, 1110);
	eq_int(a.kind, CN_ACT_NONE, "unlisted talkgroup is not followed");
	eq_int(ms.grants_ignored, 1, "ignored grant counted");

	// Listed talkgroup follows to LCN 3 on timeslot 2
	grant_csbk(d, 1000, 500109, 3, 2);
	cn_ms_csbk(&ms, 1200, 2, 3, d);
	a = cn_ms_poll(&ms, 1210);
	eq_int(a.kind, CN_ACT_TUNE, "grant causes retune");
	eq_int(a.why, CN_WHY_CALL, "call why");
	eq_int(a.hz, 452000000, "LCN 3 frequency");
	eq_int(a.slot, 2, "call slot");
	eq_int(ms.calls, 1, "call followed");
	check(ms.last_encrypted == false, "plain call");

	// Voice on the followed slot keeps it alive; wrong slot/cc ignored
	cn_ms_burst(&ms, 1300, 1, 3, false);
	eq_int((long)ms.last_burst_ms, 1200, "other slot ignored");
	cn_ms_burst(&ms, 1400, 2, 4, false);
	eq_int((long)ms.last_burst_ms, 1200, "wrong colour code ignored");
	cn_ms_burst(&ms, 1500, 2, 3, false);
	eq_int((long)ms.last_burst_ms, 1500, "followed slot updates");
	eq_int(cn_ms_poll(&ms, 1600).kind, CN_ACT_NONE, "call holds while bursts arrive");
	a = cn_ms_poll(&ms, 1500 + CN_INACTIVE_MS + 1);
	eq_int(a.kind, CN_ACT_TUNE, "inactivity returns to control");
	eq_int(a.why, CN_WHY_RETURN, "return why");
	eq_int(a.hz, 451000000, "back on control row");
	eq_int(ms.state, CN_STATE_CC, "back in control state");

	// Encryption: before the voice LC the call is marked encrypted, skipped, and control channel resumes
	grant_csbk(d, 1000, 500109, 3, 1);
	cn_ms_csbk(&ms, 2000, 1, 3, d);
	(void)cn_ms_poll(&ms, 2010);
	check(cn_ms_encrypted(&ms, 2100), "encrypted call is marked and skipped");
	eq_int(ms.encrypted_calls, 1, "encrypted counter");
	check(ms.last_encrypted, "last call shown encrypted");
	a = cn_ms_poll(&ms, 2110);
	eq_int(a.kind, CN_ACT_TUNE, "encrypted call returns to control");
	eq_int(a.why, CN_WHY_RETURN, "encrypted return why");
	eq_int(ms.state, CN_STATE_CC, "state is control after skip");
	check(!cn_ms_encrypted(&ms, 2200), "no call to encrypt while on control");

	// Private calls to our ID only when enabled
	ms.cfg.opts = CN_OPT_PRIVATE;
	memset(&g, 0, sizeof g);
	uint8_t pr[8] = { 0, 0x03, 0xE8, 0, 0, 42, 1, 0x80 };
	csbk(d, CN_CSBK_GRANT, CN_FID, pr);
	cn_ms_csbk(&ms, 3000, 1, 3, d);
	a = cn_ms_poll(&ms, 3010);
	eq_int(a.kind, CN_ACT_TUNE, "private call to own ID followed");
	eq_int(a.call.individual, 1, "marked individual");
	eq_int(a.hz, 451000000, "LCN 1 frequency");

	// Site 2 has any colour code; its control row comes after site 1's
	(void)cn_ms_encrypted(&ms, 3400);
	(void)cn_ms_poll(&ms, 3410);
	ms.cfg.opts = CN_OPT_MONITOR;
	grant_csbk(d, 1000, 999999, 2, 1);
	cn_ms_csbk(&ms, 3500, 1, 3, d);
	(void)cn_ms_poll(&ms, 3510);
	cn_ms_burst(&ms, 4000, 1, 3, true);
	a = cn_ms_poll(&ms, 4000 + CN_HANG_MS + 1);
	eq_int(a.why, CN_WHY_RETURN, "terminator plus hang returns");
	(void)cn_ms_poll(&ms, 4000 + CN_HANG_MS + 2);
	cn_ms_slc(&ms, 5000, CN_SLCO_NET_SITE, (uint8_t[3]){ 0, 171, 2 });
	check(ms.state == CN_STATE_CC && ms.site_i == 1 && ms.rx_site == 2, "second site validates");
	a = cn_ms_poll(&ms, 5100);
	eq_int(a.kind, CN_ACT_TUNE, "return tunes site 2 control");

	// No signal: hunt starts over from programmed control channels
	cn_ms_lost(&ms, 6000);
	check(ms.state == CN_STATE_HUNT, "lost returns to hunt");
	a = cn_ms_poll(&ms, 6010);
	eq_int(a.kind, CN_ACT_TUNE, "lost tunes next control");

	if (failures) {
		printf("# cnTest: %d checks, %d failures\n", checks, failures);
		return 1;
	}
	printf("# cnTest: %d checks, 0 failures\n", checks);
	return 0;
}

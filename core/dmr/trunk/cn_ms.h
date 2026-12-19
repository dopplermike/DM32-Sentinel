// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// MOTOTRBO Connect Plus receive-only follower (beta, docs/spec/dmr-connect-plus.md).
//
// Connect Plus has a dedicated control timeslot per site (FID 0x06). This engine hunts the programmed
// sites' control channels, validates the short-LC net/site identity (SLCO 0x0A), reads the neighbour/idle
// report (CSBKO 0x01) and channel grant (CSBKO 0x03), maps the grant's LCN to the site's frequency table,
// follows listed talkgroups or monitor/private calls, and returns to the control channel when a call ends.
// Encryption is not signalled on the control channel: the radio core marks a followed call encrypted from
// its voice LC/PI, skips it, and calls cn_ms_encrypted() to return to the control channel.
//
// No public standard documents these field layouts. They follow public protocol notes and capture reports,
// and are beta until a real capture confirms every bit (docs/spec/dmr-connect-plus.md 8).
#ifndef RFOUNDRY_CN_MS_H
#define RFOUNDRY_CN_MS_H

#include <stdbool.h>
#include <stdint.h>

#define CN_SITES_MAX		4
#define CN_LCN_MAX		15
#define CN_TG_MAX		16
#define CN_CC_ANY		0xFF

#define CN_FID			0x06
#define CN_SLCO_NET_SITE	0x0A
#define CN_CSBK_NEIGHBOR	0x01
#define CN_CSBK_GRANT		0x03

#define CN_ACT_NONE		0
#define CN_ACT_TUNE		1
#define CN_WHY_HUNT		1
#define CN_WHY_CC		2
#define CN_WHY_CALL		3
#define CN_WHY_RETURN		4

#define CN_STATE_HUNT		0
#define CN_STATE_CC		1
#define CN_STATE_CALL		2

#define CN_OPT_MONITOR		0x0001
#define CN_OPT_PRIVATE		0x0002
#define CN_OPT_ANY_CC		0x0004

#define CN_NOSIG_MS		5000
#define CN_DWELL_MS		700
#define CN_INACTIVE_MS		5000
#define CN_HANG_MS		4000
#define CN_CALL_MAX_MS		300000
#define CN_SETTLE_MS		60

typedef struct {
	uint8_t lcn;		// 1..15
	bool ctrl;
	uint32_t hz;
} cn_lcn_t;

typedef struct {
	uint8_t site;		// 1..250
	uint16_t net;		// 1..4095
	uint8_t cc;		// 0..15, or CN_CC_ANY
	uint8_t nlcn;
	cn_lcn_t lcn[CN_LCN_MAX];
} cn_site_t;

typedef struct {
	cn_site_t site[CN_SITES_MAX];
	uint8_t nsites;
	uint32_t tg[CN_TG_MAX];
	uint8_t ntg;		// 0 = every talkgroup
	uint32_t own_id;
	uint16_t opts;		// CN_OPT_*
	int16_t leave_dbm;
} cn_cfg_t;

typedef struct {
	uint32_t src;		// 24-bit source
	uint32_t group;		// 24-bit group
	uint8_t lcn;		// 1..15
	uint8_t slot;		// 1 or 2 (beta: exact tail bit needs a capture)
	bool individual;
	bool encrypted;		// set after the voice LC/PI reports privacy
} cn_grant_t;

typedef struct {
	uint8_t kind;		// CN_ACT_NONE or CN_ACT_TUNE
	uint8_t why;		// CN_WHY_*
	uint32_t hz;		// frequency to tune
	uint8_t slot;		// 0 both, 1 or 2
	uint8_t state;
	uint8_t site;		// programmed site index + 1, 0 none
	uint8_t site_no;	// received/programmed site number
	uint16_t net;		// received/programmed network ID
	cn_grant_t call;
	bool encrypted;		// the last call was encrypted
} cn_act_t;

typedef struct {
	cn_cfg_t cfg;
	uint8_t state;
	uint8_t site_i;		// programmed site index, 0xFF none
	uint8_t ctrl_i;		// control row of the site being hunted
	uint32_t tuned_hz;
	uint8_t tuned_slot;
	uint32_t hunt_ms;
	uint32_t last_cc_ms;
	uint32_t call_ms;
	uint32_t last_burst_ms;
	uint32_t term_ms;
	bool in_hang;
	bool rx_valid;		// received net/site data heard
	uint16_t rx_net;
	uint8_t rx_site;
	uint8_t rx_cc;
	cn_grant_t call;
	uint8_t call_site;
	uint8_t call_lcn;
	bool has_pending;
	cn_act_t pending;
	uint32_t grants;
	uint32_t calls;
	uint32_t encrypted_calls;
	uint32_t grants_ignored;
	bool last_encrypted;
} cn_ms_t;

// Decoders (beta layouts, docs/spec/dmr-connect-plus.md)
bool cn_slc_net_site(uint8_t slco, const uint8_t p[3], uint16_t *net, uint8_t *site);
bool cn_csbk_neighbor(const uint8_t d[12], uint16_t *net, uint8_t *site, uint8_t *rest);
bool cn_csbk_grant(const uint8_t d[12], cn_grant_t *g);

bool cn_lcn_freq(const cn_cfg_t *cfg, uint8_t site_i, uint8_t lcn, uint32_t *hz);
bool cn_site_lcn(const cn_cfg_t *cfg, uint8_t site_i, uint8_t lcn, const cn_lcn_t **out);

void cn_ms_start(cn_ms_t *ms, const cn_cfg_t *cfg, uint32_t now);
void cn_ms_stop(cn_ms_t *ms);
void cn_ms_slc(cn_ms_t *ms, uint32_t now, uint8_t slco, const uint8_t p[3]);
void cn_ms_csbk(cn_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, const uint8_t d[12]);
void cn_ms_burst(cn_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, bool term);
void cn_ms_lost(cn_ms_t *ms, uint32_t now);
void cn_ms_level(cn_ms_t *ms, int16_t dbm);
bool cn_ms_encrypted(cn_ms_t *ms, uint32_t now);
cn_act_t cn_ms_poll(cn_ms_t *ms, uint32_t now);

#endif

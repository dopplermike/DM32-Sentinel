// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// A Connect Plus system as the codeplug holds it (beta, docs/spec/dmr-connect-plus.md). Type CODEPLUG_SYSTYPE_DMR_CN,
// block little endian:
//   0 version 1
//   1 options: 0x01 monitor, 0x02 private calls, 0x04 ignore colour codes
//   2 site count, 0..CN_SITES_MAX
//   per site: site number (1..250), net ID (u16, 1..4095), colour code (0..15 or 0xFF any),
//             LCN row count (1..CN_LCN_MAX), control count (0..LCN rows)
//   per LCN row: LCN (1..15) | ctrl<<7, RX Hz (u32)
//   then talkgroup count (0..CN_TG_MAX), and each a 24-bit group address (1..0xFFFFFF)
// The fixed header is 4 octets; each site is 7 + 5*nlcn; talkgroups are 1 + 3*ntg.
#ifndef RFOUNDRY_CN_PLUG_H
#define RFOUNDRY_CN_PLUG_H

#include <stdbool.h>
#include <stdint.h>
#include "config.h"
#include "codeplug/codeplug.h"
#include "codeplug/codeplug_records.h"
#include "dmr/trunk/cn_ms.h"

#define CN_PLUG_HDR		4u
#define CN_PLUG_VER		1u
#define CN_PLUG_SITE_HDR	7u
#define CN_PLUG_ROW		5u
#define CN_PLUG_MAX		(CN_PLUG_HDR + CN_SITES_MAX * (CN_PLUG_SITE_HDR + CN_LCN_MAX * CN_PLUG_ROW) + 1u + \
				 CN_TG_MAX * 3u)

typedef struct {
	char name[CODEPLUG_NAME_LEN + 1];
	cn_cfg_t cfg;
	bool listen_only;	// always true in practice: Connect Plus never transmits
	uint16_t fb_chan;
	uint16_t fb_check;
} cn_plug_t;

#if CONFIG_DMR_TRUNK
bool cn_plug_check(const codeplug_system_t *h, const uint8_t *block, int len);
bool cn_plug_parse(const codeplug_system_t *h, const uint8_t *block, int len, cn_plug_t *out);
bool cn_plug_load(uint8_t n, cn_plug_t *out);
// Whether system n has a valid record for this build, without a decoded copy (small stack for the UI check)
bool cn_plug_usable(uint8_t n);
void cn_plug_cfg(const cn_plug_t *p, uint32_t radio_id, bool monitor, int16_t leave_dbm, cn_cfg_t *out);
#endif

#endif

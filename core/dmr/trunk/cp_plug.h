// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// A Capacity Plus system as the codeplug holds it (docs/spec/dmr-capacity-plus.md 1). It is a system record like a Tier
// III one (codeplug_records.h 7.1), type CODEPLUG_SYSTYPE_DMR_CP, and this reads its type block into the shapes the
// follower engine runs on (cp_ms.h). The block, little endian throughout:
//   0  version, CP_PLUG_VER (1: one site, whole pool) or CP_PLUG_VER_SITES (2: an explicit site list follows)
//   1  options, CP_PLUG_OPT_*
//   2  repeaters, 0..CP_REP_MAX
//   3  talkgroups, 0..CP_TG_MAX
//   4  per repeater, CP_PLUG_REP octets: RX Hz (4), TX Hz (4, 0 when the record does not know it), colour code (1,
//      CP_CC_ANY for any)
//   .. per talkgroup, CP_PLUG_TG octets: the 8-bit group address, then a flags octet (0 today, kept so a
//      later rule has somewhere to go)
//   version 2 only: site count (1, 0..CP_SITES_MAX), then CP_PLUG_SITE octets per site: site number (1..15), the
//      first pool repeater (1..repeaters), and how many repeaters belong to that site (1..8, range inside the pool)
// The site list is the explicit Linked Capacity Plus site list: the radio roams only to sites the record lists. Its
// entries name slices of the same 8-repeater pool, so the record still holds at most 8 repeaters and 16 talkgroups.
// There is no identity. A record whose counts run past the engine's limits, whose site list is malformed or overlaps,
// or whose version is another, is refused whole, never truncated.
#ifndef RFOUNDRY_CP_PLUG_H
#define RFOUNDRY_CP_PLUG_H

#include <stdbool.h>
#include <stdint.h>
#include "config.h"
#include "codeplug/codeplug.h"
#include "codeplug/codeplug_records.h"
#include "dmr/trunk/cp_ms.h"

#define CP_PLUG_VER		1u
#define CP_PLUG_VER_SITES	2u
#define CP_PLUG_HDR		4u
#define CP_PLUG_REP		9u
#define CP_PLUG_TG		2u
#define CP_PLUG_SITE		3u
// The largest type block a record can hold, so a reader's buffer (version 2 with the full site list)
#define CP_PLUG_MAX		(CP_PLUG_HDR + CP_REP_MAX * CP_PLUG_REP + CP_TG_MAX * CP_PLUG_TG + 1u + \
				 CP_SITES_MAX * CP_PLUG_SITE)

// Options (block octet 1), the same meanings as the engine's CP_OPT_*
#define CP_PLUG_OPT_MONITOR	0x01u	// follow every talkgroup, not only the listed ones
#define CP_PLUG_OPT_PRIVATE	0x02u	// follow private calls to the radio's ID
#define CP_PLUG_OPT_LATE	0x04u	// follow a running call found in a site status
#define CP_PLUG_OPT_ANY_CC	0x08u	// ignore the programmed colour codes

// A system read from its record
typedef struct {
	char name[CODEPLUG_NAME_LEN + 1];
	cp_rep_t rep[CP_REP_MAX];
	uint8_t nrep;
	cp_site_t site[CP_SITES_MAX];	// explicit site list, each a slice of the pool
	uint8_t nsites;
	uint8_t tg[CP_TG_MAX];		// the 8-bit group addresses, 1..255
	uint8_t ntg;
	uint8_t opts;			// CP_PLUG_OPT_*
	bool listen_only;		// the record's transmit flag is clear: follow, never key
	uint32_t own_id;		// this radio's ID on the system, 0 = the radio's
	uint16_t fb_chan;		// fallback channel, 0 = none (with its name check)
	uint16_t fb_check;
} cp_plug_t;

#if CONFIG_DMR_TRUNK
// A record's header and type block decoded: false when it is not a Capacity Plus one this build can run (another
// type, a version it doesn't know, a count past the limits, an empty pool, a short block, an identity where the type
// has none), with *out zeroed
bool cp_plug_parse(const codeplug_system_t *h, const uint8_t *block, int len, cp_plug_t *out);
// System n of the codeplug into *out: false when it is absent, or cp_plug_parse refuses it
bool cp_plug_load(uint8_t n, cp_plug_t *out);
// The engine's settings from a record: the pool, the talkgroups, the options, the radio's own ID and when to leave a
// weakening rest channel. monitor: the radio hears every group (digital monitor), whatever the record lists
void cp_plug_cfg(const cp_plug_t *p, uint32_t radio_id, bool monitor, int16_t leave_dbm, cp_cfg_t *out);
#endif

#endif

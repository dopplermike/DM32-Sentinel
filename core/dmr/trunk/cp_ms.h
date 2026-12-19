// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The MOTOTRBO Capacity Plus follower (docs/spec/dmr-capacity-plus.md). A Capacity Plus or Linked Capacity Plus site
// has no TSCC: the idle radios sit on a Rest Channel, every call starts there, and the rest channel moves to another
// repeater when a call takes the one it was on. The engine finds the rest channel, moves with it, follows the calls of
// the talkgroups it is set to, and returns to the rest channel when a call ends.
//
// No hardware, no RTOS, no codeplug: the radio core feeds it what the modem hears and acts on what cp_ms_poll()
// returns, as with the Tier III engine (t3_ms.h).
//   cp_ms_start()   the user selected a Capacity Plus system
//   cp_ms_slc()     every short LC the CACH carried (CRC good), with its opcode
//   cp_ms_csbk()    every CSBK heard, with its slot and colour code
//   cp_ms_grant()   a Voice LC Header's Full LC on the rest channel
//   cp_ms_burst()   a call's burst (voice, its header or terminator) on a slot, with its colour code
//   cp_ms_lost()    the receiver lost the signal
//   cp_ms_poll()    every 10-30 ms: CP_ACT_TUNE means retune to act->rep's frequency and listen to act->slot
//   cp_ms_stop()    another zone or channel selected
// No public specification describes this protocol. The field layouts here follow recordings of real systems, as
// docs/spec/dmr-capacity-plus.md records.
#ifndef RFOUNDRY_CP_MS_H
#define RFOUNDRY_CP_MS_H

#include <stdbool.h>
#include <stdint.h>

#define CP_LSN_MAX		16	// logical slot numbers: 8 repeaters of 2 timeslots
#define CP_REP_MAX		8
#define CP_TG_MAX		16	// 8-bit group addresses followed
#define CP_ACT_MAX_BLOCKS	8	// CSBKs of one site status
#define CP_ACT_OCTETS		7	// activity octets per site status block
#define CP_NEIGHBORS		6
#define CP_SITES_MAX		8	// explicit Linked Capacity Plus site list entries
#define CP_SITE_NO_MAX		15	// site number in a neighbour report (4 bits, 0 = single site)
#define CP_CC_ANY		0xFF	// colour code: accept any

// Slot and opcode values of the air interface
#define CP_SLCO_REST		0x0F	// short LC: the rest channel announcement
#define CP_FID			0x10	// the Motorola feature ID
#define CP_CSBK_PREAMBLE	0x3D
#define CP_CSBK_SITE_STATUS	0x3E
#define CP_CSBK_NEIGHBORS	0x3B
#define CP_FLCO_GROUP_GRANT	0x04
#define CP_FLCO_PRIVATE_GRANT	0x07

// Actions and their reasons
#define CP_ACT_NONE		0
#define CP_ACT_TUNE		1
#define CP_WHY_HUNT		1
#define CP_WHY_REST		2
#define CP_WHY_CALL		3
#define CP_WHY_ROAM		4	// moved to a neighbour site from the explicit site list

// States
#define CP_STATE_HUNT		0
#define CP_STATE_REST		1
#define CP_STATE_CALL		2

// Options
#define CP_OPT_MONITOR		0x0001	// follow every talkgroup, not just the listed ones
#define CP_OPT_PRIVATE		0x0002	// follow private calls to the radio's ID
#define CP_OPT_LATE		0x0004	// follow a running call from a site status (late entry)
#define CP_OPT_ANY_CC		0x0008	// ignore the programmed colour codes

// Timers (a Capacity Plus rest channel beacons every two seconds)
#define CP_NOSIG_MS		5000	// no valid Capacity Plus PDU on the rest channel: hunt again
#define CP_DWELL_MS		700	// hunting: time on a candidate
#define CP_INACTIVE_MS		5000	// nothing of the call on its slot this long: leave
#define CP_HANG_MS		4000	// after a terminator: wait this long for more voice
#define CP_CALL_MAX_MS		300000	// a followed call ends by this at the latest
#define CP_REGRANT_MS		2000	// a call just left is not followed again this soon
#define CP_SETTLE_MS		60	// after a retune: what is heard before this belongs to the old channel

// One repeater of the pool: its frequency pair and colour code (CP_CC_ANY)
typedef struct {
	uint32_t rx_hz;
	uint32_t tx_hz;
	uint8_t cc;
} cp_rep_t;

// One explicit site of a Linked Capacity Plus system: its 4-bit site number and its contiguous slice of the one
// repeater pool (first is 1-based, nrep is 1..8, first + nrep - 1 <= the pool's repeater count)
typedef struct {
	uint8_t site;
	uint8_t first;
	uint8_t nrep;
} cp_site_t;

// A followed call: the logical slot, its repeater and timeslot, the caller and the address called
typedef struct {
	uint8_t lsn;
	uint8_t rep;		// 1..8
	uint8_t slot;		// 1 or 2
	uint16_t src;
	uint32_t addr;		// an 8-bit talkgroup, or the 24-bit target of a private call
	bool individual;
	bool late;		// found through a site status rather than a grant
} cp_grant_t;

// The decoded channel activity of a site status
typedef struct {
	uint8_t rest_lsn;
	uint16_t voice;		// bitmap: bit n-1 is LSN n with a group call
	uint8_t tg[CP_LSN_MAX];
	uint8_t options;
	uint16_t radio;		// bitmap: private voice or data
	uint16_t rid[CP_LSN_MAX];
} cp_activity_t;

typedef struct {
	cp_rep_t rep[CP_REP_MAX];
	uint8_t nrep;
	cp_site_t site[CP_SITES_MAX];	// explicit sites; none means the whole pool is one site
	uint8_t nsites;
	uint8_t tg[CP_TG_MAX];	// 8-bit group addresses to follow; none listed means all
	uint8_t ntg;
	uint32_t own_id;	// the radio's 16-bit ID, for private calls
	uint16_t opts;		// CP_OPT_*
	int16_t leave_dbm;	// leave the rest channel below this level; 0 = never
} cp_cfg_t;

// What the radio core should do: retune to a repeater's frequency and listen to a slot (0: both)
typedef struct {
	uint8_t kind;		// CP_ACT_NONE or CP_ACT_TUNE
	uint8_t why;		// CP_WHY_*
	uint8_t rep;		// 1..nrep
	uint8_t slot;		// 0 = both
	uint8_t state;
	uint8_t rest_lsn;
	uint8_t site;
	cp_grant_t call;
} cp_act_t;

typedef struct {
	cp_cfg_t cfg;
	uint8_t state;
	uint8_t rest_lsn;	// the rest channel the site names (site-local LSN)
	uint8_t site;		// Linked Capacity Plus site number
	uint8_t site_i;		// active entry of cfg.site, 0xFF when the pool is one site
	bool has_rest;
	bool has_site;
	uint8_t hunt;		// repeater being sampled while hunting, 0 = none yet
	uint8_t tuned;		// repeater tuned, 0 = none
	uint8_t tuned_slot;	// 0 = both
	uint32_t hunt_ms;
	uint32_t last_pdu_ms;	// last valid Capacity Plus PDU
	uint32_t last_burst_ms;	// last burst of the followed call
	uint32_t call_ms;	// set for the followed call
	uint32_t term_ms;	// a terminator was heard
	uint32_t left_ms;	// the last call left
	uint8_t left_lsn;
	bool in_hang;
	cp_grant_t call;
	cp_act_t pending;	// a retune the next poll must carry out
	bool has_pending;
	uint8_t seg[CP_ACT_MAX_BLOCKS * CP_ACT_OCTETS];
	uint8_t seg_len;
	uint8_t seg_blocks;
	bool seg_open;
	uint8_t seg_rest;
	cp_activity_t act;
	bool has_act;
	uint8_t nb_site;
	uint8_t nb[CP_NEIGHBORS];	// per neighbour: site in the high 4 bits, rest LSN in the low 4
	uint8_t nb_count;
	int16_t dbm;
	uint32_t pdus;
	uint32_t grants;
	uint32_t unmapped;	// LSN/repeater not in the active site's pool
	uint32_t offlist;	// neighbour or announcement for a site not in the explicit list
	uint32_t roams;		// moves to a neighbour site
} cp_ms_t;

// --- the field decoders, for the engine and for tests

// The repeater and timeslot of a logical slot number: LSN 1 and 2 are timeslot 1 and 2 of repeater 1, and so on
bool cp_lsn_chan(uint8_t lsn, uint8_t *rep, uint8_t *slot);

// A short LC: true when it is the rest channel announcement (SLCO 15, marker 0x10)
bool cp_slc_rest(uint8_t slco, const uint8_t p[3], uint8_t *rest_lsn, uint8_t *site);

// A CSBK (12 bytes: byte 0 low 6 bits the opcode, byte 1 the FID)
bool cp_csbk_site_status(const uint8_t d[12], uint8_t *rest_lsn, uint8_t *segment, bool *slot2,
			 const uint8_t **activity);
bool cp_csbk_preamble(const uint8_t d[12], uint8_t *rest_lsn);
bool cp_csbk_neighbors(const uint8_t d[12], uint8_t *rest_lsn, uint8_t *site, uint8_t nb[CP_NEIGHBORS],
		       uint8_t *count);

// A Full LC of a grant (FLCO 4 or 7, FID 0x10, 7 bytes of LC payload), and the rest LSN it names
bool cp_lc_grant(uint8_t flco, uint8_t fid, const uint8_t lc[7], cp_grant_t *g, uint8_t *rest_lsn);

// --- the engine
void cp_ms_start(cp_ms_t *ms, const cp_cfg_t *cfg, uint32_t now);
void cp_ms_stop(cp_ms_t *ms);
void cp_ms_slc(cp_ms_t *ms, uint32_t now, uint8_t slco, const uint8_t p[3]);
void cp_ms_csbk(cp_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, const uint8_t d[12]);
void cp_ms_grant(cp_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, uint8_t flco, uint8_t fid, const uint8_t lc[7]);
void cp_ms_burst(cp_ms_t *ms, uint32_t now, uint8_t slot, uint8_t cc, bool term);
void cp_ms_lost(cp_ms_t *ms, uint32_t now);
void cp_ms_level(cp_ms_t *ms, int16_t dbm);
cp_act_t cp_ms_poll(cp_ms_t *ms, uint32_t now);

#endif

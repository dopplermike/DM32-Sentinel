// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// A Capacity Plus system record (core/dmr/trunk/cp_plug.c, docs/spec/dmr-capacity-plus.md 1) on a simulated NOR flash:
// the block's fields, every refusal (another type, another version, counts past the engine's limits, a short block, an
// empty pool, a group address of 0), the engine's settings from it, and a system read back from the codeplug
#include <stdio.h>
#include <string.h>
#include "codeplug/codeplug.h"
#include "codeplug/codeplug_kv.h"
#include "codeplug/codeplug_modes.h"
#include "codeplug/codeplug_records.h"
#include "dmr/trunk/cp_plug.h"
#include "dmr/trunk/cp_ms.h"
#include "storage/storage.h"
#include "sim/sim_flash.h"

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

void storage_lock(void) {}
void storage_unlock(void) {}

#define FLASH_SIZE	0x200000u

static const hal_flash_map_t map = {
	.settings_addr = 0x11000u, .settings_size = 0x8000u, .journal_addr = 0x19000u,
	.openfw_eeprom = 0, .openfw_flash = 0x20000u, .openfw_end = FLASH_SIZE,
	.calibration_addr = 0x10000u, .calibration_size = 0x200u,
};

static band_t bands[] = { { 136000000, 174000000, true }, { 400000000, 900000000, true } };

const board_t board = { .name = "test", .bands = bands, .band_count = 2, .power_count = 9, .flash = &sim_flash };

static void fresh(void)
{
	sim_flash_create(FLASH_SIZE, &map);
	check(storage_init(), "the simulated flash starts");
	codeplug_init();
}

// A system record: the header (codeplug_records.h 7.1), then the type's block
static int record(uint8_t *v, uint8_t type, uint8_t flags, const char *name, const uint8_t *block, int len)
{
	memset(v, 0, CODEPLUG_SYS_HDR + (size_t)len);
	v[0] = type;
	v[1] = flags;
	v[2] = CODEPLUG_SHARE_OFF;
	v[3] = 0;		// the identity: this type has none
	for (unsigned i = 0; i < CODEPLUG_NAME_LEN && name[i]; i++) {
		v[12 + i] = (uint8_t)name[i];
	}
	memcpy(v + CODEPLUG_SYS_HDR, block, (size_t)len);
	return CODEPLUG_SYS_HDR + len;
}

// A block with nrep repeaters and ntg talkgroups
static int block3(uint8_t *b, uint8_t nrep, uint8_t ntg)
{
	int n = 0;
	b[n++] = CP_PLUG_VER;
	b[n++] = 0;
	b[n++] = nrep;
	b[n++] = ntg;
	for (uint8_t i = 0; i < nrep; i++) {
		uint32_t rx = 461000000u + 25000u * i, tx = 466000000u + 25000u * i;
		for (unsigned k = 0; k < 4; k++) {
			b[n++] = (uint8_t)(rx >> (8 * k));
		}
		for (unsigned k = 0; k < 4; k++) {
			b[n++] = (uint8_t)(tx >> (8 * k));
		}
		b[n++] = (uint8_t)(i + 1);	// colour code 1, 2, 3
	}
	for (uint8_t i = 0; i < ntg; i++) {
		b[n++] = (uint8_t)(10 + i);	// the group addresses
		b[n++] = 0;
	}
	return n;
}

static void expect(const char *what, bool got, bool want)
{
	checks++;
	if (got != want) {
		failures++;
		printf("FAIL %s: got %s want %s\n", what, got ? "taken" : "refused", want ? "taken" : "refused");
	}
}

// A record the parser takes or leaves, from a block built here
static bool parse(uint8_t type, uint8_t id_len, const uint8_t *block, int len, cp_plug_t *out)
{
	codeplug_system_t h;
	memset(&h, 0, sizeof h);
	h.type = type;
	h.id_len = id_len;
	h.flags = CODEPLUG_SYS_TX;
	memcpy(h.name, "Buffalo C+", sizeof "Buffalo C+");
	return cp_plug_parse(&h, block, len, out);
}

static void test_parse(void)
{
	uint8_t b[CP_PLUG_MAX];
	cp_plug_t p;
	int len = block3(b, 3, 2);

	expect("a group of three repeaters and two talkgroups", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), true);
	eq_int(p.nrep, 3, "three repeaters");
	eq_int(p.ntg, 2, "two talkgroups");
	eq_int((long)p.rep[0].rx_hz, 461000000, "repeater 1's receive frequency");
	eq_int((long)p.rep[0].tx_hz, 466000000, "repeater 1's transmit frequency");
	eq_int(p.rep[1].cc, 2, "repeater 2's colour code");
	eq_int((long)p.rep[2].rx_hz, 461050000, "repeater 3's receive frequency");
	eq_int(p.tg[0], 10, "talkgroup 1");
	eq_int(p.tg[1], 11, "talkgroup 2");
	check(strcmp(p.name, "Buffalo C+") == 0, "the system's name");
	check(!p.listen_only, "a record with the transmit flag is not listen only");

	codeplug_system_t h;
	memset(&h, 0, sizeof h);
	h.type = CODEPLUG_SYSTYPE_DMR_CP;
	memcpy(h.name, "Listen", sizeof "Listen");
	check(cp_plug_parse(&h, b, len, &p) && p.listen_only, "a record without the transmit flag is listen only");

	expect("a Tier III record", parse(CODEPLUG_SYSTYPE_DMR_TRUNK, 0, b, len, &p), false);
	expect("a P25 record", parse(CODEPLUG_SYSTYPE_P25_TRUNK, 0, b, len, &p), false);
	expect("a record with an identity", parse(CODEPLUG_SYSTYPE_DMR_CP, 4, b, len, &p), false);

	b[0] = 3;		// a version this build does not know
	expect("version 3", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
	b[0] = CP_PLUG_VER;

	// Version 2: the explicit site list after the talkgroups
	{
		int base = block3(b, 4, 1);
		b[0] = CP_PLUG_VER_SITES;
		b[base] = 2;
		b[base + 1] = 1; b[base + 2] = 1; b[base + 3] = 2;
		b[base + 4] = 2; b[base + 5] = 3; b[base + 6] = 2;
		len = base + 7;
		expect("version 2 with two sites", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), true);
		eq_int(p.nsites, 2, "two sites");
		eq_int(p.site[0].site, 1, "site 1 number");
		eq_int(p.site[0].first, 1, "site 1 first repeater");
		eq_int(p.site[0].nrep, 2, "site 1 repeaters");
		eq_int(p.site[1].site, 2, "site 2 number");
		eq_int(p.site[1].first, 3, "site 2 first repeater");
		eq_int(p.site[1].nrep, 2, "site 2 repeaters");

		expect("a site list cut short", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len - 1, &p), false);
		expect("a version 2 record with no site count", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, base, &p), false);
		b[base] = CP_SITES_MAX + 1;
		expect("more sites than the list holds", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
		b[base] = 2;
		b[base + 1] = 0;
		expect("site number 0", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
		b[base + 1] = 16;
		expect("site number 16", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
		b[base + 1] = 1;
		b[base + 2] = 0;
		expect("first repeater 0", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
		b[base + 2] = 1;
		b[base + 3] = 0;
		expect("zero repeaters for a site", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
		b[base + 3] = 3;
		expect("a site past the pool", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
		b[base + 3] = 2;
		b[base + 4] = 1;
		expect("the same site number twice", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
		b[base + 4] = 3; b[base + 5] = 2; b[base + 6] = 2;
		expect("two sites sharing a repeater", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
		b[base + 4] = 2; b[base + 5] = 3; b[base + 6] = 2;
		b[base] = 0;
		expect("version 2 with an empty site list", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, base + 1, &p), true);
		eq_int(p.nsites, 0, "empty site list");
		b[0] = CP_PLUG_VER;
		len = block3(b, 2, 2);
	}

	len = block3(b, 0, 2);
	expect("no repeaters at all", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
	len = block3(b, CP_REP_MAX + 1, 1);
	expect("nine repeaters, one past the engine's", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
	len = block3(b, 1, CP_TG_MAX + 1);
	expect("seventeen talkgroups, one past the engine's", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);

	len = block3(b, 2, 2);
	expect("a block cut in its last talkgroup", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len - 1, &p), false);
	expect("a block of three octets", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, CP_PLUG_HDR - 1, &p), false);

	len = block3(b, 1, 1);
	b[CP_PLUG_HDR + CP_PLUG_REP] = 0;	// the group address
	expect("a talkgroup of address 0", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);

	len = block3(b, 1, 1);
	b[CP_PLUG_HDR] = 0;		// the first repeater's receive frequency, low octet
	b[CP_PLUG_HDR + 1] = 0;
	b[CP_PLUG_HDR + 2] = 0;
	b[CP_PLUG_HDR + 3] = 0;
	expect("a repeater with no receive frequency", parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p), false);
}

static void test_cfg(void)
{
	uint8_t b[CP_PLUG_MAX];
	cp_plug_t p;
	cp_cfg_t c;
	int len = block3(&b[0], 2, 2);

	parse(CODEPLUG_SYSTYPE_DMR_CP, 0, b, len, &p);
	p.opts = CP_PLUG_OPT_PRIVATE | CP_PLUG_OPT_LATE | CP_PLUG_OPT_ANY_CC;
	p.own_id = 0;
	cp_plug_cfg(&p, 0x123456, false, -110, &c);
	eq_int(c.nrep, 2, "the pool is the record's");
	eq_int(c.ntg, 2, "the talkgroups are the record's");
	eq_int(c.tg[1], 11, "talkgroup 2");
	eq_int(c.rep[1].rx_hz, 461025000, "repeater 2");
	eq_int((long)c.own_id, 0x123456, "the radio's ID when the record names none");
	check((c.opts & CP_OPT_MONITOR) == 0, "two talkgroups listed: not monitor");
	check((c.opts & CP_OPT_PRIVATE) != 0, "private calls followed");
	check((c.opts & CP_OPT_LATE) != 0, "late entry followed");
	check((c.opts & CP_OPT_ANY_CC) != 0, "the programmed colour codes ignored");
	eq_int(c.leave_dbm, -110, "the rest channel's leave level");
	p.nsites = 2;
	p.site[0] = (cp_site_t){ 1, 1, 1 };
	p.site[1] = (cp_site_t){ 4, 2, 1 };
	cp_plug_cfg(&p, 0x123456, false, -110, &c);
	eq_int(c.nsites, 2, "the site list is copied to the engine settings");
	eq_int(c.site[1].site, 4, "the second site's number");
	eq_int(c.site[1].first, 2, "the second site's first repeater");
	p.nsites = 0;

	p.own_id = 0x0BEEF;
	cp_plug_cfg(&p, 0x123456, false, 0, &c);
	eq_int((long)c.own_id, 0x0BEEF, "the system's own ID goes before the radio's");
	cp_plug_cfg(&p, 0x123456, true, 0, &c);
	check((c.opts & CP_OPT_MONITOR) != 0, "digital monitor follows every talkgroup");

	p.ntg = 0;
	cp_plug_cfg(&p, 0x123456, false, 0, &c);
	check((c.opts & CP_OPT_MONITOR) != 0, "nothing listed means every talkgroup");
}

static void test_load(void)
{
	uint8_t v[CODEPLUG_SYS_HDR + CP_PLUG_MAX];
	uint8_t b[CP_PLUG_MAX];
	cp_plug_t p;

	fresh();
	check(!cp_plug_load(2, &p), "no system 2: refused");
	check(!cp_plug_load(CODEPLUG_SYSTEMS_RUN, &p), "a system number the radio has no room for: refused");

	// The largest record the engine holds, read back field for field
	int blen = block3(b, CP_REP_MAX, CP_TG_MAX);
	int len = record(v, CODEPLUG_SYSTYPE_DMR_CP, CODEPLUG_SYS_TX, "Eight Reps", b, blen);
	check(codeplug_kv_set(CODEPLUG_KEY_SYSTEM + 3, v, (uint16_t)len), "system 3 is stored");
	check(cp_plug_load(3, &p), "the largest record loads");
	eq_int(p.nrep, CP_REP_MAX, "eight repeaters");
	eq_int(p.ntg, CP_TG_MAX, "sixteen talkgroups");
	bool all = true;
	for (uint8_t i = 0; i < CP_REP_MAX; i++) {
		all = all && p.rep[i].rx_hz == 461000000u + 25000u * i && p.rep[i].tx_hz == 466000000u + 25000u * i &&
		      p.rep[i].cc == (uint8_t)(i + 1);
	}
	check(all, "every repeater's pair and colour code");
	all = true;
	for (uint8_t i = 0; i < CP_TG_MAX; i++) {
		all = all && p.tg[i] == (uint8_t)(10 + i);
	}
	check(all, "every talkgroup's address");

	// Kind 5 and system type 5 are both kinds the radio registry runs as trunked (codeplug_modes.h)
	check(codeplug_kind_built(CODEPLUG_KIND_DMR_CP) && codeplug_systype_built(CODEPLUG_SYSTYPE_DMR_CP),
	      "kind 5 and type 5 are built");
	check(codeplug_kind_trunked(CODEPLUG_KIND_DMR_CP), "kind 5 is a trunked channel (not a scan stop or dual watch)");
	check(codeplug_kind_group(CODEPLUG_KIND_DMR_CP), "kind 5 counts as a talk group channel (64 per zone)");

	// A Tier III record in the same slot is not a Capacity Plus one
	uint8_t t3[CODEPLUG_SYS_HDR] = { CODEPLUG_SYSTYPE_DMR_TRUNK, CODEPLUG_SYS_TX };
	check(codeplug_kv_set(CODEPLUG_KEY_SYSTEM + 4, t3, sizeof t3), "a Tier III record is stored");
	check(!cp_plug_load(4, &p), "a Tier III record: refused");

	// A record with the right type but a short block
	len = record(v, CODEPLUG_SYSTYPE_DMR_CP, CODEPLUG_SYS_TX, "Short", b, CP_PLUG_HDR - 1);
	check(codeplug_kv_set(CODEPLUG_KEY_SYSTEM + 5, v, (uint16_t)len), "a short record is stored");
	check(!cp_plug_load(5, &p), "a short record: refused");

	// ... and listen only, from the record's flags
	blen = block3(b, 1, 1);
	len = record(v, CODEPLUG_SYSTYPE_DMR_CP, 0, "Listen", b, blen);
	check(codeplug_kv_set(CODEPLUG_KEY_SYSTEM + 6, v, (uint16_t)len), "a listen only record is stored");
	check(cp_plug_load(6, &p) && p.listen_only, "a listen only record loads as one");
}

int main(void)
{
	test_parse();
	test_cfg();
	test_load();
	sim_flash_free();
	if (failures) {
		printf("# cpPlugTest: %d checks, %d failures\n", checks, failures);
		return 1;
	}
	printf("# cpPlugTest: %d checks, 0 failures\n", checks);
	return 0;
}

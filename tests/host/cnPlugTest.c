// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// A Connect Plus system record (core/dmr/trunk/cn_plug.c, beta) on simulated flash: fields, refusals and config.
#include <stdio.h>
#include <string.h>
#include "codeplug/codeplug.h"
#include "codeplug/codeplug_kv.h"
#include "codeplug/codeplug_modes.h"
#include "codeplug/codeplug_records.h"
#include "dmr/trunk/cn_plug.h"
#include "storage/storage.h"
#include "sim/sim_flash.h"

static int checks, failures;
static void check(bool ok, const char *what)
{
	checks++;
	if (!ok) { failures++; printf("FAIL %s\n", what); }
}
static void eq_int(long got, long want, const char *what)
{
	checks++;
	if (got != want) { failures++; printf("FAIL %s: got %ld want %ld\n", what, got, want); }
}
void storage_lock(void) {}
void storage_unlock(void) {}
#define FLASH_SIZE 0x200000u
static const hal_flash_map_t map = { .settings_addr = 0x11000u, .settings_size = 0x8000u, .journal_addr = 0x19000u, .openfw_flash = 0x20000u, .openfw_end = FLASH_SIZE };
static band_t bands[] = { { 136000000, 174000000, true }, { 400000000, 900000000, true } };
const board_t board = { .name = "test", .bands = bands, .band_count = 2, .power_count = 9, .flash = &sim_flash };
static void fresh(void)
{
	sim_flash_create(FLASH_SIZE, &map);
	check(storage_init(), "flash starts");
	codeplug_init();
}
static int record(uint8_t *v, uint8_t type, uint8_t flags, const char *name, const uint8_t *block, int len)
{
	memset(v, 0, CODEPLUG_SYS_HDR + (size_t)len);
	v[0] = type;
	v[1] = flags;
	v[2] = CODEPLUG_SHARE_OFF;
	for (unsigned i = 0; i < CODEPLUG_NAME_LEN && name[i]; i++) v[12 + i] = (uint8_t)name[i];
	memcpy(v + CODEPLUG_SYS_HDR, block, (size_t)len);
	return CODEPLUG_SYS_HDR + len;
}
static bool parse(uint8_t type, const uint8_t *block, int len, cn_plug_t *out)
{
	codeplug_system_t h;
	memset(&h, 0, sizeof h);
	h.type = type;
	h.flags = CODEPLUG_SYS_TX;
	memcpy(h.name, "Harbor Con+", sizeof "Harbor Con+");
	return cn_plug_parse(&h, block, len, out);
}
static int block2(uint8_t *b, uint8_t nsites, uint8_t ntg)
{
	int n = 0;
	b[n++] = CN_PLUG_VER;
	b[n++] = 0x01;
	b[n++] = nsites;
	b[n++] = 0;
	for (uint8_t i = 0; i < nsites; i++) {
		uint16_t net = 171;
		b[n++] = (uint8_t)(i + 1);
		b[n++] = (uint8_t)net;
		b[n++] = (uint8_t)(net >> 8);
		b[n++] = CN_CC_ANY;
		b[n++] = 2;
		b[n++] = 1;
		b[n++] = 0;
		for (uint8_t j = 0; j < 2; j++) {
			uint32_t hz = 451000000u + i * 1000000u + j * 12500u;
			b[n++] = (uint8_t)((j + 1) | (j == 0 ? 0x80 : 0));
			for (unsigned k = 0; k < 4; k++) b[n++] = (uint8_t)(hz >> (8 * k));
		}
	}
	b[n++] = ntg;
	for (uint8_t i = 0; i < ntg; i++) {
		uint32_t g = 500000u + i;
		b[n++] = (uint8_t)g;
		b[n++] = (uint8_t)(g >> 8);
		b[n++] = (uint8_t)(g >> 16);
	}
	return n;
}

int main(void)
{
	uint8_t b[CN_PLUG_MAX], v[CODEPLUG_SYS_HDR + CN_PLUG_MAX];
	cn_plug_t p;
	cn_cfg_t c;
	int len, blen;

	blen = block2(b, CN_SITES_MAX, CN_TG_MAX);
	check(parse(CODEPLUG_SYSTYPE_DMR_CN, b, blen, &p), "full Connect Plus record parses");
	eq_int(p.cfg.nsites, CN_SITES_MAX, "sites");
	eq_int(p.cfg.site[0].net, 171, "net");
	eq_int(p.cfg.site[0].lcn[0].lcn, 1, "first LCN");
	check(p.cfg.site[0].lcn[0].ctrl && !p.cfg.site[0].lcn[1].ctrl, "control row flag");
	eq_int(p.cfg.ntg, CN_TG_MAX, "talkgroups");
	eq_int((long)p.cfg.tg[0], 500000, "first 24-bit talkgroup");
	check(!p.listen_only, "record with TX flag is not listen only");
	check(!parse(CODEPLUG_SYSTYPE_DMR_CP, b, blen, &p), "another type refused");
	check(!parse(CODEPLUG_SYSTYPE_DMR_CN, b, CN_PLUG_HDR - 1, &p), "short record refused");
	b[0] = 2;
	check(!parse(CODEPLUG_SYSTYPE_DMR_CN, b, blen, &p), "other version refused");
	b[0] = 1;
	b[2] = CN_SITES_MAX + 1;
	check(!parse(CODEPLUG_SYSTYPE_DMR_CN, b, blen, &p), "too many sites refused");
	b[2] = 0;
	check(!parse(CODEPLUG_SYSTYPE_DMR_CN, b, blen, &p), "no sites refused");
	b[2] = 1;
	blen = block2(b, 1, 2);
	b[4] = 0;
	check(!parse(CODEPLUG_SYSTYPE_DMR_CN, b, blen, &p), "site 0 refused");
	b[4] = 1;
	b[5] = 0; b[6] = 0;
	check(!parse(CODEPLUG_SYSTYPE_DMR_CN, b, blen, &p), "net 0 refused");

	// Engine config and settings record round trip
	blen = block2(b, 2, 2);
	check(parse(CODEPLUG_SYSTYPE_DMR_CN, b, blen, &p), "two-site record parses");
	cn_plug_cfg(&p, 1234, true, -110, &c);
	eq_int(c.nsites, 2, "cfg sites");
	check((c.opts & CN_OPT_MONITOR) != 0, "monitor option");
	eq_int(c.own_id, 1234, "own id");
	eq_int(c.leave_dbm, -110, "leave threshold");
	cn_plug_cfg(&p, 0, false, 0, &c);
	check((c.opts & CN_OPT_MONITOR) == 0, "monitor off when not asked");

	fresh();
	len = record(v, CODEPLUG_SYSTYPE_DMR_CN, CODEPLUG_SYS_TX, "Harbor Con+", b, blen);
	check(codeplug_kv_set(CODEPLUG_KEY_SYSTEM + 2, v, (uint16_t)len), "system record stored");
	check(cn_plug_load(2, &p), "system load reads it back");
	check(cn_plug_usable(2), "usable check reads the same record");
	check(!cn_plug_usable(CODEPLUG_SYSTEMS_RUN), "usable check past radio limit refused");
	check(!p.listen_only, "TX flag read");
	eq_int(p.cfg.nsites, 2, "loaded sites");
	check(!cn_plug_load(CODEPLUG_SYSTEMS_RUN, &p), "system past radio limit refused");
	check(codeplug_kind_built(CODEPLUG_KIND_DMR_CN) && codeplug_systype_built(CODEPLUG_SYSTYPE_DMR_CN), "kind 7 and type 7 built");
	check(codeplug_kind_trunked(CODEPLUG_KIND_DMR_CN), "kind 7 is trunked");
	check(codeplug_kind_group(CODEPLUG_KIND_DMR_CN), "kind 7 counts as talkgroup channel");
	sim_flash_free();
	if (failures) {
		printf("# cnPlugTest: %d checks, %d failures\n", checks, failures);
		return 1;
	}
	printf("# cnPlugTest: %d checks, 0 failures\n", checks);
	return 0;
}

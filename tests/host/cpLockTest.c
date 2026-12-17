// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The codeplug password and the codeplug scrambled at rest (core/codeplug/cp_lock.c, core/storage/storage.c,
// docs/spec/codeplug-lock.md) on a simulated NOR flash: locked at power-on, the password given, wrong ones and the
// wait; setting one scrambles the codeplug (erased bytes stay 0xFF, every read gives the plain bytes back, the
// codeplug's own writes land scrambled), removing it unscrambles; a power cut at every step of a conversion resumes
// where it stopped; the wipe; the record's second copy surviving a cut while the first is written
#define _GNU_SOURCE	// memmem
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "codeplug/cp_lock.h"
#include "codeplug/codeplug.h"
#include "storage/storage.h"
#include "sim/sim_flash.h"

static int failures;

#define CHECK(cond) do { if (!(cond)) { printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); failures++; } } while (0)

void storage_lock(void) {}
void storage_unlock(void) {}

static uint32_t now_ms;
uint32_t hal_millis(void) { return now_ms; }
void hal_delay_ms(uint32_t ms) { now_ms += ms; }

#define FLASH_SIZE	0x200000u
#define EE		0x000000u
#define FL		0x020000u
#define CP_END		0x1F0000u
#define LOCK		0x1F0000u

static const hal_flash_map_t map = {
	.settings_addr = 0x11000u, .settings_size = 0x8000u, .journal_addr = 0x19000u,
	.openfw_eeprom = EE, .openfw_flash = FL, .openfw_end = CP_END,
	.calibration_addr = 0x10000u, .calibration_size = 0x200u,
	.lock_addr = LOCK, .lock_size = 0x3000u,
};

static bool chip(hal_chip_t *c)
{
	memset(c, 0, sizeof *c);
	c->uid[0] = 0x12345678u;
	c->uid[1] = 0x9ABCDEF0u;
	return true;
}

static const hal_system_t sys = { .chip = chip };
static band_t bands[] = { { 136000000, 174000000, true }, { 400000000, 480000000, true } };
const board_t board = { .name = "test", .bands = bands, .band_count = 2, .power_count = 9, .flash = &sim_flash,
			.system = &sys };

static uint8_t plain[FLASH_SIZE];	// what the codeplug range holds, as the radio reads it

// A codeplug: some sectors full, some partly written (0xFF tails), most blank, as a real one
static void fresh(void)
{
	sim_flash_create(FLASH_SIZE, &map);
	memset(plain, 0xFF, sizeof plain);
	srand(7);
	for (uint32_t a = EE; a < EE + 0x8000u; a++) {
		plain[a] = (uint8_t)rand();
	}
	for (uint32_t a = FL; a < FL + 0x23000u; a++) {
		plain[a] = (a % 97u == 0) ? 0xFFu : (uint8_t)rand();	// some 0xFF inside data too
	}
	memcpy(sim_flash_data, plain, FLASH_SIZE);
	memset(sim_flash_data + LOCK, 0xFF, 0x3000u);
	memset(sim_flash_data + 0x10000u, 0xFF, 0x20000u - 0x10000u);	// calibration, settings, journal: blank
	memset(plain + 0x10000u, 0xFF, 0x20000u - 0x10000u);
	CHECK(storage_init());
	cp_lock_init();
}

// Every byte of the range reads as the plain codeplug, through the layer every reader uses
static bool reads_plain(void)
{
	static uint8_t b[STORAGE_SECTOR];
	for (uint32_t a = storage_cp_next(0); a != STORAGE_CP_END; a = storage_cp_next(a + STORAGE_SECTOR)) {
		if (!storage_cp_read(a, b, sizeof b) || memcmp(b, plain + a, sizeof b) != 0) {
			printf("  differs at 0x%06x\n", (unsigned)a);
			return false;
		}
	}
	return true;
}

// The flash holds the codeplug as it is: plain bytes, or no plain byte other than 0xFF where scrambled
static bool raw_plain(void)
{
	return memcmp(sim_flash_data + EE, plain + EE, 0x10000u) == 0 && memcmp(sim_flash_data + FL, plain + FL, CP_END - FL) == 0;
}

static uint32_t raw_same_bytes(void)
{
	uint32_t n = 0;
	for (uint32_t a = FL; a < FL + 0x23000u; a++) {
		n += sim_flash_data[a] == plain[a] && plain[a] != 0xFFu;
	}
	return n;
}

static void convert(void)
{
	for (int i = 0; i < 10000 && cp_lock_busy(); i++) {
		cp_lock_poll();
	}
	CHECK(!cp_lock_busy());
}

static uint8_t set(const char *pw)
{
	return cp_lock_change((const uint8_t *)pw, (uint8_t)strlen(pw));
}

static uint8_t give(const char *pw)
{
	return cp_lock_unlock((const uint8_t *)pw, (uint8_t)strlen(pw), now_ms);
}

static void test_none(void)
{
	fresh();
	CHECK(cp_lock_available() && !cp_lock_set() && !cp_lock_locked() && !cp_lock_busy());
	CHECK(storage_scramble_mode() == STORAGE_SCR_OFF);
	CHECK(reads_plain() && raw_plain());
	CHECK(set("abc") == CP_LOCK_BAD);	// too short
}

static void test_set_scrambles(void)
{
	fresh();
	CHECK(set("secret1") == CP_LOCK_OK);
	CHECK(cp_lock_set() && !cp_lock_locked() && cp_lock_busy());	// whoever set it goes on programming
	CHECK(reads_plain());
	convert();
	CHECK(storage_scramble_mode() == STORAGE_SCR_ON);
	CHECK(reads_plain());
	// Scrambled on the flash: hardly a data byte left as it was (each has a 1 in 255 chance), and every erased byte
	// still erased
	CHECK(raw_same_bytes() < 0x23000u / 100u);
	bool ff = true;
	for (uint32_t a = FL; a < CP_END; a++) {
		ff = ff && ((plain[a] == 0xFFu) == (sim_flash_data[a] == 0xFFu));
	}
	CHECK(ff);
	// The journal's copy of the last sector rewritten is the scrambled one: no plain sector of the codeplug in it
	bool leak = false;
	for (uint32_t a = FL; a < FL + 0x23000u && !leak; a += STORAGE_SECTOR) {
		leak = memmem(sim_flash_data + 0x19000u, 2u * STORAGE_SECTOR, plain + a, 64) != NULL;
	}
	CHECK(!leak);

	// A codeplug write lands scrambled and reads back plain
	uint8_t w[40];
	memset(w, 0x5A, sizeof w);
	CHECK(storage_write(FL + 0x100u, w, sizeof w));
	memcpy(plain + FL + 0x100u, w, sizeof w);
	CHECK(reads_plain() && memcmp(sim_flash_data + FL + 0x100u, w, sizeof w) != 0);

	// Power-on: locked, the scrambling still on, every read still plain
	cp_lock_init();
	CHECK(cp_lock_set() && cp_lock_locked() && storage_scramble_mode() == STORAGE_SCR_ON && reads_plain());
	CHECK(give("wrong!!") == CP_LOCK_WRONG && cp_lock_locked());
	CHECK(give("secret1") == CP_LOCK_OK && !cp_lock_locked());
	// A new password: the scrambling stays as it is, no conversion
	CHECK(set("another2") == CP_LOCK_OK && !cp_lock_busy() && reads_plain());
	cp_lock_init();
	CHECK(give("secret1") == CP_LOCK_WRONG && give("another2") == CP_LOCK_OK);

	// Removed: unscrambled, the flash plain again for older firmware
	CHECK(cp_lock_remove() == CP_LOCK_OK && cp_lock_busy() && !cp_lock_set());
	CHECK(reads_plain());
	convert();
	CHECK(storage_scramble_mode() == STORAGE_SCR_OFF && raw_plain() && reads_plain());
	cp_lock_init();
	CHECK(!cp_lock_locked());
}

static void test_misses(void)
{
	fresh();
	CHECK(set("pass1234") == CP_LOCK_OK);
	convert();
	cp_lock_init();
	for (int i = 0; i < CP_LOCK_TRIES; i++) {
		CHECK(give("nope0000") == CP_LOCK_WRONG);
	}
	CHECK(cp_lock_wait_ms(now_ms) == CP_LOCK_WAIT_MS);
	CHECK(give("pass1234") == CP_LOCK_WAIT);	// even the right one waits
	now_ms += CP_LOCK_WAIT_MS;
	CHECK(give("nope0000") == CP_LOCK_WRONG && cp_lock_wait_ms(now_ms) == 2u * CP_LOCK_WAIT_MS);
	now_ms += 2u * CP_LOCK_WAIT_MS;
	CHECK(give("pass1234") == CP_LOCK_OK && cp_lock_wait_ms(now_ms) == 0);
	// Locked, nothing changes it
	cp_lock_init();
	CHECK(set("newpass1") == CP_LOCK_WRONG && cp_lock_remove() == CP_LOCK_WRONG && cp_lock_locked());
}

// A restart (power, or the debug link's REBOOT, which stays open while locked) doesn't forgive the misses: without
// this, five guesses per restart crack a short password in hours
static void test_misses_restart(void)
{
	fresh();
	CHECK(set("pass1234") == CP_LOCK_OK);
	convert();
	cp_lock_init();
	for (int i = 0; i < CP_LOCK_TRIES; i++) {
		CHECK(give("nope0000") == CP_LOCK_WRONG);
	}
	cp_lock_init();		// restart
	CHECK(cp_lock_wait_ms(now_ms) == CP_LOCK_WAIT_MS);
	CHECK(give("nope0000") == CP_LOCK_WAIT);
	now_ms += CP_LOCK_WAIT_MS;
	CHECK(give("nope0000") == CP_LOCK_WRONG);
	cp_lock_init();		// the sixth miss counted too: the wait doubles, from the restart
	CHECK(cp_lock_wait_ms(now_ms) == 2u * CP_LOCK_WAIT_MS);
	now_ms += 2u * CP_LOCK_WAIT_MS;
	CHECK(give("pass1234") == CP_LOCK_OK);
	cp_lock_init();		// the right one forgives them
	CHECK(cp_lock_wait_ms(now_ms) == 0 && give("nope0000") == CP_LOCK_WRONG && cp_lock_wait_ms(now_ms) == 0);
	// Many more tries than the tail holds: the count still survives a restart
	for (int i = 0; i < 700; i++) {
		now_ms += CP_LOCK_WAIT_MAX_MS;
		(void)give("nope0000");
	}
	cp_lock_init();
	CHECK(cp_lock_wait_ms(now_ms) == CP_LOCK_WAIT_MAX_MS);
	now_ms += CP_LOCK_WAIT_MAX_MS;
	CHECK(give("pass1234") == CP_LOCK_OK);
}

static bool has(uint32_t from, uint32_t to, const uint8_t *what, size_t n)
{
	return memmem(sim_flash_data + from, to - from, what, n) != NULL;
}

// A power cut at points spread over a whole conversion, both ways (inside the record's write, a sector's journal, its
// erase and program, the log): the restart finishes the journal and resumes, every read is plain the whole time, and
// the end is the same as without the cut
static uint32_t conversion_units(int dir)
{
	fresh();
	CHECK(set("cutcut12") == CP_LOCK_OK);
	if (dir == 1) {
		convert();
		cp_lock_init();
		CHECK(give("cutcut12") == CP_LOCK_OK);
		CHECK(cp_lock_remove() == CP_LOCK_OK);
	}
	uint32_t u0 = sim_flash_units();
	convert();
	return sim_flash_units() - u0;
}

static void test_cuts(void)
{
	for (int dir = 0; dir < 2; dir++) {
		uint32_t total = conversion_units(dir);
		CHECK(total > 0);
		for (uint32_t cut = 1; cut < total; cut += total / 97u + 1u) {
			fresh();
			CHECK(set("cutcut12") == CP_LOCK_OK);
			if (dir == 1) {
				convert();
				cp_lock_init();
				CHECK(give("cutcut12") == CP_LOCK_OK && cp_lock_remove() == CP_LOCK_OK);
			}
			sim_flash_cut_after(cut);
			for (int i = 0; i < 10000 && cp_lock_busy() && !sim_flash_is_cut(); i++) {
				cp_lock_poll();
			}
			sim_flash_power_on();
			sim_flash_cut_after(0);
			CHECK(storage_init());	// the journal finished, as at boot
			cp_lock_init();
			if (!reads_plain()) {
				printf("  dir %d cut %u: a read is not plain after the restart\n", dir, (unsigned)cut);
				failures++;
			}
			if (dir == 0) {
				CHECK(give("cutcut12") == CP_LOCK_OK);
			}
			convert();
			CHECK(reads_plain());
			CHECK(dir == 1 ? raw_plain() : raw_same_bytes() < 0x23000u / 100u);
			CHECK(sim_flash_violations() == 0);
		}
	}
}

static void test_wipe(void)
{
	fresh();
	CHECK(set("wipeme12") == CP_LOCK_OK);
	convert();
	cp_lock_init();
	CHECK(cp_lock_locked());
	CHECK(cp_lock_wipe());
	CHECK(!cp_lock_set() && !cp_lock_locked() && storage_scramble_mode() == STORAGE_SCR_OFF);
	bool blank = true;
	for (uint32_t a = FL; a < CP_END; a++) {
		blank = blank && sim_flash_data[a] == 0xFFu;
	}
	for (uint32_t a = EE; a < EE + 0x10000u; a++) {
		blank = blank && sim_flash_data[a] == 0xFFu;
	}
	CHECK(blank);
	cp_lock_init();
	CHECK(!cp_lock_set());
}

// The wipe leaves nothing from before it: not the record's older copy (the seed and verifier), not the settings ring's
// older records, not the journal's copy
static void test_wipe_leaves_nothing(void)
{
	fresh();
	static const uint8_t secret[] = "PRIVKEY-0123456789";
	memcpy(sim_flash_data + map.settings_addr + 64u, secret, sizeof secret);	// an older settings record
	memcpy(sim_flash_data + map.journal_addr + STORAGE_SECTOR, secret, sizeof secret);	// the journal's copy
	CHECK(set("wipeme12") == CP_LOCK_OK);
	convert();
	uint8_t seed[16];
	uint32_t newer = sim_flash_data[LOCK + 8] > sim_flash_data[LOCK + STORAGE_SECTOR + 8] ? LOCK : LOCK + STORAGE_SECTOR;
	memcpy(seed, sim_flash_data + newer + 16, sizeof seed);
	CHECK(cp_lock_wipe());
	CHECK(!has(LOCK, LOCK + 0x3000u, seed, sizeof seed));
	CHECK(!has(map.settings_addr, map.settings_addr + map.settings_size, secret, sizeof secret));
	CHECK(!has(map.journal_addr, map.journal_addr + 2u * STORAGE_SECTOR, secret, sizeof secret));
	cp_lock_init();
	CHECK(!cp_lock_set());
}

// A password changed is gone from the flash: neither copy of the record still holds its verifier
static void test_change_leaves_no_old(void)
{
	fresh();
	CHECK(set("first111") == CP_LOCK_OK);
	convert();
	uint8_t old_hash[32];
	uint32_t newer = sim_flash_data[LOCK + 8] > sim_flash_data[LOCK + STORAGE_SECTOR + 8] ? LOCK : LOCK + STORAGE_SECTOR;
	memcpy(old_hash, sim_flash_data + newer + 48, sizeof old_hash);
	CHECK(set("second22") == CP_LOCK_OK);
	CHECK(!has(LOCK, LOCK + 2u * STORAGE_SECTOR, old_hash, sizeof old_hash));
}

// The debug link's storage read shows the journal only while its copy is the settings ring's or the codeplug's, never
// a sector of an area this firmware doesn't know (another line's key store)
static void test_journal_read(void)
{
	fresh();
	static uint8_t b[STORAGE_SECTOR];
	uint32_t jr = map.journal_addr;
	CHECK(storage_debug_read_allowed(jr, 2u * STORAGE_SECTOR));	// blank
	memset(b, 0x11, sizeof b);
	CHECK(storage_sector_write(map.settings_addr, b));
	CHECK(storage_debug_read_allowed(jr, 2u * STORAGE_SECTOR));
	memset(b, 0x22, sizeof b);
	CHECK(storage_sector_write(FL + 0x40000u, b));			// a codeplug sector
	CHECK(storage_debug_read_allowed(jr, 2u * STORAGE_SECTOR));
	memset(b, 0x33, sizeof b);
	CHECK(storage_sector_write_raw(LOCK + 0x3000u, b));	// above the lock area (where E keeps its keys): refused
	CHECK(!storage_debug_read_allowed(jr, 2u * STORAGE_SECTOR) && !storage_debug_read_allowed(jr + STORAGE_SECTOR, 16));
	CHECK(storage_debug_read_allowed(map.settings_addr, 16));	// the ring itself stays readable
}

// The record's two copies: one torn, the other counts. A change writes both, so that is the new password too
static void test_record_copies(void)
{
	fresh();
	CHECK(set("first111") == CP_LOCK_OK);
	convert();
	CHECK(set("second22") == CP_LOCK_OK);
	// The copy just written torn: the one before it counts
	uint32_t newer = sim_flash_data[LOCK + 8] > sim_flash_data[LOCK + STORAGE_SECTOR + 8] ? LOCK : LOCK + STORAGE_SECTOR;
	sim_flash_data[newer + 50] ^= 0x01u;
	cp_lock_init();
	CHECK(cp_lock_set() && give("first111") == CP_LOCK_WRONG && give("second22") == CP_LOCK_OK);
	CHECK(storage_scramble_mode() == STORAGE_SCR_ON && reads_plain());
}

// An unlock lasts one programming session: host bytes renew it, CP_LOCK_SESSION_MS of silence, a wrong password or the
// port opening or closing ends it, and one that ran out isn't renewed by the next host's bytes
static void test_session(void)
{
	fresh();
	CHECK(set("sess1234") == CP_LOCK_OK);
	convert();					// minutes on the radio, the CPS's heartbeat holding it
	CHECK(give("sess1234") == CP_LOCK_OK && !cp_lock_locked());
	for (int i = 0; i < 10; i++) {
		now_ms += CP_LOCK_SESSION_MS - 1u;	// a heartbeat just inside each window
		cp_lock_touch(now_ms);
		CHECK(!cp_lock_locked());
	}
	now_ms += CP_LOCK_SESSION_MS + 1u;		// the CPS closed
	cp_lock_touch(now_ms);				// the next program's first byte
	CHECK(cp_lock_locked());

	CHECK(give("sess1234") == CP_LOCK_OK);
	now_ms += 3u * CP_LOCK_SESSION_MS;		// a long command running on the radio
	cp_lock_hold(now_ms);				// its reply
	now_ms += 10u;
	cp_lock_touch(now_ms - 20u);			// a caller's now from before the reply
	CHECK(!cp_lock_locked());
	CHECK(give("wrong123") == CP_LOCK_WRONG && cp_lock_locked());

	CHECK(give("sess1234") == CP_LOCK_OK);
	cp_lock_port(true);
	CHECK(cp_lock_locked());
	CHECK(give("sess1234") == CP_LOCK_OK);
	cp_lock_port(false);
	CHECK(cp_lock_locked());
}

// W2WFP: the guard mode. Reads only, writes only, or both (the default, and what a 2.3.0 record means); kept over a
// restart, the codeplug scrambled in every mode, nothing open while unlocked, a bad mode refused, gone with the password
static void test_modes(void)
{
	static const uint8_t modes[] = { CP_LOCK_READ, CP_LOCK_WRITE, CP_LOCK_BOTH };
	for (size_t i = 0; i < sizeof modes; i++) {
		fresh();
		uint8_t m = modes[i];
		CHECK(cp_lock_change_mode((const uint8_t *)"pass1234", 8, m) == CP_LOCK_OK);
		convert();
		CHECK(cp_lock_mode() == m && !cp_lock_read_locked() && !cp_lock_write_locked());	// whoever set it goes on
		cp_lock_init();
		CHECK(cp_lock_mode() == m && cp_lock_locked());
		CHECK(cp_lock_read_locked() == ((m & CP_LOCK_READ) != 0));
		CHECK(cp_lock_write_locked() == ((m & CP_LOCK_WRITE) != 0));
		CHECK(storage_scramble_mode() == STORAGE_SCR_ON);
		CHECK(cp_lock_change_mode((const uint8_t *)"other123", 8, CP_LOCK_BOTH) == CP_LOCK_WRONG);	// locked
		CHECK(give("pass1234") == CP_LOCK_OK && !cp_lock_read_locked() && !cp_lock_write_locked());
	}
	CHECK(cp_lock_change_mode((const uint8_t *)"pass1234", 8, 0) == CP_LOCK_BAD);
	CHECK(cp_lock_change_mode((const uint8_t *)"pass1234", 8, 0x04u) == CP_LOCK_BAD);
	CHECK(cp_lock_mode() == CP_LOCK_BOTH);	// the last one, unchanged by the refusals
	CHECK(cp_lock_change_mode((const uint8_t *)"pass1234", 8, CP_LOCK_WRITE) == CP_LOCK_OK && cp_lock_mode() == CP_LOCK_WRITE);
	CHECK(set("pass5678") == CP_LOCK_OK && cp_lock_mode() == CP_LOCK_BOTH);	// cp_lock_change guards both
	// A record written by 2.3.0 (no open bits): both guarded
	fresh();
	CHECK(set("pass1234") == CP_LOCK_OK);
	convert();
	for (uint32_t u = 0; u < 2u; u++) {
		CHECK((sim_flash_data[LOCK + u * STORAGE_SECTOR + 5] & 0x06u) == 0);
	}
	cp_lock_init();
	CHECK(cp_lock_read_locked() && cp_lock_write_locked());
	CHECK(give("pass1234") == CP_LOCK_OK && cp_lock_change_mode((const uint8_t *)"pass1234", 8, CP_LOCK_READ) == CP_LOCK_OK);
	CHECK(cp_lock_remove() == CP_LOCK_OK);
	convert();
	cp_lock_init();
	CHECK(cp_lock_mode() == 0 && !cp_lock_locked() && !cp_lock_read_locked() && !cp_lock_write_locked());
}

int main(void)
{
	test_none();
	test_set_scrambles();
	test_misses();
	test_misses_restart();
	test_cuts();
	test_wipe();
	test_wipe_leaves_nothing();
	test_change_leaves_no_old();
	test_journal_read();
	test_record_copies();
	test_session();
	test_modes();
	if (failures != 0) {
		printf("cpLockTest: %d failed\n", failures);
		return 1;
	}
	printf("cpLockTest: all passed\n");
	return 0;
}

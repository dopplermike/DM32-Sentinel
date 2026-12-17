// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP: the codeplug password (docs/spec/codeplug-lock.md). With one set, nothing on the PC side (the cable, the
// network, the debug link over the air) reads or writes the codeplug, the settings region or the radio's memory, or
// starts a firmware update, until the password is given, once per power-on. While one is set the codeplug is stored
// scrambled (storage.h). A lost password is not recovered: the radio is wiped (codeplug, settings and the password)
// and can be programmed again. Its own record in the flash map's lock area (hal_flash_map_t.lock_*), the same in the
// P and E lines, so a radio locked on one stays locked on the other
#ifndef RFOUNDRY_CP_LOCK_H
#define RFOUNDRY_CP_LOCK_H

#include <stdbool.h>
#include <stdint.h>

#define CP_LOCK_PW_MIN		4
#define CP_LOCK_PW_MAX		32
#define CP_LOCK_SESSION_MS	4000u	// host silence that ends an unlock; a connected CPS sends a status each second
#define CP_LOCK_TRIES		5	// wrong passwords in a row before the wait
#define CP_LOCK_WAIT_MS		30000u	// the wait, doubled with each further miss up to CP_LOCK_WAIT_MAX_MS
#define CP_LOCK_WAIT_MAX_MS	600000u

// Power-on, after storage_init and before anything reads the codeplug: the record read, the scrambling configured, an
// interrupted conversion found where it stopped. Locked again, the misses forgotten
void cp_lock_init(void);
// The board has a lock area (the feature works)
bool cp_lock_available(void);
// A password is set
bool cp_lock_set(void);
// A password is set and has not been given since power-on: the PC side is refused, apart from what the mode leaves
// open (cp_lock_read_locked, cp_lock_write_locked)
bool cp_lock_locked(void);
// W2WFP: what the password guards, CP_LOCK_READ | CP_LOCK_WRITE (0: none set). Either way the radio's memory, settings
// region, stub, firmware updates, network views and controls need the password: the mode only opens the codeplug's own
// reads (CPS read, TFTP get) or writes (CPS write, TFTP put). A record from 2.3.0 guards both, and a 2.3.0 build reads a
// newer record as guarding both
#define CP_LOCK_READ		0x01u
#define CP_LOCK_WRITE		0x02u
#define CP_LOCK_BOTH		(CP_LOCK_READ | CP_LOCK_WRITE)
uint8_t cp_lock_mode(void);
// Locked, and the codeplug's reads are guarded: refuse them
bool cp_lock_read_locked(void);
// Locked, and the codeplug's writes are guarded: refuse them
bool cp_lock_write_locked(void);
// Scrambling or unscrambling the codeplug (after a set or a remove): codeplug writes from the PC wait
bool cp_lock_busy(void);
// How far the conversion is, 0..100
uint8_t cp_lock_progress(void);

enum {
	CP_LOCK_OK = 0,
	CP_LOCK_WRONG,		// not the password (or locked, for a change)
	CP_LOCK_WAIT,		// too many misses: try again after cp_lock_wait_ms()
	CP_LOCK_BAD,		// a length out of range, or no lock area
	CP_LOCK_FAILED,		// the record couldn't be written
	CP_LOCK_BUSY,		// a conversion is running
};
// The password given: unlocked until the next power-on. now: hal_millis()
uint8_t cp_lock_unlock(const uint8_t *pw, uint8_t len, uint32_t now);
// Set a new password (needs the radio unlocked, or none set). The first one starts scrambling the codeplug; whoever set
// it may go on programming
uint8_t cp_lock_change(const uint8_t *pw, uint8_t len);
// The same, guarding mode (CP_LOCK_READ, CP_LOCK_WRITE or both; cp_lock_change guards both). 0 or another bit: BAD
uint8_t cp_lock_change_mode(const uint8_t *pw, uint8_t len, uint8_t mode);
// Remove the password (needs the radio unlocked): the codeplug is unscrambled
uint8_t cp_lock_remove(void);
// How long until another try is taken, ms (0: now)
uint32_t cp_lock_wait_ms(uint32_t now);
// The wipe, locked or not: the codeplug range erased, then the record. The caller resets the settings and restarts.
// Slow (every sector of the range that isn't blank)
bool cp_lock_wipe(void);
// The housekeeping task: one step of a conversion
void cp_lock_poll(void);
// Host traffic: an unlock lasts while bytes keep coming, CP_LOCK_SESSION_MS of silence ends it
void cp_lock_touch(uint32_t now);
// A host command just finished: its time on the radio (a sector erase) doesn't count as silence
void cp_lock_hold(uint32_t now);
// The host port opened or closed: a given password lasts one programming session, so any change locks the radio again
void cp_lock_port(bool open);

// The verifier: hash = SHA-256 chained 4096 times over the salt and the password (for the tests)
#define CP_LOCK_ROUNDS		4096u
void cp_lock_hash(const uint8_t salt[16], const uint8_t *pw, uint8_t len, uint8_t out[32]);
// E line: a verifier found in its key store moves here at first start (codeplug-lock.md 5)
bool cp_lock_adopt(const uint8_t salt[16], const uint8_t hash[32]);

#endif

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP: the codeplug password on the debug link (DL_CMD_CPLOCK, docs/spec/debuglink.md 3.35, codeplug-lock.md 3).
// Open while locked: it is how the CPS gives the password, or wipes a radio whose password is lost
#include "config.h"
#if CONFIG_CP_LOCK	// the whole file
#include "debuglink/debuglink.h"
#include "debuglink/debuglink_proto.h"
#include "codeplug/cp_lock.h"
#include "hal_time.h"
#include "ui/ui_svc.h"

static size_t status(uint8_t *out, uint8_t st)
{
	out[0] = st;
	return 1;
}

size_t debuglink_cmd_cplock(const uint8_t *req, uint16_t len, uint8_t *out, size_t cap)
{
	uint32_t now = hal_millis();

	if (len < 1u || cap < 7u) {
		return status(out, DL_ST_BAD_ARG);
	}
	if (!cp_lock_available()) {
		return status(out, DL_ST_UNAVAILABLE);
	}
	switch (req[0]) {
	case DL_CPLOCK_STATUS: {	// -> set u8, locked u8, wait in seconds u8 (255: longer), busy u8, progress u8, mode u8
		uint32_t w = (cp_lock_wait_ms(now) + 999u) / 1000u;
		out[0] = DL_ST_OK;
		out[1] = cp_lock_set() ? 1u : 0u;
		out[2] = cp_lock_locked() ? 1u : 0u;
		out[3] = (uint8_t)(w > 255u ? 255u : w);
		out[4] = cp_lock_busy() ? 1u : 0u;
		out[5] = cp_lock_progress();
		out[6] = cp_lock_mode();	// W2WFP: CP_LOCK_READ | CP_LOCK_WRITE, 0 none set (a 2.3.0 CPS reads 6 bytes)
		return 7;
	}
	case DL_CPLOCK_UNLOCK:	// password length u8, the password -> result u8 (CP_LOCK_*). SET: then mode u8 (absent: both)
	case DL_CPLOCK_SET: {
		if (len < 2u || req[1] > len - 2u) {
			return status(out, DL_ST_BAD_ARG);
		}
		uint16_t end = (uint16_t)(2u + req[1]);
		uint8_t mode = (req[0] == DL_CPLOCK_SET && len > end) ? req[end] : CP_LOCK_BOTH;
		uint8_t r = req[0] == DL_CPLOCK_UNLOCK ? cp_lock_unlock(req + 2, req[1], now) :
							 cp_lock_change_mode(req + 2, req[1], mode);
		out[0] = DL_ST_OK;
		out[1] = r;
		return 2;
	}
	case DL_CPLOCK_REMOVE:
		out[0] = DL_ST_OK;
		out[1] = cp_lock_remove();
		return 2;
	case DL_CPLOCK_WIPE:	// the whole radio, then a restart: the reply goes first
		if (debuglink_transmitting()) {
			return status(out, DL_ST_REFUSED);
		}
		return status(out, ui_svc_wipe() ? DL_ST_OK : DL_ST_BUSY);
	default:
		return status(out, DL_ST_BAD_ARG);
	}
}
#endif	// CONFIG_CP_LOCK

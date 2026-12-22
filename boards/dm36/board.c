// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Shared display and init match section 7; bezel insets remain unverified.
#include "board.h"
#include "config.h"
#if CONFIG_GPS
#error "This board has no GPS module"
#endif
#include "dm32.h"
#include "platform.h"
#include "hrc_afsk.h"
#include "hrc_bcast.h"
#if CONFIG_BCAST_FM
#include "bcast/rda5807m/rda5807m_hal.h"
#endif
#if CONFIG_NET_PPP
#include "hostlink/hostlink_ppp.h"
#endif
#if CONFIG_RX_EXT
static bool rx_ext_on;
#endif
#include "bands.h"
// Five of the calibration's nine power steps (BOARD_POWER_CAL_STEPS in pins.h). Labels are nominal: absolute output
// power at each setting needs a wattmeter (hardware-dm36.md 8)
static const char *const power_names[] = { "L-", "L", "M", "M+", "H" };
#include "../dm32/board_keys.h"
const hal_flash_map_t board_flash_map = {
	.settings_addr = 0x711000u,
	.settings_size = 0x008000u,	// 8 sectors
	.journal_addr = 0x719000u,	// 2 sectors
	.satellite_addr = CONFIG_SATELLITE_TLE ? 0x71B000u : 0u,
	.satellite_size = CONFIG_SATELLITE_TLE ? 0x003000u : 0u,
	.openfw_eeprom = 0x700000u,
	.openfw_flash = 0x720000u,
	.openfw_end = 0xE00000u,
	.calibration_addr = 0,
	.calibration_size = 0,
	.native_addr = 0xF00000u,
	.native_size = 0x100000u,
};

#if CONFIG_AIR
// Measured on this radio's receive path from the live P25 control channel (hardware-dm36.md 8.3): the flat tap
// leaves too little of the band and the DM-32's inverse overdrives it; this filter opens the 4-level eye. Fitted on
// a 20 s discriminator capture with the P25 bench receiver during P25 bench work, with a temporary FD6818 AF level of
// B2F4 (510 of 792 TSBK blocks valid); the board's DMR setting stays B2F8
static const int16_t copy_eq[8] = { 47, -3033, 4342, 14116, 1035, 1561, -2847, 1161 };
const hal_baseband_t dm36_copy = HRC_BASEBAND(3200u, copy_eq, 8, 3);
#endif

const board_t board = {
	.name = "Baofeng DM-36",
#include "../dm32/board_fields.h"
#if CONFIG_AIR
	.baseband = &dm36_copy,
#endif
};

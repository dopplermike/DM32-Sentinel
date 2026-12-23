// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 The DM32 Sentinel Contributors
// The FM receiver's audio for the pager's tone decoder and the MDC-1200 decoder (docs/spec/paging.md 2.2,
// docs/spec/mdc1200.md 6): on a channel that has one, the board's FM receive audio path (the HR_C7000's copy on the
// DM-32, hal_afsk.h) is started by the radio task and drained here, and each block goes to whichever decoders are on.
// One drain serves both, so a channel that pages and carries MDC costs one audio path, not two.
#ifndef CORE_RADIO_FM_AUDIO_H
#define CORE_RADIO_FM_AUDIO_H

#include <stdint.h>
#include <stdbool.h>
#include "config.h"
#include "mdc/mdc1200.h"

// The selected FM channel wants MDC decoding when explicitly configured, or when
// monitor mode is enabled and it is a programmed receive-only memory. No TX setting changes.
static inline bool fm_audio_mdc_selected(uint8_t mode, bool monitor, bool memory, bool rx_only)
{
	return mode != 0 || (monitor && memory && rx_only);
}

// The channel wants the FM audio (it is FM, with a pager or MDC receive in force). Takes effect on the next service,
// which starts or stops the board's path
void fm_audio_want(bool on);
bool fm_audio_active(void);
// The radio task, every poll: start or stop the path, drain what it has and feed the decoders
void fm_audio_service(uint32_t now_ms);
// A burst the MDC decoder has just read: true once, and it is cleared. CONFIG_MDC builds only
bool fm_audio_take_mdc(mdc_frame_t *f);
// Counters for the debug link: blocks read, starts the board refused
void fm_audio_stats(uint32_t *blocks, uint32_t *refusals);

#endif

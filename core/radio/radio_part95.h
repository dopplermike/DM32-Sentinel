// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP P line (docs/spec/w2wfp.md 53): the FRS/GMRS frequencies of 47 CFR Part 95, which RadioWorks' public builds
// transmit on in FM only (CONFIG_PART95_FM_ONLY). Pure, so the radio core and the host tests share it
#ifndef RADIO_PART95_H
#define RADIO_PART95_H

#include <stdbool.h>
#include <stdint.h>

// FRS/GMRS 1-7 and 15-22 and the GMRS repeater outputs run 462.550-462.725 MHz, FRS 8-14 and the GMRS repeater
// inputs 467.550-467.725 MHz, every 12.5 kHz. Both ends are channels, so the bounds are inclusive
#define RADIO_PART95_462_LO_HZ	462550000u
#define RADIO_PART95_462_HI_HZ	462725000u
#define RADIO_PART95_467_LO_HZ	467550000u
#define RADIO_PART95_467_HI_HZ	467725000u

static inline bool radio_part95_hz(uint32_t hz)
{
	return (hz >= RADIO_PART95_462_LO_HZ && hz <= RADIO_PART95_462_HI_HZ) ||
	       (hz >= RADIO_PART95_467_LO_HZ && hz <= RADIO_PART95_467_HI_HZ);
}

#endif

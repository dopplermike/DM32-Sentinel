#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
# Copyright (c) 2026 The DM32 Sentinel Contributors
set -eu
# Verify the opt-out path and then build the alpha with the same flags for
# compilation, size and stack checks.
make BOARD=dm32 BUILD=build/sentinel-control CONFIG_MDC_MONITOR=n
make BOARD=dm32 BUILD=build/sentinel-control CONFIG_MDC_MONITOR=n stack-check
make BOARD=dm32 SENTINEL_ALPHA=y CONFIG_MDC_MONITOR=y print-config > build/sentinel-alpha-features.txt
for feature in FM PAGER MDC MDC_MONITOR GPS GPS_SKY SCAN P25 P25_PHASE2 RX_EXT; do
    grep -Fx "$feature=y" build/sentinel-alpha-features.txt
done
make BOARD=dm32 SENTINEL_ALPHA=y CONFIG_MDC_MONITOR=y
make BOARD=dm32 SENTINEL_ALPHA=y CONFIG_MDC_MONITOR=y size
make BOARD=dm32 SENTINEL_ALPHA=y CONFIG_MDC_MONITOR=y stack-check

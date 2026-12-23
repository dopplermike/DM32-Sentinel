#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
# Copyright (c) 2026 The DM32 Sentinel Contributors
# Compile prototype objects without changing the firmware image.
set -eu
mkdir -p build/map-engine
for module in map_pack map_view; do
    csky-elf-gcc -mcpu=ck803s -mlittle-endian -mno-high-registers -msoft-float \
        -Os -std=c11 -Wall -Wextra -Werror -Wconversion -Wsign-conversion -fstack-usage \
        -c "core/map/$module.c" -o "build/map-engine/$module.o"
done
csky-elf-size build/map-engine/*.o
cat build/map-engine/*.su

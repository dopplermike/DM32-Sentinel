#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
# The desktop CPS's tests: fixtures from rfoundry (Python), every radio's picture (radio_images_test.py), the scaled screenshots (shots_test.py), the rfoundry tool zip of the manual install kit (toolzip_test.py), the firmware download links (firmware_links_test.py; the network check only with RFOUNDRY_LINK_CHECK=1), the app catalogs and release data (i18n_test.py, release_test.py, glossary_test.py), then the JavaScript modules against them (Node 20+).
#   desktop/test/run.sh
set -eu
cd "$(dirname "$0")/../.."
OUT=${RFOUNDRY_DESKTOP_FIXTURES:-build/desktop-tests}
python3 desktop/test/fixtures.py "$OUT"
python3 desktop/test/radio_images_test.py
python3 desktop/test/shots_test.py
python3 desktop/test/features_test.py
python3 desktop/test/toolzip_test.py
python3 desktop/test/firmware_links_test.py
python3 desktop/test/i18n_test.py
python3 desktop/test/release_test.py
python3 desktop/test/glossary_test.py
RFOUNDRY_DESKTOP_FIXTURES="$OUT" python3 desktop/test/flash_cta_test.py
RFOUNDRY_DESKTOP_FIXTURES="$OUT" node --test desktop/test/*.test.mjs

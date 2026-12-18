# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""W2WFP: the codeplug password on the radio (docs/spec/codeplug-lock.md, debuglink.md 3.35). Sets a password, waits for
the codeplug's scrambling, checks the status, removes it and waits for the unscrambling. The radio's codeplug reads the
same before and after. The locked state needs a restart, which the bench can't give without the owner: run
test_locked_after_restart by hand after a power cycle, with RFOUNDRY_HIL_CPLOCK_PW set to the password."""
import os
import time

import pytest

from rfoundry_debug import CPLOCK, STORAGE, ST_LOCKED, DebugLinkError
import rfoundry_hil

PW = b"HilTest9"
STATUS, UNLOCK, SET, REMOVE = 1, 2, 3, 4


def status(radio):
    try:
        r = radio.link.request(CPLOCK, bytes([STATUS]))
    except DebugLinkError as e:
        if e.status in (1, 4):
            rfoundry_hil.skip("not_built", "firmware without the codeplug password (CONFIG_CP_LOCK off, or no lock area)")
        raise
    return {"set": r[0] == 1, "locked": r[1] == 1, "wait": r[2], "busy": r[3] == 1, "progress": r[4]}


def wait_done(radio, limit_s=600):
    end = time.time() + limit_s
    while time.time() < end:
        st = status(radio)
        if not st["busy"]:
            return st
        time.sleep(2)
    pytest.fail("the conversion didn't finish")


@pytest.mark.feature("cp_lock")
def test_set_scramble_remove(radio):
    st = status(radio)
    if st["set"]:
        rfoundry_hil.skip("state", "this radio already has a codeplug password: remove it first")
    before = radio.link.request(STORAGE, bytes([0]))
    assert radio.link.request(CPLOCK, bytes([SET, len(PW)]) + PW)[0] == 0
    st = wait_done(radio)
    assert st["set"] and not st["locked"]	# whoever set it goes on
    assert radio.link.request(CPLOCK, bytes([REMOVE]))[0] == 0
    st = wait_done(radio)
    assert not st["set"]
    assert radio.link.request(STORAGE, bytes([0])) == before


@pytest.mark.feature("cp_lock")
def test_locked_after_restart(radio):
    pw = os.environ.get("RFOUNDRY_HIL_CPLOCK_PW")
    st = status(radio)
    if not st["locked"] or not pw:
        rfoundry_hil.skip("state", "needs a radio restarted with a password set and RFOUNDRY_HIL_CPLOCK_PW")
    with pytest.raises(DebugLinkError) as e:
        radio.link.request(STORAGE, bytes([1]) + bytes(8))
    assert e.value.status == ST_LOCKED
    assert radio.link.request(CPLOCK, bytes([UNLOCK, len(pw)]) + pw.encode())[0] == 0
    assert not status(radio)["locked"]

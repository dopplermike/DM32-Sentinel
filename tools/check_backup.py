#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""Check read-only program and data flash backups against a board's registry facts.

    tools/check_backup.py --board ID PROGRAM.bin DATA.bin --probe PROBE.txt
    tools/check_backup.py --board ID PROGRAM.bin DATA.bin --jedec 852018
    tools/check_backup.py --self-test

The checks come from boards/<id>/board.toml and its flash map: the expected backup sizes, the allowed data
flash JEDEC ID, the factory calibration page, and every [[flash.protect]] range. A raw backup does not store
the JEDEC ID, so give the output of `stub/stubtool.py PORT --board ID --probe` with --probe, or give the ID
with --jedec.

Needs Python 3.11 or later (tomllib, through tools/boards.py). This tool reads local files only. It never
opens a serial port or writes a file or a radio.
"""
import argparse
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import boards  # noqa: E402  (the board registry and flash map parser)

CAL_FIRST = 0x1000
CAL_PAGE_SIZE = 0x1000


class CheckError(Exception):
    pass


def parse_jedec(value):
    """Three-byte JEDEC ID as lowercase hex, accepting spaces, colons or dashes."""
    text = re.sub(r"[^0-9A-Fa-f]", "", value or "")
    if len(text) != 6:
        raise CheckError("JEDEC ID must have 3 bytes (6 hex digits), got %r" % value)
    return text.lower()


def jedec_from_probe(text):
    """The data flash (q128) JEDEC ID in stubtool --probe output, or the only JEDEC ID in the text."""
    rows = re.findall(r"(?im)^\s*q128\s+JEDEC\s+([0-9A-Fa-f]{6})\b", text)
    if rows:
        found = {x.lower() for x in rows}
        if len(found) != 1:
            raise CheckError("probe text has more than one q128 JEDEC ID")
        return rows[0].lower()
    found = {x.lower() for x in re.findall(r"(?i)\bJEDEC(?:\s+ID)?\s*[:=]?\s*([0-9A-Fa-f]{6})\b", text)}
    if not found:
        raise CheckError("no JEDEC ID in the probe text (expected a q128 JEDEC line)")
    if len(found) != 1:
        raise CheckError("probe text has more than one JEDEC ID; give --jedec instead")
    return found.pop()


def jedec_size(jedec):
    """Bytes a 3-byte SPI NOR JEDEC ID names, as drivers/flash/spi_nor reads the capacity code."""
    code = int(jedec[4:6], 16)
    if 0x10 <= code <= 0x18:
        return 1 << code
    if 0x19 <= code <= 0x22:
        return 0x1000000
    return None


def calibration_pages(data, area, page_id):
    """Addresses of pages whose last byte is page_id, in the range the firmware scans."""
    return [a for a in range(CAL_FIRST, area, CAL_PAGE_SIZE)
            if a + CAL_PAGE_SIZE <= len(data) and data[a + CAL_PAGE_SIZE - 1] == page_id]


def load_facts(board_id):
    """The backup rules for one board, read from its board.toml and flash map."""
    board_dir = os.path.join(ROOT, "boards", board_id)
    path = os.path.join(board_dir, "board.toml")
    if not os.path.isfile(path):
        raise CheckError("unknown board %r (no boards/%s/board.toml)" % (board_id, board_id))
    d = boards._read_toml(path)
    fl = d.get("flash", {})
    stub = fl.get("stub", {})
    backup = fl.get("backup", {})
    progmem = stub.get("progmem")
    data_size = backup.get("spi_size")
    if not progmem or not data_size:
        raise CheckError("board %r does not give [flash.stub] progmem and [flash] backup.spi_size" % board_id)
    cal = stub.get("calibration")
    if cal is not None and ("area" not in cal or "page_id" not in cal):
        raise CheckError("board %r: [flash.stub] calibration needs area and page_id" % board_id)
    hil = d.get("hil", {})
    jedecs = [parse_jedec(v) for v in hil.get("flash_jedec", [])]
    fmap = boards.flash_map(board_dir)
    openfw = None
    if fmap.get("openfw_eeprom") and fmap.get("openfw_end"):
        openfw = (fmap["openfw_eeprom"], fmap["openfw_end"])
    return {
        "id": board_id,
        "name": d.get("name", board_id),
        "progmem": progmem,
        "data_size": data_size,
        "jedec": jedecs,
        "calibration": cal,
        "protect": list(fl.get("protect", [])),
        "openfw": openfw,
    }


def check(facts, program, data, jedec=None, jedec_source=""):
    """Return (ok, rows) where each row is (status, message). Reads the given bytes only."""
    rows = []
    ok = True

    def add(status, message):
        nonlocal ok
        rows.append((status, message))
        if status == "FAIL":
            ok = False

    if len(program) == facts["progmem"]:
        add("PASS", "program backup size 0x%X bytes" % len(program))
    else:
        add("FAIL", "program backup size 0x%X bytes (expected 0x%X)" % (len(program), facts["progmem"]))
    if len(data) == facts["data_size"]:
        add("PASS", "data backup size 0x%X bytes" % len(data))
    else:
        add("FAIL", "data backup size 0x%X bytes (expected 0x%X)" % (len(data), facts["data_size"]))

    if not jedec:
        add("FAIL", "JEDEC ID not supplied (use --probe FILE or --jedec ID)")
    else:
        source = " from %s" % jedec_source if jedec_source else ""
        if facts["jedec"]:
            if jedec in facts["jedec"]:
                add("PASS", "data flash JEDEC %s%s matches board.toml [hil] flash_jedec" % (jedec, source))
            else:
                add("FAIL", "data flash JEDEC %s%s does not match board.toml [hil] flash_jedec %s"
                    % (jedec, source, ", ".join(facts["jedec"])))
        else:
            add("INFO", "data flash JEDEC %s%s; board.toml has no [hil] flash_jedec" % (jedec, source))
        cap = jedec_size(jedec)
        if cap is None:
            add("FAIL", "JEDEC %s has an unknown capacity code" % jedec)
        elif cap == len(data):
            add("PASS", "JEDEC capacity code 0x%s gives 0x%X bytes, matching the data backup"
                % (jedec[4:6], cap))
        else:
            add("FAIL", "JEDEC capacity code 0x%s gives 0x%X bytes, but the data backup is 0x%X bytes"
                % (jedec[4:6], cap, len(data)))

    cal = facts["calibration"]
    cal_pages = []
    if cal:
        cal_pages = calibration_pages(data, cal["area"], cal["page_id"])
        if cal_pages:
            add("PASS", "calibration page tagged %d at 0x%X (below 0x%X)"
                % (cal["page_id"], cal_pages[0], cal["area"]))
            if len(cal_pages) > 1:
                add("INFO", "other pages tagged %d at %s (the firmware uses the first)"
                    % (cal["page_id"], ", ".join("0x%X" % a for a in cal_pages[1:])))
        else:
            add("FAIL", "no calibration page tagged %d below 0x%X" % (cal["page_id"], cal["area"]))
    else:
        add("INFO", "board.toml has no [flash.stub] calibration page")

    memories = {"data": data, "progmem": program}
    valid = []
    if not facts["protect"]:
        add("INFO", "board.toml has no [[flash.protect]] ranges")
    for p in facts["protect"]:
        mem = p.get("mem")
        lo, hi = p.get("start"), p.get("end")
        what = p.get("what", "")
        if mem not in memories:
            add("FAIL", "protected %s range 0x%X-0x%X has no backup file to check" % (mem, lo or 0, hi or 0))
            continue
        img = memories[mem]
        if lo is None or hi is None or not 0 <= lo < hi:
            add("FAIL", "protected %s range 0x%X-0x%X is empty or reversed" % (mem, lo or 0, hi or 0))
            continue
        if hi > len(img):
            add("FAIL", "protected %s range 0x%X-0x%X is past the 0x%X-byte backup" % (mem, lo, hi, len(img)))
            continue
        used = len(img[lo:hi]) - img[lo:hi].count(0xFF)
        add("PASS", "protected %s 0x%X-0x%X fits the backup (%d bytes not 0xFF)%s"
            % (mem, lo, hi, used, ": " + what if what else ""))
        if used == 0:
            add("INFO", "protected %s range 0x%X-0x%X is all 0xFF in this backup" % (mem, lo, hi))
        valid.append((mem, lo, hi))

    for i, (m, lo, hi) in enumerate(valid):
        for m2, lo2, hi2 in valid[:i]:
            if m == m2 and lo < hi2 and lo2 < hi:
                add("FAIL", "protected %s ranges 0x%X-0x%X and 0x%X-0x%X overlap" % (m, lo2, hi2, lo, hi))

    openfw = facts["openfw"]
    if openfw:
        o0, o1 = openfw
        overlaps = [(lo, hi) for m, lo, hi in valid if m == "data" and lo < o1 and o0 < hi]
        if overlaps:
            add("FAIL", "protected data range overlaps the open-firmware region 0x%X-0x%X" % (o0, o1))
        else:
            add("PASS", "no protected data range overlaps the open-firmware region 0x%X-0x%X" % (o0, o1))
        if cal and cal_pages:
            page = cal_pages[0]
            if any(m == "data" and lo <= page < hi for m, lo, hi in valid):
                add("PASS", "calibration page 0x%X is inside a protected data range" % page)
            else:
                add("FAIL", "calibration page 0x%X is outside every protected data range" % page)
        if len(data) >= o0:
            below = data[:o0].rstrip(b"\xff")
            if below:
                add("INFO", "data flash below 0x%X has data through 0x%X" % (o0, len(below) - 1))
            else:
                add("INFO", "data flash below 0x%X is blank" % o0)
        if len(data) >= o1:
            if data[o0:o1].count(0xFF) == o1 - o0:
                add("INFO", "open-firmware region 0x%X-0x%X is blank" % (o0, o1))
            else:
                add("INFO", "open-firmware region 0x%X-0x%X has non-0xFF bytes" % (o0, o1))
    elif cal and cal_pages:
        page = cal_pages[0]
        if any(m == "data" and lo <= page < hi for m, lo, hi in valid):
            add("PASS", "calibration page 0x%X is inside a protected data range" % page)
        else:
            add("FAIL", "calibration page 0x%X is outside every protected data range" % page)
    return ok, rows


def self_test():
    fails = []
    prog_size, data_size = 0x100000, 0x1000000
    facts = {
        "id": "fixture", "name": "Fixture radio",
        "progmem": prog_size, "data_size": data_size,
        "jedec": ["852018"],
        "calibration": {"area": 0xC9000, "page_id": 2},
        "protect": [
            {"mem": "data", "start": 0, "end": 0xC9000, "what": "pool"},
            {"mem": "data", "start": 0x6DC000, "end": 0x6E8000, "what": "sparse"},
        ],
        "openfw": (0x700000, 0xE00000),
    }

    def images(cal=0x78000):
        data = bytearray(b"\xff" * data_size)
        data[0:4] = b"DATA"
        data[0x1000:0x2000] = b"\x01" * 0x1000
        data[cal + 0x100:cal + 0x108] = b"\x00\x40\x00\x47\xff\xff\xff\xff"
        data[cal + 0xFFF] = 2
        data[0x6DC000:0x6DC004] = b"SPRS"
        program = bytearray(b"\xff" * prog_size)
        program[:4] = b"BOOT"
        return bytes(program), bytes(data)

    def expect(cond, what):
        if not cond:
            fails.append(what)

    def expect_error(fn, what):
        try:
            fn()
            fails.append("no error: " + what)
        except CheckError:
            pass

    program, data = images()
    ok, rows = check(facts, program, data, "852018")
    expect(ok, "a clean synthetic backup passes")
    expect(all(s != "FAIL" for s, _ in rows), "no FAIL row on a clean synthetic backup")
    expect(any(s == "PASS" and "0x78000" in m for s, m in rows), "calibration page found at 0x78000")

    ok, _ = check(facts, program, data, None)
    expect(not ok, "missing JEDEC ID fails")
    ok, _ = check(facts, program, data, "852019")
    expect(not ok, "wrong JEDEC ID fails")
    ok, _ = check(facts, program[:-1], data, "852018")
    expect(not ok, "short program backup fails")
    ok, _ = check(facts, program, data[:-1], "852018")
    expect(not ok, "short data backup fails")

    ok, _ = check(facts, *images(0x7A000), "852018")
    expect(ok, "a calibration page at another address inside the pool passes")

    program2, data2 = images()
    data2 = bytearray(data2)
    data2[0x78000 + 0xFFF] = 0xFF
    ok, _ = check(facts, program2, bytes(data2), "852018")
    expect(not ok, "missing calibration page fails")

    outside = dict(facts, protect=[{"mem": "data", "start": 0, "end": 0x70000, "what": "pool"},
                                   {"mem": "data", "start": 0x6DC000, "end": 0x6E8000, "what": "sparse"}])
    ok, _ = check(outside, program, data, "852018")
    expect(not ok, "calibration page outside protected ranges fails")

    overlap = dict(facts, protect=facts["protect"] + [
        {"mem": "data", "start": 0x6FF000, "end": 0x701000, "what": "overlap"},
    ])
    ok, _ = check(overlap, program, data, "852018")
    expect(not ok, "protected range overlapping the open-firmware region fails")

    expect(parse_jedec("85:20:18") == "852018", "JEDEC separators are removed")
    probe = "progmem  JEDEC 123456, first 16 bytes 00\nq128    JEDEC 852018, first 16 bytes ff\n"
    expect(jedec_from_probe(probe) == "852018", "probe parser takes the q128 JEDEC ID")
    expect_error(lambda: jedec_from_probe("no chip here"), "probe text without a JEDEC ID")
    expect_error(lambda: parse_jedec("8520"), "a short JEDEC ID")

    for f in fails:
        print("FAIL:", f)
    print("self-test: %s" % ("FAILED (%d)" % len(fails) if fails else "ok"))
    return 1 if fails else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="Check read-only program and data flash backups against a board's "
                                             "registry facts. It reads files only.")
    ap.add_argument("program", nargs="?", help="1 MiB program flash backup file")
    ap.add_argument("data", nargs="?", help="data flash backup file")
    ap.add_argument("--board", help="board id from boards/<id>/board.toml")
    ap.add_argument("--probe", help="saved output of stubtool --probe, for the data flash JEDEC ID")
    ap.add_argument("--jedec", help="data flash JEDEC ID, for example 852018")
    ap.add_argument("--self-test", action="store_true", help="check the logic on synthetic backups")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    if not (a.board and a.program and a.data):
        ap.error("give --board ID PROGRAM.bin DATA.bin, or use --self-test")
    try:
        facts = load_facts(a.board)
        with open(a.program, "rb") as f:
            program = f.read()
        with open(a.data, "rb") as f:
            data = f.read()
        jedec, source = None, ""
        if a.jedec is not None:
            jedec, source = parse_jedec(a.jedec), "--jedec"
        if a.probe is not None:
            with open(a.probe, encoding="utf-8", errors="replace") as f:
                from_probe = jedec_from_probe(f.read())
            if jedec is not None and jedec != from_probe:
                raise CheckError("--jedec %s and --probe %s disagree" % (jedec, from_probe))
            jedec, source = from_probe, a.probe
    except (CheckError, boards.RegistryError, OSError) as e:
        print("error: %s" % e, file=sys.stderr)
        return 1

    ok, rows = check(facts, program, data, jedec, source)
    print("board: %s (%s)" % (facts["id"], facts["name"]))
    print("program: %s" % a.program)
    print("data: %s" % a.data)
    for status, message in rows:
        print("%-4s %s" % (status, message))
    print("result: %s" % ("PASS" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""W2WFP: the public P line carries no encryption. Fails when the tree holds a file or setting that belongs only to the
private E line, so a cherry-pick or merge that brings one along stops at the pull request instead of reaching main.

    check_public.py [ROOT]
    check_public.py --self-test

Checks the tracked files (git ls-files), so build output and ignored files don't count. The E line's own file names
are kept here only as hashes, so this public file doesn't describe the private tree.
"""
import hashlib
import os
import re
import subprocess
import sys

# Any path with these in it is E line: the cipher directory and anything about encryption or key storage
PATH_PATTERNS = [
    r"^core/crypto/",
    r"(^|/)[^/]*(crypt|keystore)[^/]*$",
]
# First 16 hex digits of the SHA-256 of each E line file's name (the name alone, no directory). The codeplug password
# lock is P line too (owner's decision for P2.3.0, 2026-12-17)
E_NAMES = {
    "2e5075e9a4076e0f", "39152a1ad3ad53aa", "69f7866ea7f64a23", "25fa03f4d33236d2", "fdb7fff5ac1841a1",
    "8edb59e13d69d133", "5396c4344ee97c9e", "0bff4145e07f49b0", "0f2f6aff4d82fdc4", "145ef18984d5434a",
    "b9c0f06ef9bc8169", "4d5a47509ce36755", "48c98172f17a9ea3", "932dd47c6a7789fa", "e91ca60059bea647",
    "9fdecf1b5e97d20e", "0b3f2bd0a90dff4e", "47c188ceea6657a1", "3ffdff2a15f53698", "2ecda40fc0ce7da7",
}
# Settings that turn encryption on
SETTINGS = [
    (r"^\s*CONFIG_ENCRYPTION\s*\??=", "a CONFIG_ENCRYPTION setting"),
    (r"^\s*CONFIG_DMR_AES\s*\??=\s*y\b", "DMR AES turned on"),
]
INCLUDE = re.compile(r'#\s*include\s*"([^"]+)"')


def name_hash(path):
    return hashlib.sha256(path.rsplit("/", 1)[-1].encode()).hexdigest()[:16]


def e_path(path):
    return name_hash(path) in E_NAMES or any(re.search(p, path, re.IGNORECASE) for p in PATH_PATTERNS)


def tracked(root):
    out = subprocess.run(["git", "-C", root, "ls-files", "-z"], check=True, capture_output=True).stdout
    return [p for p in out.decode().split("\0") if p and not p.startswith("third_party/")]


def check(root):
    problems = []
    for f in tracked(root):
        if e_path(f):
            problems.append(f"{f}: an E line file")
            continue
        settings = f.endswith(".mk") or os.path.basename(f) == "Makefile"
        source = f.endswith((".c", ".h"))
        if not (settings or source):
            continue
        try:
            with open(os.path.join(root, f), encoding="utf-8", errors="replace") as fh:
                for n, line in enumerate(fh, 1):
                    if settings:
                        for pat, what in SETTINGS:
                            if re.search(pat, line):
                                problems.append(f"{f}:{n}: {what}")
                    m = INCLUDE.search(line) if source else None
                    if m and e_path(m.group(1)):
                        problems.append(f"{f}:{n}: an E line header included")
        except (FileNotFoundError, IsADirectoryError):
            pass
    return problems


def self_test():
    for good in ("core/dmr/dmrAes.c", "core/radio/radio_sm.c", "desktop/cps/static/js/editor/app.js", "core/radio/encoder.c"):
        assert not e_path(good), good
    for bad in ("core/crypto/x.c", "core/p25/p25_crypt.c", "tools/keystore_dump.py", "docs/spec/Encryption.md"):
        assert e_path(bad), bad
    assert len(E_NAMES) == 20
    assert re.search(SETTINGS[0][0], "CONFIG_ENCRYPTION ?= y")
    assert re.search(SETTINGS[1][0], "CONFIG_DMR_AES ?= y")
    assert not re.search(SETTINGS[1][0], "CONFIG_DMR_AES ?= n")
    print("check_public: self-test passed")


def main():
    if sys.argv[1:] == ["--self-test"]:
        self_test()
        return 0
    root = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    problems = check(root)
    for p in problems:
        print(f"check_public: {p}", file=sys.stderr)
    if problems:
        print(f"check_public: {len(problems)} E line item(s) in the public tree; keep them in the lab", file=sys.stderr)
        return 1
    print("check_public: no E line files or settings")
    return 0


if __name__ == "__main__":
    sys.exit(main())

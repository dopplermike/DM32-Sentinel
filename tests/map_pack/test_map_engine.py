# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
# Copyright (c) 2026 The DM32 Sentinel Contributors
import json
import os
import shlex
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import map_pack as mp


class MapEngineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.bin = Path(cls.temp.name) / "map_engine_test"
        compiler = shlex.split(os.environ.get("CC", "cc"))
        subprocess.run(compiler + [
            "-std=c11", "-Wall", "-Wextra", "-Werror", "-pedantic",
            "-Wconversion", "-Wsign-conversion", "-fsanitize=undefined", "-fno-sanitize-recover=all",
            "-I", str(ROOT / "core/map"),
            str(ROOT / "core/map/map_pack.c"), str(ROOT / "core/map/map_view.c"),
            str(ROOT / "tests/map_pack/map_engine_test.c"), "-o", str(cls.bin),
        ], check=True)
        fixture = json.loads((ROOT / "examples/map_pack/synthetic.geojson").read_text())
        cls.data = mp.encode(fixture)

    def check_c(self, data, mode):
        path = Path(self.temp.name) / "fixture.smap"
        path.write_bytes(data)
        subprocess.run([str(self.bin), str(path), mode], check=True, timeout=10)

    def test_renderer(self):
        self.check_c(self.data, "render")

    def test_python_c_agree(self):
        docs = [
            {"type": "FeatureCollection", "features": [
                {"type": "Feature", "properties": {"kind": "road"},
                 "geometry": {"type": "LineString", "coordinates": [[-80, 40], [-79, 41]]}}]},
            {"type": "FeatureCollection", "features": [
                {"type": "Feature", "properties": {"kind": "poi"},
                 "geometry": {"type": "MultiPoint", "coordinates": [[-180, -90], [180, 90]]}}]},
        ]
        for doc in docs:
            self.check_c(mp.encode(doc), "valid")

    def test_reject_corrupted_pack(self):
        for data in (b"", self.data[:35], self.data[:-1], self.data + b"\0",
                     self.data[:-1] + bytes([self.data[-1] ^ 1])):
            self.check_c(data, "invalid")

    def test_reject_headers_and_rechecksummed_records(self):
        for offset, value in [(4, 2), (6, 0), (8, 0), (12, 255), (16, 1)]:
            data = bytearray(self.data)
            data[offset] = value
            self.check_c(data, "invalid")
        for offset, value in [(36, 255), (37, 1), (38, 1), (39, 255), (43, 255)]:
            data = bytearray(self.data)
            data[offset] = value
            struct.pack_into("<I", data, 32, zlib.crc32(data[36:]))
            self.check_c(data, "invalid")


if __name__ == "__main__":
    unittest.main()

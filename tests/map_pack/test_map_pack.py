# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
# Copyright (c) 2026 The DM32 Sentinel Contributors
import copy
import struct
import sys
import unittest
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import map_pack as mp


def feature(kind, geometry, coords):
    return {"type": "Feature", "properties": {"kind": kind},
            "geometry": {"type": geometry, "coordinates": coords}}


def collection(*features):
    return {"type": "FeatureCollection", "features": list(features)}


FIXTURE = collection(
    feature("road", "LineString", [[-80.01, 40.0], [-80.0, 40.01], [-79.99, 40.0]]),
    feature("water", "MultiLineString", [[[0, 0], [1, 1]], [[2, 2], [3, 3]]]),
    feature("boundary", "Polygon", [[[0, 0], [0, 1], [1, 0], [0, 0]]]),
    feature("poi", "Point", [-80, 40]),
)


class MapPackTest(unittest.TestCase):
    def test_round_trip(self):
        data = mp.encode(FIXTURE)
        summary = mp.inspect(data)
        self.assertEqual(data, mp.encode(copy.deepcopy(FIXTURE)))
        self.assertEqual(summary["records"], 5)
        self.assertEqual(summary["vertices"], 12)
        self.assertEqual(summary["bounds"], [-80.01, 0, 3, 40.01])
        self.assertEqual(summary["kinds"], {"road": 1, "water": 2, "boundary": 1, "poi": 1})

    def test_dedup_precision(self):
        doc = collection(feature("road", "LineString", [[0, 0], [0.000001, 0], [0.01, 0.01]]))
        self.assertEqual(mp.inspect(mp.encode(doc))["vertices"], 2)

    def test_malformed_geojson(self):
        for doc in [None, {}, collection(), collection(feature("road", "Point", [0, 0])),
                    collection(feature("bad", "Point", [0, 0])),
                    collection(feature("poi", "Point", [181, 0])),
                    collection(feature("poi", "Point", [float("nan"), 0])),
                    collection(feature("road", "LineString", [[0, 0], [0, 0]])),
                    collection(feature("boundary", "Polygon", [[[0, 0], [1, 1], [0, 1], [1, 0]]]))]:
            with self.subTest(doc=doc), self.assertRaises(ValueError):
                mp.encode(doc)

    def test_limit(self):
        data = mp.encode(FIXTURE)
        self.assertEqual(mp.encode(FIXTURE, len(data)), data)
        with self.assertRaises(ValueError):
            mp.encode(FIXTURE, len(data) - 1)

    def test_corruption_and_trailing_bytes(self):
        data = mp.encode(FIXTURE)
        for modified in [data[:-1], data + b"\x00", data[:4] + b"\x02" + data[5:],
                         data[:-1] + bytes([data[-1] ^ 1])]:
            with self.assertRaises(ValueError):
                mp.inspect(modified)

    def test_structural_rejection_after_rechecksum(self):
        data = bytearray(mp.encode(FIXTURE))
        data[mp.HEADER.size] = 255
        struct.pack_into("<I", data, mp.HEADER.size - 4, zlib.crc32(data[mp.HEADER.size:]))
        with self.assertRaises(ValueError):
            mp.inspect(data)

    def test_false_bounds(self):
        data = bytearray(mp.encode(FIXTURE))
        struct.pack_into("<i", data, 16, -81 * mp.SCALE)
        with self.assertRaises(ValueError):
            mp.inspect(data)


if __name__ == "__main__":
    unittest.main()

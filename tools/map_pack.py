#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
# Copyright (c) 2026 The DM32 Sentinel Contributors
"""Encode preselected GeoJSON features into a bounded, offline map pack."""
import argparse
import json
import struct
import sys
import zlib
from pathlib import Path

MAGIC = b"SMAP"
VERSION = 1
HEADER = struct.Struct("<4sHHIIiiiiI")
RECORD = struct.Struct("<BBH")
VERTEX = struct.Struct("<ii")
SCALE = 100_000
MAX_BYTES = 256 * 1024
MAX_RECORDS = 4096
MAX_INPUT_BYTES = 32 * 1024 * 1024
KINDS = {"road": 1, "water": 2, "boundary": 3, "poi": 4}


def coordinate(value):
    if not isinstance(value, list) or len(value) < 2:
        raise ValueError("Expected a GeoJSON coordinate [longitude, latitude].")
    lon, lat = value[:2]
    if (type(lon) not in (int, float) or type(lat) not in (int, float)
            or not -180 <= lon <= 180 or not -90 <= lat <= 90):
        raise ValueError("Invalid longitude or latitude.")
    return round(lon * SCALE), round(lat * SCALE)


def geometries(geometry):
    if not isinstance(geometry, dict):
        raise ValueError("Missing geometry.")
    kind = geometry.get("type")
    coords = geometry.get("coordinates")
    if not isinstance(coords, list) or not coords:
        raise ValueError("Empty or invalid coordinates.")
    if kind == "Point":
        yield [coords], False, True
    elif kind == "MultiPoint":
        for point in coords:
            yield [point], False, True
    elif kind == "LineString":
        yield coords, False, False
    elif kind == "MultiLineString":
        for line in coords:
            yield line, False, False
    elif kind == "Polygon":
        for ring in coords:
            yield ring, True, False
    elif kind == "MultiPolygon":
        for polygon in coords:
            if not isinstance(polygon, list) or not polygon:
                raise ValueError("Invalid polygon.")
            for ring in polygon:
                yield ring, True, False
    else:
        raise ValueError(f"Unsupported geometry: {kind!r}.")


def _limit(max_bytes):
    if not HEADER.size <= max_bytes <= MAX_BYTES:
        raise ValueError(f"Size limit must be {HEADER.size} to {MAX_BYTES} bytes.")


def encode(document, max_bytes=MAX_BYTES):
    """Return v1 bytes; reject unsupported or oversize data instead of truncating."""
    _limit(max_bytes)
    if (not isinstance(document, dict) or document.get("type") != "FeatureCollection"
            or not isinstance(document.get("features"), list)):
        raise ValueError("Expected a GeoJSON FeatureCollection.")
    payload = bytearray()
    records = vertices = 0
    west, south, east, north = 180 * SCALE, 90 * SCALE, -180 * SCALE, -90 * SCALE
    for feature in document["features"]:
        if not isinstance(feature, dict) or feature.get("type") != "Feature":
            raise ValueError("Expected a GeoJSON Feature.")
        props = feature.get("properties")
        name = props.get("kind") if isinstance(props, dict) else None
        if not isinstance(name, str) or name not in KINDS:
            raise ValueError("Each feature needs properties.kind: road, water, boundary, or poi.")
        for line, ring, point in geometries(feature.get("geometry")):
            if point != (name == "poi") or not isinstance(line, list):
                raise ValueError("Only poi features may contain points; other kinds need lines or rings.")
            if ring and (len(line) < 4 or coordinate(line[0]) != coordinate(line[-1])):
                raise ValueError("Polygon ring must be closed and contain at least four positions.")
            coords = []
            for raw in line:
                p = coordinate(raw)
                if not coords or coords[-1] != p:
                    coords.append(p)
                if len(coords) > 65535 or HEADER.size + len(payload) + RECORD.size + len(coords) * VERTEX.size > max_bytes:
                    raise ValueError("Map pack exceeds the size limit. Simplify or reduce coverage.")
            if (point and len(coords) != 1) or (not point and len(coords) < (4 if ring else 2)):
                raise ValueError("Geometry collapses at map coordinate precision.")
            records += 1
            if records > MAX_RECORDS:
                raise ValueError("Too many map records.")
            payload.extend(RECORD.pack(KINDS[name], 0, len(coords)))
            for x, y in coords:
                west, south, east, north = min(west, x), min(south, y), max(east, x), max(north, y)
                payload.extend(VERTEX.pack(x, y))
            vertices += len(coords)
    if not records:
        raise ValueError("Map contains no usable geometry.")
    return HEADER.pack(MAGIC, VERSION, HEADER.size, records, vertices, west, south, east, north,
                       zlib.crc32(payload)) + payload


def inspect(data):
    """Validate all bounds, counts, geometry and CRC, then return a summary."""
    if not HEADER.size <= len(data) <= MAX_BYTES:
        raise ValueError("Invalid pack size.")
    (magic, version, header_size, records, vertices, west, south, east, north,
     checksum) = HEADER.unpack_from(data)
    if magic != MAGIC or version != VERSION or header_size != HEADER.size:
        raise ValueError("Unsupported map pack header.")
    if not 1 <= records <= MAX_RECORDS or not records <= vertices:
        raise ValueError("Invalid geometry counts.")
    if len(data) != HEADER.size + records * RECORD.size + vertices * VERTEX.size:
        raise ValueError("Pack length does not match counts.")
    if not -180 * SCALE <= west <= east <= 180 * SCALE or not -90 * SCALE <= south <= north <= 90 * SCALE:
        raise ValueError("Invalid bounding box.")
    if zlib.crc32(data[HEADER.size:]) != checksum:
        raise ValueError("Payload checksum mismatch.")
    pos = HEADER.size
    actual = 0
    bounds = [180 * SCALE, 90 * SCALE, -180 * SCALE, -90 * SCALE]
    counts = dict.fromkeys(KINDS, 0)
    names = {v: k for k, v in KINDS.items()}
    for _ in range(records):
        if pos + RECORD.size > len(data):
            raise ValueError("Truncated record.")
        kind, reserved, n = RECORD.unpack_from(data, pos)
        pos += RECORD.size
        if (kind not in names or reserved or n < (1 if kind == KINDS["poi"] else 2)
                or (kind == KINDS["poi"] and n != 1)
                or n > vertices - actual or pos + n * VERTEX.size > len(data)):
            raise ValueError("Invalid map record.")
        counts[names[kind]] += 1
        previous = None
        for _ in range(n):
            x, y = VERTEX.unpack_from(data, pos)
            pos += VERTEX.size
            if not west <= x <= east or not south <= y <= north or previous == (x, y):
                raise ValueError("Invalid vertex.")
            bounds = [min(bounds[0], x), min(bounds[1], y), max(bounds[2], x), max(bounds[3], y)]
            previous = (x, y)
        actual += n
    if pos != len(data) or actual != vertices or bounds != [west, south, east, north]:
        raise ValueError("Map metadata does not match payload.")
    return {"version": version, "bytes": len(data), "records": records, "vertices": vertices,
            "bounds": [v / SCALE for v in bounds], "kinds": counts, "crc32": f"{checksum:08x}"}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    pack = sub.add_parser("pack", help="Encode a preselected GeoJSON map")
    pack.add_argument("input", type=Path)
    pack.add_argument("output", type=Path)
    pack.add_argument("--max-bytes", type=int, default=MAX_BYTES)
    info = sub.add_parser("inspect", help="Validate and summarize a pack")
    info.add_argument("input", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "pack":
            if args.input.stat().st_size > MAX_INPUT_BYTES:
                raise ValueError("GeoJSON exceeds the input size limit.")
            if args.input.resolve() == args.output.resolve():
                raise ValueError("Input and output must differ.")
            data = encode(json.loads(args.input.read_text(encoding="utf-8")), args.max_bytes)
            summary = inspect(data)
            with args.output.open("xb") as output:
                output.write(data)
        else:
            if args.input.stat().st_size > MAX_BYTES:
                raise ValueError("Map pack exceeds the size limit.")
            summary = inspect(args.input.read_bytes())
        print(json.dumps(summary, indent=2, sort_keys=True))
        return 0
    except (OSError, ValueError, OverflowError, RecursionError) as error:
        print(f"map pack: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

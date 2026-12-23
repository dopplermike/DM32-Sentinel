<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<!-- Copyright (c) 2026 The DM32 Sentinel Contributors -->

# Offline map pack prototype (v1)

The host-side encoder converts a preselected GeoJSON FeatureCollection into a bounded, little-endian binary pack for future offline display. No radio firmware, flash address, map reader, rendering, routing, or GPS integration has been changed yet.

## Commands

```sh
python3 tools/map_pack.py pack examples/map_pack/synthetic.geojson local.smap
python3 tools/map_pack.py inspect local.smap
python3 -m unittest discover -s tests/map_pack -v
```

Use a GeoJSON FeatureCollection in WGS84 (longitude, latitude). Each feature has a `properties.kind` of `road`, `water`, `boundary`, or `poi` (points only). Lines, multilines, polygon outlines, multipolygon outlines, and single/multiple points are supported. This prototype does not fetch, clip, simplify, correctly split antimeridian-crossing features, fill polygons, or preserve names/labels; prepare the regional extract beforehand. Rejects invalid or oversized packs instead of silently truncating. Existing output files are never overwritten.

The default maximum pack size is 256 KiB, a **host-side development limit, not a reserved flash region**. Lower it with `--max-bytes`. Map data must be streamed rather than loaded wholesale into RAM. Real map data may require its own attribution and license; the example geometry is synthetic and not suitable for navigation.

## Binary layout

All integer fields are little endian. Coordinates are signed integers (degrees multiplied by 100,000), longitude first. Approximately 1.1 m of latitude precision is not the same as GPS accuracy.

| Offset | Field | Type |
|---:|---|---|
| 0 | Magic SMAP | 4 bytes |
| 4 | Format version (1) | u16 |
| 6 | Header size (36) | u16 |
| 8 | Record count (1–4096) | u32 |
| 12 | Vertex count | u32 |
| 16 | West, south, east, north | 4 × i32 |
| 32 | Payload CRC-32 (IEEE, zlib) | u32 |
| 36 | Record stream | repeated records |

Each record starts with a kind byte (1 road; 2 water; 3 boundary; 4 point of interest), a zero reserved byte, and a u16 vertex count. Each vertex is an i32 longitude and i32 latitude. Line records have at least two vertices; POI records have exactly one. Polygon rings become closed line records. Consecutive identical quantized points are removed.

A radio-side reader must validate exact length, header, coordinate bounds, counts, record types, reserved field, vertex bounds, and CRC before using data. CRC detects accidental corruption, not malicious authenticity. No dynamic allocation or full-map buffer is permitted in the radio-side rendering path.

## Next steps

1. Implement a bounded C reader with synthetic fixtures and a read-only byte-source interface.
2. Project coordinates to pixels using existing GPS position services and test zoom, clipping, no-fix and out-of-coverage behavior.
3. Validate the framebuffer/stack budget with a host UI flow and an opt-in target configuration.
4. Document safe data flash placement and codeplug/coexistence before implementing upload or any write to a device.

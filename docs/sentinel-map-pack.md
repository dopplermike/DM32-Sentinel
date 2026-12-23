<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<!-- Copyright (c) 2026 The DM32 Sentinel Contributors -->

# Offline map pack prototype (v1)

The host-side encoder converts a preselected GeoJSON FeatureCollection into a bounded, little-endian binary pack for future offline display. A portable C reader and north-up renderer now consume these packs in host tests. Neither module is linked into the radio application yet; no flash address, radio screen, routing, or live GPS integration has been changed.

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

The C reader validates exact length, header, coordinate bounds, counts, record types, reserved field, vertex bounds, and CRC before using data. CRC detects accidental corruption, not malicious authenticity. No dynamic allocation or full-map buffer is permitted in the radio-side rendering path.

## Portable map engine

- `core/map/map_pack.c`: validates header, entire record stream, exact bounds and CRC before invoking a visitor. The caller supplies an immutable, read-only source; each read is at most 36 bytes. A second pass streams vertices. Discard partial drawing if the second pass fails.
- `core/map/map_view.c`: accepts a simulated GPS fix in degrees × 10,000,000, viewport dimensions of 1–1024 pixels, and scale in latitude units per pixel (100–10,000,000). Integer local equirectangular projection approximates longitude scale using latitude cosine. Lines are clipped to the viewport; point and current-position markers use identical endpoints. There is no allocation, framebuffer, floating-point calculation, or dependency on a specific board.
- A fix outside the pack rectangle returns an outside result; presence inside the rectangle does not guarantee useful map coverage. The projection is for local maps, not polar or antimeridian navigation.
- The host tests require a C compiler with undefined-behavior sanitizer support. Python-generated packs are validated in C; tests cover clipping, zoom, I/O failure, missing fixes, outside coverage and malformed packs. CI also compiles both modules as standalone C-SKY objects, not as part of the application.
- Two complete scans per draw are acceptable for this prototype; benchmark read latency and CPU cost before enabling live refresh.

## Next steps

1. Connect the renderer to the existing position service and graphics API behind an opt-in feature switch. Add a host UI flow and measure framebuffer, flash, RAM and stack budgets.
2. Document safe data flash placement and codeplug coexistence before implementing upload or any write to a device.
3. Add a regional map preparation pipeline with simplification, clipping and attribution. Real road names, routing and imagery are not included.

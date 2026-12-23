// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 The DM32 Sentinel Contributors
#ifndef MAP_VIEW_H
#define MAP_VIEW_H

#include "map_pack.h"

typedef enum {
	MAP_VIEW_OK, MAP_VIEW_NO_FIX, MAP_VIEW_OUTSIDE, MAP_VIEW_INVALID, MAP_VIEW_IO
} map_view_result_t;

typedef struct {
	bool fix;
	int32_t lon, lat; // GPS position service units: degrees * 10000000
	uint32_t units_per_pixel; // latitude units above; 100..10000000
	uint16_t width, height; // viewport size; 1..1024
} map_view_t;

// kind 0 is current position; POI and position use identical endpoints.
// Coordinates are viewport-relative and already clipped. Discard partial drawing on error.
typedef void (*map_view_draw_fn)(void *ctx, uint8_t kind,
	int16_t x1, int16_t y1, int16_t x2, int16_t y2);

map_view_result_t map_view_draw(const map_pack_source_t *source,
	const map_view_t *view, map_view_draw_fn draw, void *ctx);

#endif

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 The DM32 Sentinel Contributors
#ifndef MAP_PACK_H
#define MAP_PACK_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define MAP_PACK_MAX_BYTES (256u * 1024u)
#define MAP_PACK_MAX_RECORDS 4096u

typedef enum {
	MAP_PACK_OK, MAP_PACK_INVALID, MAP_PACK_IO, MAP_PACK_STOPPED
} map_pack_result_t;

typedef enum {
	MAP_KIND_ROAD = 1, MAP_KIND_WATER, MAP_KIND_BOUNDARY, MAP_KIND_POI
} map_kind_t;

// The source must remain immutable during one call. Reads may be buffered by the caller.
// A false return means no usable data was read. No request exceeds 36 bytes.
typedef struct {
	bool (*read)(void *context, uint32_t offset, void *dest, size_t length);
	void *context;
	uint32_t length;
} map_pack_source_t;

typedef struct {
	uint32_t records, vertices;
	int32_t west, south, east, north; // degrees * 100000
} map_pack_info_t;

typedef struct {
	bool (*begin)(void *context, const map_pack_info_t *info);
	void (*vertex)(void *context, map_kind_t kind, bool first, int32_t lon, int32_t lat);
} map_pack_visitor_t;

// Validate the entire source before any callbacks. If visitor is NULL, validate only.
// A read failure during the second (visitor) pass may leave partial output: discard it.
map_pack_result_t map_pack_read(const map_pack_source_t *source,
	const map_pack_visitor_t *visitor, void *context, map_pack_info_t *info);

#endif

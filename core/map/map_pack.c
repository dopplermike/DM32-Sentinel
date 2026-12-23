// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 The DM32 Sentinel Contributors
#include "map_pack.h"

#define HEADER_SIZE 36u
#define RECORD_SIZE 4u
#define VERTEX_SIZE 8u
#define LON_MAX 18000000
#define LAT_MAX 9000000

static uint16_t le16(const uint8_t *p)
{
	return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static uint32_t le32(const uint8_t *p)
{
	return (uint32_t)p[0] | ((uint32_t)p[1] << 8) |
		((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static int32_t signed_le32(const uint8_t *p)
{
	uint32_t u = le32(p);
	// Convert a two's-complement value without an out-of-range unsigned-to-signed cast.
	return u <= INT32_MAX ? (int32_t)u : -1 - (int32_t)(UINT32_MAX - u);
}

static uint32_t crc_update(uint32_t crc, const uint8_t *p, size_t n)
{
	while (n--) {
		crc ^= *p++;
		for (unsigned i = 0; i < 8; ++i)
			crc = (crc >> 1) ^ ((crc & 1u) ? 0xedb88320u : 0u);
	}
	return crc;
}

static map_pack_result_t scan(const map_pack_source_t *s,
	const map_pack_info_t *i, uint32_t checksum,
	const map_pack_visitor_t *v, void *ctx)
{
	uint8_t buf[VERTEX_SIZE];
	uint32_t offset = HEADER_SIZE, actual = 0, crc = UINT32_MAX;
	map_pack_info_t bounds = {0, 0, LON_MAX, LAT_MAX, -LON_MAX, -LAT_MAX};
	for (uint32_t r = 0; r < i->records; ++r) {
		if (s->length - offset < RECORD_SIZE)
			return MAP_PACK_INVALID;
		if (!s->read(s->context, offset, buf, RECORD_SIZE))
			return MAP_PACK_IO;
		offset += RECORD_SIZE;
		crc = crc_update(crc, buf, RECORD_SIZE);
		uint8_t kind = buf[0];
		uint32_t count = le16(buf + 2);
		if (kind < MAP_KIND_ROAD || kind > MAP_KIND_POI || buf[1] != 0 ||
		    (kind == MAP_KIND_POI ? count != 1 : count < 2) ||
		    count > i->vertices - actual ||
		    count > (s->length - offset) / VERTEX_SIZE)
			return MAP_PACK_INVALID;
		int32_t prev_lon = 0, prev_lat = 0;
		for (uint32_t n = 0; n < count; ++n) {
			if (!s->read(s->context, offset, buf, VERTEX_SIZE))
				return MAP_PACK_IO;
			offset += VERTEX_SIZE;
			crc = crc_update(crc, buf, VERTEX_SIZE);
			int32_t lon = signed_le32(buf), lat = signed_le32(buf + 4);
			if (lon < i->west || lon > i->east || lat < i->south || lat > i->north ||
			    (n && lon == prev_lon && lat == prev_lat))
				return MAP_PACK_INVALID;
			if (lon < bounds.west) bounds.west = lon;
			if (lon > bounds.east) bounds.east = lon;
			if (lat < bounds.south) bounds.south = lat;
			if (lat > bounds.north) bounds.north = lat;
			if (v && v->vertex)
				v->vertex(ctx, (map_kind_t)kind, n == 0, lon, lat);
			prev_lon = lon;
			prev_lat = lat;
		}
		actual += count;
	}
	if (offset != s->length || actual != i->vertices ||
	    (crc ^ UINT32_MAX) != checksum ||
	    bounds.west != i->west || bounds.east != i->east ||
	    bounds.south != i->south || bounds.north != i->north)
		return MAP_PACK_INVALID;
	return MAP_PACK_OK;
}

map_pack_result_t map_pack_read(const map_pack_source_t *s,
	const map_pack_visitor_t *v, void *ctx, map_pack_info_t *info)
{
	uint8_t h[HEADER_SIZE];
	if (!s || !s->read || s->length < HEADER_SIZE || s->length > MAP_PACK_MAX_BYTES)
		return MAP_PACK_INVALID;
	if (!s->read(s->context, 0, h, sizeof h))
		return MAP_PACK_IO;
	if (h[0] != 'S' || h[1] != 'M' || h[2] != 'A' || h[3] != 'P' ||
	    le16(h + 4) != 1 || le16(h + 6) != HEADER_SIZE)
		return MAP_PACK_INVALID;
	map_pack_info_t i = {
		le32(h + 8), le32(h + 12),
		signed_le32(h + 16), signed_le32(h + 20),
		signed_le32(h + 24), signed_le32(h + 28)
	};
	uint32_t checksum = le32(h + 32);
	if (!i.records || i.records > MAP_PACK_MAX_RECORDS ||
	    i.vertices < i.records || i.vertices > MAP_PACK_MAX_BYTES / VERTEX_SIZE ||
	    s->length != HEADER_SIZE + i.records * RECORD_SIZE + i.vertices * VERTEX_SIZE ||
	    i.west < -LON_MAX || i.east > LON_MAX || i.west > i.east ||
	    i.south < -LAT_MAX || i.north > LAT_MAX || i.south > i.north)
		return MAP_PACK_INVALID;
	map_pack_result_t result = scan(s, &i, checksum, NULL, NULL);
	if (result != MAP_PACK_OK)
		return result;
	if (info)
		*info = i;
	if (!v)
		return MAP_PACK_OK;
	if (v->begin && !v->begin(ctx, &i))
		return MAP_PACK_STOPPED;
	return scan(s, &i, checksum, v, ctx);
}

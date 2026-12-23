// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 The DM32 Sentinel Contributors
#include "map_pack.h"
#include "map_view.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

static uint8_t bytes[MAP_PACK_MAX_BYTES];
typedef struct {
	uint32_t length, reads, fail_at;
} memory_t;

static bool read_memory(void *ctx, uint32_t off, void *dest, size_t n)
{
	memory_t *m = ctx;
	assert(n <= 36);
	assert(off <= m->length);
	assert(n <= m->length - off);
	if (++m->reads == m->fail_at)
		return false;
	memcpy(dest, bytes + off, n);
	return true;
}

typedef struct {
	unsigned count, positions, points, roads;
	uint8_t last;
} drawings_t;

static void drawing(void *ctx, uint8_t kind, int16_t x1, int16_t y1, int16_t x2, int16_t y2)
{
	drawings_t *d = ctx;
	assert(x1 >= 0 && x1 < 240 && x2 >= 0 && x2 < 240);
	assert(y1 >= 0 && y1 < 320 && y2 >= 0 && y2 < 320);
	assert(kind <= MAP_KIND_POI);
	d->count++;
	d->last = kind;
	if (kind == 0) {
		assert(x1 == 120 && y1 == 160 && x1 == x2 && y1 == y2);
		d->positions++;
	}
	if (kind == MAP_KIND_POI) {
		assert(x1 == 120 && y1 == 160 && x1 == x2 && y1 == y2);
		d->points++;
	}
	if (kind == MAP_KIND_ROAD)
		d->roads++;
}

int main(int argc, char **argv)
{
	assert(argc == 3);
	FILE *f = fopen(argv[1], "rb");
	assert(f);
	size_t n = fread(bytes, 1, sizeof bytes, f);
	assert(!ferror(f) && fgetc(f) == EOF);
	assert(fclose(f) == 0);
	memory_t m = {(uint32_t)n, 0, 0};
	map_pack_source_t source = {read_memory, &m, m.length};
	map_pack_info_t info;
	map_pack_result_t result = map_pack_read(&source, NULL, NULL, &info);
	if (!strcmp(argv[2], "invalid")) {
		assert(result == MAP_PACK_INVALID);
		map_view_t v = {true, 100000, 50000, 100, 240, 320};
		drawings_t d = {0};
		assert(map_view_draw(&source, &v, drawing, &d) == MAP_VIEW_INVALID && !d.count);
		return 0;
	}
	assert(result == MAP_PACK_OK);
	if (strcmp(argv[2], "render"))
		return 0;
	assert(info.records == 4 && info.vertices == 12);
	assert(info.west == 0 && info.south == 0 && info.east == 2000 && info.north == 1000);
	uint32_t first_pass_reads = m.reads;
	map_view_t v = {true, 100000, 50000, 100, 240, 320};
	drawings_t d = {0};
	assert(map_view_draw(&source, &v, drawing, &d) == MAP_VIEW_OK);
	assert(d.positions == 1 && d.points == 1 && d.roads == 2 && d.last == 0);
	d = (drawings_t){0};
	v.units_per_pixel = 1000;
	assert(map_view_draw(&source, &v, drawing, &d) == MAP_VIEW_OK);
	assert(d.positions == 1 && d.points == 1 && d.roads == 2);
	d = (drawings_t){0};
	v.fix = false;
	assert(map_view_draw(&source, &v, drawing, &d) == MAP_VIEW_NO_FIX && !d.count);
	v.fix = true;
	v.lon = 200001;
	assert(map_view_draw(&source, &v, drawing, &d) == MAP_VIEW_OUTSIDE && !d.count);
	v.lon = 100000;
	v.units_per_pixel = 99;
	assert(map_view_draw(&source, &v, drawing, &d) == MAP_VIEW_INVALID && !d.count);
	v.units_per_pixel = 100;
	m.fail_at = m.reads + 1;
	assert(map_view_draw(&source, &v, drawing, &d) == MAP_VIEW_IO && !d.count);
	m.fail_at = m.reads + first_pass_reads + 1;
	assert(map_view_draw(&source, &v, drawing, &d) == MAP_VIEW_IO && !d.count);
	puts("C reader and map rendering checks passed");
	return 0;
}

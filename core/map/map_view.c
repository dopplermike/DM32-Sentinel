// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Copyright (c) 2026 The DM32 Sentinel Contributors
#include "map_view.h"

#define MAX_LON 1800000000
#define MAX_LAT 900000000

typedef struct {
	int64_t x, y;
} pixel_t;

typedef struct {
	const map_view_t *view;
	map_view_draw_fn draw;
	void *ctx;
	int32_t cos_q15;
	pixel_t previous;
} render_t;

// Cosine at five-degree intervals (Q15), linearly interpolated. North-up
// local equirectangular projection; the host must split antimeridian geometry.
static int32_t latitude_cos(int32_t lat)
{
	static const uint16_t table[] = { 32768, 32643, 32270, 31651, 30792, 29698, 28378, 26842, 25102, 23170, 21063, 18795, 16384, 13848, 11207, 8481, 5690, 2856, 0 };
	uint32_t a = (uint32_t)(lat < 0 ? -lat : lat);
	unsigned i = a / 50000000u;
	if (i >= 18u)
		return 0;
	uint32_t rem = a % 50000000u;
	return table[i] - (int32_t)(((int64_t)(table[i] - table[i + 1]) * rem) / 50000000);
}

static pixel_t project(const render_t *r, int32_t lon, int32_t lat)
{
	const map_view_t *v = r->view;
	int64_t dx = (int64_t)lon * 100 - v->lon;
	int64_t dy = (int64_t)lat * 100 - v->lat;
	pixel_t p = {
		v->width / 2 + dx * r->cos_q15 / ((int64_t)v->units_per_pixel * 32768),
		v->height / 2 - dy / v->units_per_pixel
	};
	return p;
}

enum { LEFT = 1, RIGHT = 2, TOP = 4, BOTTOM = 8 };

static unsigned outcode(pixel_t p, int64_t w, int64_t h)
{
	unsigned c = 0;
	if (p.x < 0) c |= LEFT;
	if (p.x >= w) c |= RIGHT;
	if (p.y < 0) c |= TOP;
	if (p.y >= h) c |= BOTTOM;
	return c;
}

// Clip before calling display primitives. At the minimum scale all projected
// coordinates have magnitude below 37 million, so intermediate products fit i64.
static bool clip(pixel_t *a, pixel_t *b, int64_t w, int64_t h)
{
	for (unsigned guard = 0; guard < 8; ++guard) {
		unsigned ca = outcode(*a, w, h), cb = outcode(*b, w, h);
		if (!(ca | cb)) return true;
		if (ca & cb) return false;
		unsigned c = ca ? ca : cb;
		pixel_t p;
		if (c & (TOP | BOTTOM)) {
			p.y = (c & TOP) ? 0 : h - 1;
			if (a->y == b->y) return false;
			p.x = a->x + (b->x - a->x) * (p.y - a->y) / (b->y - a->y);
		} else {
			p.x = (c & LEFT) ? 0 : w - 1;
			if (a->x == b->x) return false;
			p.y = a->y + (b->y - a->y) * (p.x - a->x) / (b->x - a->x);
		}
		if (ca) *a = p; else *b = p;
	}
	return false;
}

static bool begin(void *ctx, const map_pack_info_t *i)
{
	const map_view_t *v = ((render_t *)ctx)->view;
	return v->lon >= (int64_t)i->west * 100 && v->lon <= (int64_t)i->east * 100 &&
		v->lat >= (int64_t)i->south * 100 && v->lat <= (int64_t)i->north * 100;
}

static void vertex(void *ctx, map_kind_t kind, bool first, int32_t lon, int32_t lat)
{
	render_t *r = ctx;
	pixel_t p = project(r, lon, lat), a = first ? p : r->previous, b = p;
	r->previous = p;
	if ((first && kind != MAP_KIND_POI) ||
	    !clip(&a, &b, r->view->width, r->view->height))
		return;
	r->draw(r->ctx, (uint8_t)kind, (int16_t)a.x, (int16_t)a.y, (int16_t)b.x, (int16_t)b.y);
}

map_view_result_t map_view_draw(const map_pack_source_t *source,
	const map_view_t *view, map_view_draw_fn draw, void *ctx)
{
	if (!view || !draw || !view->width || !view->height ||
	    view->width > 1024 || view->height > 1024 ||
	    view->units_per_pixel < 100u || view->units_per_pixel > 10000000u)
		return MAP_VIEW_INVALID;
	if (!view->fix)
		return MAP_VIEW_NO_FIX;
	if (view->lon < -MAX_LON || view->lon > MAX_LON ||
	    view->lat <= -MAX_LAT || view->lat >= MAX_LAT)
		return MAP_VIEW_INVALID;
	render_t r = {view, draw, ctx, latitude_cos(view->lat), {0, 0}};
	const map_pack_visitor_t visitor = {begin, vertex};
	map_pack_result_t result = map_pack_read(source, &visitor, &r, NULL);
	if (result == MAP_PACK_STOPPED) return MAP_VIEW_OUTSIDE;
	if (result == MAP_PACK_IO) return MAP_VIEW_IO;
	if (result != MAP_PACK_OK) return MAP_VIEW_INVALID;
	int16_t x = (int16_t)(view->width / 2), y = (int16_t)(view->height / 2);
	draw(ctx, 0, x, y, x, y);
	return MAP_VIEW_OK;
}

// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The firmware this program ships with (static/firmware/bundled.json, written by tools/w2wfp/bundle_firmware.py): one
// record per board under "images", so one CPS carries the DM-32UV and DM-36 images and each radio gets its own.

// Normalize the manifest to {format, name, version, git, images: {board: record}}. The older single-image record
// ({name, board, version, git, image, size, sha256}) is still read, as one entry. null: nothing usable.
export function normalizeBundled(raw) {
	if (!raw || typeof raw !== "object") return null;
	const name = raw.name || "RadioWorks Firmware";
	const version = raw.version || "";
	const git = raw.git || "";
	const images = {};
	const add = (key, rec) => {
		if (!rec || typeof rec !== "object" || typeof rec.image !== "string" || !rec.image) return;
		const board = rec.board || key;
		if (!board) return;
		images[key || board] = { ...rec, name: rec.name || name, board, version: rec.version || version, git: rec.git || git };
	};
	if (raw.images && typeof raw.images === "object") {
		for (const [key, rec] of Object.entries(raw.images)) add(key, rec);
	} else if (raw.board && raw.image) {
		add(raw.board, raw);
	}
	if (!Object.keys(images).length) return null;
	return { format: raw.format || "rfoundry-bundled/1", name, version, git, images };
}

// The bundled record for one board, or null when this program carries no image for it. A record whose board does not
// match the entry's board is not usable (it could flash the wrong radio's firmware).
export function bundledRecord(bundle, boardId) {
	const rec = bundle?.images?.[boardId];
	return rec && rec.board === boardId ? rec : null;
}

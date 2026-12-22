// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The CPS bundled-firmware record (docs/spec/w2wfp.md 61): one image per board, selected by the radio's board, and the
// tool that writes the record from the release images.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeBundled, bundledRecord } from "../cps/static/js/flasher/bundled.js";

test("bundled.js keeps one image per board and never lends one board's record to another", () => {
	const raw = {
		format: "rfoundry-bundled/1", name: "RadioWorks Firmware", version: "P2.5.0", git: "abc123",
		images: {
			dm32: { board: "dm32", image: "radioworks_dm32.bin", size: 10, sha256: "a" },
			dm36: { board: "dm36", image: "radioworks_dm36.bin", size: 12, sha256: "b" },
		},
	};
	const bundle = normalizeBundled(raw);
	assert.equal(bundle.name, "RadioWorks Firmware");
	assert.equal(bundle.version, "P2.5.0");
	assert.deepEqual(Object.keys(bundle.images).sort(), ["dm32", "dm36"]);
	assert.equal(bundledRecord(bundle, "dm32").image, "radioworks_dm32.bin");
	assert.equal(bundledRecord(bundle, "dm36").image, "radioworks_dm36.bin");
	assert.equal(bundledRecord(bundle, "dm36").version, "P2.5.0");
	assert.equal(bundledRecord(bundle, "dm1701"), null);
	// a record filed under one board but naming another is not usable
	const bad = normalizeBundled({ ...raw, images: { dm36: { board: "dm32", image: "radioworks_dm32.bin", size: 10, sha256: "a" } } });
	assert.equal(bundledRecord(bad, "dm36"), null);
	assert.equal(normalizeBundled(null), null);
});

test("bundled.js still reads the older single-image record", () => {
	const old = { name: "RadioWorks Firmware", board: "dm32", version: "P2.4.0", git: "0231e84b",
		image: "radioworks_dm32-P2.4.0.bin", size: 773740, sha256: "d2774ed7" };
	const bundle = normalizeBundled(old);
	assert.deepEqual(Object.keys(bundle.images), ["dm32"]);
	assert.equal(bundledRecord(bundle, "dm32").image, "radioworks_dm32-P2.4.0.bin");
	assert.equal(bundledRecord(bundle, "dm36"), null);
});

test("bundle_firmware.py writes both images with their sizes and SHA-256", () => {
	const dir = mkdtempSync(join(tmpdir(), "bundle-firmware-"));
	try {
		const dm32 = join(dir, "rfoundry_dm32.bin"), dm36 = join(dir, "rfoundry_dm36.bin");
		const a = Buffer.from("dm32 release image"), b = Buffer.from("dm36 release image bytes");
		writeFileSync(dm32, a);
		writeFileSync(dm36, b);
		const tool = fileURLToPath(new URL("../../tools/w2wfp/bundle_firmware.py", import.meta.url));
		const hash = (x) => createHash("sha256").update(x).digest("hex");
		const run = (...args) => spawnSync("python3", [tool, ...args], { encoding: "utf8" });
		let res = run("--version", "P2.5.0", "--git", "abc123", "--image", `dm32=${dm32}`, "--image", `dm36=${dm36}`);
		assert.equal(res.status, 0, res.stderr);
		const doc = JSON.parse(res.stdout);
		assert.equal(doc.format, "rfoundry-bundled/1");
		assert.equal(doc.version, "P2.5.0");
		assert.equal(doc.git, "abc123");
		assert.deepEqual(Object.keys(doc.images), ["dm32", "dm36"]);
		assert.deepEqual(doc.images.dm32, { board: "dm32", image: "rfoundry_dm32.bin", size: a.length, sha256: hash(a) });
		assert.deepEqual(doc.images.dm36, { board: "dm36", image: "rfoundry_dm36.bin", size: b.length, sha256: hash(b) });
		// the old single-image positional form still produces one usable record
		res = run(dm32, "dm32", "P2.4.0", "0231e84b");
		assert.equal(res.status, 0, res.stderr);
		const one = JSON.parse(res.stdout);
		assert.deepEqual(Object.keys(one.images), ["dm32"]);
		assert.equal(one.images.dm32.sha256, hash(a));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

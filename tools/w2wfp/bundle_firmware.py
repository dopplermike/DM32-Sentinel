#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""W2WFP (docs/spec/w2wfp.md 34, 61): the record of the firmware the CPS ships with, static/firmware/bundled.json, which its
flasher reads to install and update without the build service. One record per board, so the CPS carries the DM-32UV and
the DM-36 images and each radio gets its own.

    bundle_firmware.py --version VERSION --git GIT --image BOARD=IMAGE [--image BOARD=IMAGE ...] > bundled.json

The old single-image form is still accepted: bundle_firmware.py IMAGE BOARD VERSION GIT > bundled.json
"""
import argparse
import hashlib
import json
import os
import sys

NAME = "RadioWorks Firmware"
FORMAT = "rfoundry-bundled/1"


def image_entry(board, image):
	with open(image, "rb") as f:
		data = f.read()
	return board, {"board": board, "image": os.path.basename(image), "size": len(data),
		"sha256": hashlib.sha256(data).hexdigest()}


def main(argv):
	args = argv[1:]
	if not args:
		sys.exit(__doc__)
	if not args[0].startswith("-"):
		if len(args) != 4:
			sys.exit(__doc__)
		image, board, version, git = args
		entries = [(board, image)]
	else:
		p = argparse.ArgumentParser(description="Write the CPS bundled-firmware record")
		p.add_argument("--version", required=True)
		p.add_argument("--git", required=True)
		p.add_argument("--image", action="append", default=[], metavar="BOARD=IMAGE")
		ns = p.parse_args(args)
		if not ns.image:
			p.error("at least one --image BOARD=IMAGE is required")
		version, git = ns.version, ns.git
		entries = []
		for spec in ns.image:
			board, sep, image = spec.partition("=")
			if not sep or not board or not image:
				p.error("--image needs BOARD=IMAGE, not %r" % spec)
			entries.append((board, image))
	images = {}
	names = set()
	for board, image in entries:
		board, rec = image_entry(board, image)
		if board in images:
			sys.exit("duplicate board %s" % board)
		if rec["image"] in names:
			sys.exit("duplicate image file name %s" % rec["image"])
		images[board] = rec
		names.add(rec["image"])
	json.dump({"format": FORMAT, "name": NAME, "version": version, "git": git, "images": images}, sys.stdout, indent=1)
	sys.stdout.write("\n")


if __name__ == "__main__":
	main(sys.argv)

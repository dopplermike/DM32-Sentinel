#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""Builds the W2WFP RadioWorks CPS app pages from the repository.

    python3 desktop/build_app.py                         build/desktop-app/
    python3 desktop/build_app.py --out DIR --strict      fail on any warning (CI)
    python3 desktop/build_app.py --firmware build/dist   include release images for the flasher

The build is standalone: it reads the app assets in desktop/cps/ and the repository sources
(boards/, config/, docs/, tools/), and needs no web server.

Needs markdown-it-py (desktop/requirements.txt). Without it installed:
    uv run --no-project --with-requirements desktop/requirements.txt python3 desktop/build_app.py
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from buildlib import repo  # noqa: E402
from buildlib.build import DEFAULT_REPO  # noqa: E402


def main(argv=None):
	ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
	ap.add_argument("--out", default=repo.path("build", "desktop-app"))
	ap.add_argument("--repo-url", default=os.environ.get("RFOUNDRY_REPO_URL", DEFAULT_REPO),
			help="the repository's web address, for links to files outside docs/")
	ap.add_argument("--ref", default=None, help="branch or tag those links point at (default: main)")
	ap.add_argument("--firmware", help="a directory of release images and manifests (tools/release.py --out)")
	ap.add_argument("--beta", default="", help="a pre-release newer than those images, offered as an opt-in version link")
	ap.add_argument("--strict", action="store_true", help="exit 1 when the build warns")
	args = ap.parse_args(argv)
	try:
		import markdown_it  # noqa: F401
	except ImportError:
		print("desktop/build_app.py: markdown-it-py is missing. pip install -r desktop/requirements.txt, or run:\n"
		      "  uv run --no-project --with-requirements desktop/requirements.txt python3 desktop/build_app.py", file=sys.stderr)
		return 2
	from buildlib.build import Site
	site = Site(args.out, args.repo_url, args.ref or "main", firmware=args.firmware, beta=args.beta)
	try:
		warnings = site.build()
	except repo.SourceError as e:
		print("desktop/build_app.py: %s" % e, file=sys.stderr)
		return 1
	print("app: %s (%d warning%s)" % (args.out, len(warnings), "" if len(warnings) == 1 else "s"))
	if warnings and args.strict:
		return 1
	return 0


if __name__ == "__main__":
	sys.exit(main())

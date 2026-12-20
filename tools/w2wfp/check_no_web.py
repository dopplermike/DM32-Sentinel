#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""W2WFP: users get the CPS one way, the desktop program for their computer, from a version release. Fails when a
workflow would put the CPS or the flasher on the web (GitHub Pages, a github.io address or another static host),
refresh a public test build, or publish a release or pre-release outside a version tag. Also fails when a website
tree, a site builder, a static-host configuration or a website build output comes back, so a change that brings one
back stops at the pull request instead of reaching main.

    check_no_web.py [ROOT]
    check_no_web.py --self-test

Checks the working tree and every file in .github/workflows. The desktop CPS app pages are built by
desktop/build_app.py from desktop/cps/ and desktop/buildlib/; they may only travel between jobs as a temporary
artifact. Needs PyYAML.
"""
import os
import re
import sys
import tempfile

import yaml

# Any line (not a comment) with one of these publishes on the web
WEB = [
    (r"actions/(deploy|upload|configure)-pages", "a GitHub Pages deploy"),
    (r"^\s*pages\s*:\s*write\b", "permission to publish GitHub Pages"),
    (r"\bgithub-pages\b", "the github-pages environment"),
    (r"\bgh-pages\b", "a gh-pages branch"),
    (r"\.github\.io\b", "a github.io address"),
    (r"\bnetlify\b|\bvercel\b|\bsurge\b|cloudflare/pages-action|wrangler\s+pages|firebase\s+deploy|aws\s+s3\s+sync",
     "a static web host"),
    (r"\btest-build\b", "the public Test build pre-release"),
    (r"w2wfp-cps-site\b", "the old site hand-off artifact"),
    (r"build/site\b", "a website build output"),
    (r"(^|[\s'\"])site/build\.py\b", "the old website builder"),
    (r"^\s{2}site\s*:\s*$", "a site workflow job"),
]
# A step that publishes a release
RELEASE_ACTION = re.compile(r"action-gh-release|create-release|upload-release-asset|ncipollo/release-action")
RELEASE_RUN = re.compile(r"\bgh\s+release\s+(create|upload|edit)\b")
# A condition that limits it to a version tag
TAG_ONLY = re.compile(r"startsWith\(\s*github\.ref\s*,\s*'refs/tags/|github\.ref_type\s*==\s*'tag'")

# Paths a website or site build needs and the desktop app does not: the old site tree, the Cloudflare proxy, the
# website guide, a built site directory, and static-host configuration files
FORBIDDEN_PATHS = [
    ("site", "the web site tree"),
    ("functions", "the Cloudflare website functions"),
    ("docs/dev/website.md", "the website guide"),
    ("build/site", "a built website output"),
    ("site/build.py", "a website builder"),
    ("wrangler.toml", "Cloudflare Pages configuration"),
    ("wrangler.jsonc", "Cloudflare Pages configuration"),
    ("wrangler.json", "Cloudflare Pages configuration"),
    ("netlify.toml", "Netlify configuration"),
    ("vercel.json", "Vercel configuration"),
    ("firebase.json", "Firebase hosting configuration"),
    ("staticwebapp.config.json", "Azure Static Web Apps configuration"),
    ("app.yaml", "Google App Engine configuration"),
    ("public/_redirects", "Netlify redirects"),
    ("public/_headers", "Netlify headers"),
    (".nojekyll", "GitHub Pages marker"),
    ("desktop/cps/cloudflare-build.sh", "Cloudflare build script"),
]
# Paths that must not be a website builder or hand-off inside the desktop tree either
SITE_BUILDER = re.compile(r"^\s*(?:import\s+argparse.*\n)?.*add_argument\(\s*['\"]--site['\"]", re.M)
WEBSITE_REF = re.compile(r"(^|[\s'\"])site/(build\.py|tests/|static/|templates/|i18n/|faq/|data/)")


def web_problems(name, text):
    found = []
    for number, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("#"):
            continue
        for pattern, what in WEB:
            if re.search(pattern, line):
                found.append("%s:%d: %s" % (name, number, what))
    return found


def release_problems(name, text):
    found = []
    workflow = yaml.safe_load(text) or {}
    for job_name, job in (workflow.get("jobs") or {}).items():
        job_if = str(job.get("if", ""))
        for step in job.get("steps") or []:
            publishes = RELEASE_ACTION.search(str(step.get("uses", ""))) or RELEASE_RUN.search(str(step.get("run", "")))
            if publishes and not (TAG_ONLY.search(job_if) or TAG_ONLY.search(str(step.get("if", "")))):
                found.append("%s: job %s publishes a release without a version tag condition" % (name, job_name))
    return found


def tree_problems(root):
    found = []
    for rel, what in FORBIDDEN_PATHS:
        if os.path.exists(os.path.join(root, rel)):
            found.append("%s: %s" % (rel, what))
    # Any static-host configuration anywhere else in the tree
    for dirpath, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in (".git", "node_modules", "third_party", "build", "codecs")]
        for f in files:
            if f in ("wrangler.toml", "wrangler.jsonc", "netlify.toml", "vercel.json", "firebase.json"):
                rel = os.path.relpath(os.path.join(dirpath, f), root).replace(os.sep, "/")
                if not any(rel == p for p, _ in FORBIDDEN_PATHS):
                    found.append("%s: static web host configuration" % rel)
    # The desktop builder must not grow a --site mode or read the old site tree
    builder = os.path.join(root, "desktop", "build_app.py")
    if os.path.isfile(builder):
        with open(builder, encoding="utf-8", errors="replace") as fh:
            text = fh.read()
        if SITE_BUILDER.search(text):
            found.append("desktop/build_app.py: a --site option")
        if WEBSITE_REF.search(text):
            found.append("desktop/build_app.py: a reference to the old site tree")
    return found


def check(root):
    folder = os.path.join(root, ".github", "workflows")
    found = []
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if name.endswith((".yml", ".yaml")):
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                text = f.read()
            shown = os.path.join(".github/workflows", name)
            found += web_problems(shown, text) + release_problems(shown, text)
    found += tree_problems(root)
    return found


def self_test():
    for line in ["uses: actions/deploy-pages@v4", "      - uses: actions/upload-pages-artifact@v3", "      pages: write",
                 "      name: github-pages", "        tag_name: test-build", "run: echo https://w2wfp.github.io/x",
                 "branch: gh-pages", "run: npx netlify deploy --prod", "          name: w2wfp-cps-site",
                 "          path: build/site", "          python3 site/build.py --out build/site", "  site:"]:
        assert web_problems("t", line), line
    for line in ["# no GitHub Pages deploy (actions/deploy-pages)", "      - uses: softprops/action-gh-release@v2",
                 "      contents: write", "        name: RadioWorks ${{ github.ref_name }}",
                 "          python3 desktop/build_app.py --out build/desktop-app"]:
        assert not web_problems("t", line), line
    untagged = "jobs:\n  r:\n    steps:\n      - uses: softprops/action-gh-release@v2\n"
    tagged = "jobs:\n  r:\n    if: startsWith(github.ref, 'refs/tags/v')\n    steps:\n      - uses: softprops/action-gh-release@v2\n"
    step_tagged = ("jobs:\n  r:\n    steps:\n      - if: github.ref_type == 'tag'\n"
                   "        run: gh release upload v1 x\n")
    by_hand = "jobs:\n  r:\n    if: github.event_name == 'workflow_dispatch'\n    steps:\n      - run: gh release create t\n"
    assert release_problems("t", untagged) and release_problems("t", by_hand)
    assert not release_problems("t", tagged) and not release_problems("t", step_tagged)
    # a clean tree passes
    with tempfile.TemporaryDirectory() as root:
        os.makedirs(os.path.join(root, "desktop"))
        with open(os.path.join(root, "desktop", "build_app.py"), "w", encoding="utf-8") as f:
            f.write("import argparse\nap = argparse.ArgumentParser()\nap.add_argument('--out')\n")
        assert not check_forced(root), "clean tree failed"
        # each returning web item fails
        for rel in ("site/index.html", "site/build.py", "site/templates/base.html", "functions/api/amsat-tle.js",
                    "docs/dev/website.md", "build/site/index.html", "wrangler.toml", "netlify.toml", "vercel.json",
                    "desktop/cps/cloudflare-build.sh", ".nojekyll"):
            with tempfile.TemporaryDirectory() as tree:
                os.makedirs(os.path.join(tree, "desktop"))
                target = os.path.join(tree, rel)
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with open(target, "w", encoding="utf-8") as f:
                    f.write("x")
                assert tree_problems(tree), rel
        with tempfile.TemporaryDirectory() as tree:
            os.makedirs(os.path.join(tree, "desktop"))
            with open(os.path.join(tree, "desktop", "build_app.py"), "w", encoding="utf-8") as f:
                f.write("import argparse\nap.add_argument('--site')\n")
            assert tree_problems(tree), "--site option"
        with tempfile.TemporaryDirectory() as tree:
            os.makedirs(os.path.join(tree, "desktop"))
            with open(os.path.join(tree, "desktop", "build_app.py"), "w", encoding="utf-8") as f:
                f.write("x = 'site/build.py'\n")
            assert tree_problems(tree), "site builder reference"
        # a workflow that builds a site or has a site job fails; a desktop-app job passes
        os.makedirs(os.path.join(root, ".github", "workflows"))
        with open(os.path.join(root, ".github", "workflows", "x.yml"), "w", encoding="utf-8") as f:
            f.write("jobs:\n  desktop-app:\n    steps:\n      - run: python3 desktop/build_app.py --out build/desktop-app\n")
        assert not check(root), "clean workflow failed"
        with open(os.path.join(root, ".github", "workflows", "x.yml"), "w", encoding="utf-8") as f:
            f.write("jobs:\n  site:\n    steps:\n      - run: python3 site/build.py --out build/site\n")
        assert check(root), "site workflow passed"
    print("check_no_web: self-test passed")


def check_forced(root):
    """For the self-test: the tree checks only (a test tree has no workflows)."""
    return tree_problems(root)


def main(argv):
    if argv[1:2] == ["--self-test"]:
        self_test()
        return 0
    root = argv[1] if len(argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
    found = check(root)
    for line in found:
        print(line)
    if found:
        print("No web CPS, web flasher, website tree or public test build: users only download the desktop build for "
              "their computer from a version release (AGENTS.md).")
        return 1
    print("check_no_web: no web CPS, website tree, static host, public test build or untagged release")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))

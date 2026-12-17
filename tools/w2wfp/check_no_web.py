#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""W2WFP: users get the CPS one way, the desktop program for their computer, from a version release. Fails when a
workflow would put the CPS or the flasher on the web (GitHub Pages, a github.io address or another static host),
refresh a public test build, or publish a release or pre-release outside a version tag, so a change that brings one
back stops at the pull request instead of reaching main.

    check_no_web.py [ROOT]
    check_no_web.py --self-test

Checks every file in .github/workflows. The site is still built, because the desktop programs wrap it; it may only
travel between jobs as a temporary artifact. Needs PyYAML.
"""
import os
import re
import sys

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
]
# A step that publishes a release
RELEASE_ACTION = re.compile(r"action-gh-release|create-release|upload-release-asset|ncipollo/release-action")
RELEASE_RUN = re.compile(r"\bgh\s+release\s+(create|upload|edit)\b")
# A condition that limits it to a version tag
TAG_ONLY = re.compile(r"startsWith\(\s*github\.ref\s*,\s*'refs/tags/|github\.ref_type\s*==\s*'tag'")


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


def check(root):
    folder = os.path.join(root, ".github", "workflows")
    found = []
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if name.endswith((".yml", ".yaml")):
            with open(os.path.join(folder, name), encoding="utf-8") as f:
                text = f.read()
            shown = os.path.join(".github/workflows", name)
            found += web_problems(shown, text) + release_problems(shown, text)
    return found


def self_test():
    for line in ["uses: actions/deploy-pages@v4", "      - uses: actions/upload-pages-artifact@v3", "      pages: write",
                 "      name: github-pages", "        tag_name: test-build", "run: echo https://w2wfp.github.io/x",
                 "branch: gh-pages", "run: npx netlify deploy --prod"]:
        assert web_problems("t", line), line
    for line in ["# no GitHub Pages deploy (actions/deploy-pages)", "      - uses: softprops/action-gh-release@v2",
                 "      contents: write", "        name: RadioWorks ${{ github.ref_name }}"]:
        assert not web_problems("t", line), line
    untagged = "jobs:\n  r:\n    steps:\n      - uses: softprops/action-gh-release@v2\n"
    tagged = "jobs:\n  r:\n    if: startsWith(github.ref, 'refs/tags/v')\n    steps:\n      - uses: softprops/action-gh-release@v2\n"
    step_tagged = ("jobs:\n  r:\n    steps:\n      - if: github.ref_type == 'tag'\n"
                   "        run: gh release upload v1 x\n")
    by_hand = "jobs:\n  r:\n    if: github.event_name == 'workflow_dispatch'\n    steps:\n      - run: gh release create t\n"
    assert release_problems("t", untagged) and release_problems("t", by_hand)
    assert not release_problems("t", tagged) and not release_problems("t", step_tagged)
    print("check_no_web: self-test passed")


def main(argv):
    if argv[1:2] == ["--self-test"]:
        self_test()
        return 0
    root = argv[1] if len(argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
    found = check(root)
    for line in found:
        print(line)
    if found:
        print("No web CPS, web flasher or public test build: users only download the desktop build for their computer "
              "from a version release (AGENTS.md).")
        return 1
    print("check_no_web: no web CPS, Pages site, public test build or untagged release in the workflows")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))

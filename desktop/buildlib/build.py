# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""Builds the W2WFP RadioWorks CPS app pages into one directory (docs/spec/w2wfp.md).

Layout of the output:

  codeplug/, flash/, tools/, support/, docs/   the app pages of the default language
  <lang>/...                                    the same pages in another language
  data/*.json                                   what the pages and the flasher read
  static/                                       CSS, scripts, images, bundled firmware (shared by every language)
  downloads/rfoundry-tool.zip                   the rfoundry tool for the flasher's manual install kit
"""
import datetime
import hashlib
import html
import importlib.util
import json
import os
import posixpath
import re
import shutil

from . import device, docs as docsmod, i18n, repo, shots, tmpl, toolzip

# the repository address, for the "edit this page" links and issue links
DEFAULT_REPO = "https://github.com/w2wfp/radioworks"
# where users help each other: every failure message links it, next to the GitHub issues
COMMUNITY_URL = "https://www.facebook.com/groups/radiofoundry/"
# W2WFP (docs/spec/w2wfp.md 34): where to support the project, on every page
SUPPORT_URL = "https://ko-fi.com/w2wfp"
W2_RADIO = "dm32"	# the primary radio whose boot picture the cards use (RadioWorks ships firmware for dm32 and dm36)
# The CPS flasher and Codeplug Editor read the radio list from data/radios.json: RadioWorks ships firmware for the
# DM-32UV (W2_RADIO) and DM-36; the DM-1701 is in the editor list for radio-to-radio copies and as the #sim practice
# radio. The flasher offers only the radios with an image in static/firmware/bundled.json (docs/spec/w2wfp.md 61).
W2_EDITOR_RADIOS = (W2_RADIO, "dm36", "dm1701")
BOARD_ORDER = {"supported": 0, "testing": 1, "in_progress": 2, "planned": 3}


def _release_version():
	"""tools/release_version.py: the release names (vYY.M[.N][bN]) and their order."""
	spec = importlib.util.spec_from_file_location("release_version", repo.path("tools", "release_version.py"))
	mod = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(mod)
	return mod


release_version = _release_version()


def release_and_beta(versions, beta):
	"""The release the flasher installs (the newest name among the images' versions; they are all one release's, ""
	for none) and the pre-release it offers (beta when it is newer, else "")."""
	release = release_version.newest(versions) or ""
	if beta and release_version.parse(beta) is None:
		raise repo.SourceError("--beta %s is not a release name (tools/release_version.py)" % beta)
	if beta and release and release_version.parse(beta) <= release_version.parse(release):
		beta = ""
	return release, beta


class Site:
	def __init__(self, out, repo_url=DEFAULT_REPO, ref="main", firmware=None, strict=False, log=print, beta="", i18n_dir=None):
		self.out = out
		self.repo_url = repo_url.rstrip("/")
		self.ref = ref
		self.firmware = firmware
		self.beta = beta
		self.strict = strict
		self.log = log
		self.warnings = []
		self.i18n_dir = i18n_dir	# desktop/cps/i18n unless given (a test's languages)
		self.i18n = i18n.load(i18n_dir)
		self.tpl = tmpl.Templates(repo.path("desktop", "cps", "templates"), self.i18n.t)
		self.shots = shots.Shots()
		self.git = repo.git("rev-parse", "--short=8", "HEAD", default="unknown")
		# where the tools send error reports (report.js); unset: none are sent
		self.sentry_dsn = os.environ.get("RFOUNDRY_SENTRY_DSN", "")
		self.branch = repo.git("branch", "--show-current", default="")
		self.git_dirty = bool(repo.git("status", "--porcelain", "--untracked-files=no")) and not os.environ.get("RFOUNDRY_VERSION")
		self.release_version = os.environ.get("RFOUNDRY_VERSION", "")
		self.version = self.release_version or repo.git("describe", "--tags", "--always", "--dirty", default=self.git)
		now = datetime.datetime.now(datetime.timezone.utc)
		self.built = now.strftime("%Y-%m-%d")
		self.built_at, self.built_iso = now.strftime("%Y-%m-%d %H:%M UTC"), now.strftime("%Y-%m-%dT%H:%MZ")
		self.git_full = repo.git("rev-parse", "HEAD", default="")
		self.asset_version = self.static_hash()
		self.tool = None	# downloads/rfoundry-tool.zip, once built (toolzip.write)

	@staticmethod
	def static_hash():
		"""A short hash of desktop/cps/static: the version stamped on scripts and styles, so it changes with their
		content (an uncommitted change included) and a browser never mixes cached files of two builds."""
		h = hashlib.sha256()
		for dirpath, dirs, files in sorted(os.walk(repo.path("desktop", "cps", "static"))):
			dirs.sort()
			for f in sorted(files):
				p = os.path.join(dirpath, f)
				h.update(os.path.relpath(p, repo.ROOT).encode())
				with open(p, "rb") as fh:
					h.update(fh.read())
		return h.hexdigest()[:10]

	def warn(self, msg):
		self.warnings.append(msg)
		self.log("warning: " + msg)

	# -----------------------------------------------------------------------------------------------------------
	# data

	def load(self):
		self.features = repo.features()
		self.fmap = {f["name"]: f for f in self.features}
		self.variants = repo.variants()
		vids = [v["id"] for v in self.variants]
		all_boards, self.planned = repo.boards(list(self.fmap), vids)
		# W2WFP (docs/spec/w2wfp.md 34, 61): RadioWorks ships firmware for the DM-32UV and DM-36. Both are in
		# data/radios.json for the flasher and editor; the DM-1701 is editor-only (Transfer and the #sim practice radio).
		self.editor_boards = [b for b in all_boards if b["id"] in W2_EDITOR_RADIOS]
		self.boards = [b for b in all_boards if b["id"] == W2_RADIO]
		self.planned = []
		self.boards.sort(key=lambda b: (BOARD_ORDER[b["status"]], b["order"]))
		self.flash = repo.flash_boards()
		with open(repo.path("desktop", "cps", "data", "screens.json"), encoding="utf-8") as f:
			self.screens = json.load(f)
		for f in self.features:
			if "group" not in f:
				f["group"], f["title"], f["bytes"], f["notes"] = "Other", f["name"], {}, ""
		for v in self.variants:
			for off in v["off"]:
				if off["name"] not in self.fmap:
					raise repo.SourceError("variant %s turns off unknown switch %s" % (v["id"], off["name"]))
		for name, entry in self.screens["screens"].items():
			if entry["group"] not in self.screens["groups"]:
				self.warn("desktop/cps/data/screens.json: screen %s has group %s, not in \"groups\"" % (name, entry["group"]))
		for b in self.editor_boards:
			names = repo.screens(b["gallery"])
			b["screens"] = [n for n in names if self.screen(n) is not None] if device.has_display(b) else []
			if b["flash"].get("board") and b["flash"]["board"] not in self.flash["boards"]:
				raise repo.SourceError("boards/%s/board.toml: flash board %s isn't in rfoundry" % (b["id"],
														 b["flash"]["board"]))
		self.groups = []
		for f in self.features:
			if f["group"] not in self.groups:
				self.groups.append(f["group"])
		self.releases = repo.releases(self.firmware)
		self.release, self.beta = release_and_beta([m["version"] for m, _ in self.releases], self.beta)

	def json_data(self):
		radios = []
		for b in self.editor_boards:
			r = {k: b[k] for k in ("id", "name", "maker", "model", "also", "kind", "order", "status", "bands",
					       "power", "gallery", "cpu", "display", "docs", "flash", "backup", "unsupported",
					       "unsupported_reasons", "not_written", "not_written_reasons", "unconfirmed", "unconfirmed_reasons", "default_off", "required", "config", "screens", "codeplug", "volts",
					       "clock", "variants", "variant_pattern", "variant_check")}
			if b.get("variant_boards"):
				r["variant_boards"] = b["variant_boards"]
			r["support"] = docsmod.plain(b["summary"])
			r["image"] = "static/img/radios/%s.svg" % b["id"]
			r["frame_image"] = "static/img/radios/%s-frame.svg" % b["id"]
			r["frame_geometry"] = b["frame_geometry"]
			radios.append(r)
		planned = [{"radio": p["radio"], "support": p["support"], "status": p["status"], "pr": p["pr"],
			    "hardware_needed": p["hardware_needed"]} for p in self.planned]
		features = [{k: f.get(k) for k in ("name", "title", "group", "help", "needs", "bytes", "notes")}
			    for f in self.features]
		return {
			"site.json": {"format": "rfoundry-site/1", "git": self.git, "version": self.version, "built": self.built,
				      "release": self.release, "beta": self.beta,
				      "branch": self.branch, "repo": self.repo_url, "community": COMMUNITY_URL, "support": SUPPORT_URL, "languages": self.i18n.languages, "default_language": self.i18n.default,
				      "reports": {"sentry_dsn": self.sentry_dsn}, "tool": self.tool},
			"radios.json": {"radios": radios, "planned": planned},
			"features.json": {"groups": self.groups, "features": features, "reported": repo.reported_features()},
			"variants.json": {"variants": self.variants},
			"flash-boards.json": self.flash,
			"c7000-stub.json": repo.c7000_stub(),
			"f4-stub.json": repo.f4_stub(),
			"screens.json": self.screens,
			"releases.json": {"releases": self.release_list()},
		}

	def firmware_line(self, lang):
		"""The footer's firmware release (what the flasher installs) and the changelog: the GitHub releases, or main's
		commits when no tagged release is installed."""
		rels = self.repo_url + "/releases"
		log = rels if self.release else self.repo_url + "/commits/main"
		line = '<a href="%s">%s</a>' % (html.escape(log), html.escape(self.i18n.t(lang, "footer.changelog")))
		if self.release:
			line = '<a href="%s/tag/%s">%s</a> · %s' % (html.escape(rels), html.escape(self.release),
				html.escape(self.i18n.t(lang, "footer.firmware", version=self.release)), line)
		return line

	def commit_time(self, commit):
		"""A commit's time (Unix seconds) for manifests from before they carried git_time; None when the clone
		doesn't have it"""
		t = repo.git("show", "-s", "--format=%ct", commit, default="") if commit else ""
		return int(t) if t.isdigit() else None

	def release_list(self):
		out = []
		for m, img in self.releases:
			out.append({"board": m["board"], "variant": m.get("variant", "full"), "version": m["version"],
				    "git": m.get("git"), "git_time": m.get("git_time") or self.commit_time(m.get("git_full")),
				    "features": m.get("features", ""), "off": m.get("off"),
				    "image": "firmware/%s/%s" % (m["board"], m["image"]["file"]),
				    "manifest": "firmware/%s/%s" % (m["board"], os.path.basename(img)[:-4] + ".json"),
				    "size": m["image"]["size"], "sha256": m["image"]["sha256"]})
		return out

	# -----------------------------------------------------------------------------------------------------------
	# output helpers

	def write(self, rel, text):
		p = os.path.join(self.out, rel)
		os.makedirs(os.path.dirname(p), exist_ok=True)
		with open(p, "w", encoding="utf-8") as f:
			f.write(text)

	def page(self, lang, rel, title, content, page_class, description="", scripts="", nav="", footer="", styles=""):
		"""A page of the app: rel is its path inside the language's tree; footer goes above the footer's line.
		styles: stylesheet links ahead of the app's own, so site.css overrides them"""
		prefix = self.i18n.prefix(lang)
		full = prefix + rel
		depth = full.count("/")
		root = "../" * depth
		meta = next(l for l in self.i18n.languages if l["code"] == lang)
		many = len(self.i18n.languages) > 1
		langs = ('<details class="lang-switch"><summary aria-label="%s" title="%s">%s</summary><nav aria-label="%s">%s</nav>'
			 '</details>' % (html.escape(self.t(lang, "nav.languages")), html.escape(self.t(lang, "nav.languages")),
					 html.escape(meta["code"].upper()), html.escape(self.t(lang, "nav.languages")), "".join(
			'<a href="%s%s%s"%s lang="%s" hreflang="%s" data-hint="%s" data-go="%s" data-no="%s">%s</a>' % (
				root, self.i18n.prefix(l["code"]), rel, ' aria-current="true"' if l["code"] == lang else "",
				l["code"], l["code"], html.escape(self.t(l["code"], "nav.lang_hint")),
				html.escape(self.t(l["code"], "nav.lang_go")), html.escape(self.t(l["code"], "nav.lang_no")),
				html.escape(l["name"]))
			for l in self.i18n.languages))) if many else ""
		ctx = {"lang": lang, "dir": meta.get("dir", "ltr"), "title": title, "root": root,
		       "home": root + prefix, "content": content, "page_class": page_class,
		       "description": description or self.i18n.t(lang, "site.tagline"), "scripts": scripts, "styles": styles, "footer": footer,
		       "languages": langs,
		       "git": self.git, "assets": self.asset_version, "version": self.version, "built": self.built,
		       "built_at": self.built_at, "built_iso": self.built_iso, "git_full": self.git_full,
		       "git_stamp": self.git + ("-dirty" if self.git_dirty else ""), "firmware_release": self.firmware_line(lang),
		       "repo": self.repo_url, "community": COMMUNITY_URL, "support": SUPPORT_URL, "nav_current": nav}
		ctx["nav"] = self.nav(lang, ctx["home"], nav)
		self.write(full, self.tpl.render("base", ctx, lang).replace("{{root}}", root).replace("{{home}}", root + prefix))

	def nav(self, lang, home, current):
		items = [("flash", "flash/index.html"), ("codeplug", "codeplug/index.html"), ("docs", "docs/index.html"),
			 ("tools", "tools/index.html"), ("support", "support/index.html")]
		dl = '<a href="%s/releases/latest" target="_blank" rel="noopener">%s</a>' % (html.escape(self.repo_url),
												html.escape(self.i18n.t(lang, "nav.download")))
		return dl + "".join('<a href="%s%s"%s>%s</a>' % (home, href, ' aria-current="page"' if key == current else "",
						    html.escape(self.i18n.t(lang, "nav." + key)))
			       for key, href in items)

	def t(self, lang, key, **fmt):
		return self.i18n.t(lang, key, **fmt)

	def screen(self, name):
		"""A gallery screen's screens.json entry; a color page's shot in a highlight color or a theme (<page>__<color>)
		takes the page's."""
		return self.screens["screens"].get(name.partition("__")[0])

	# -----------------------------------------------------------------------------------------------------------
	# pages

	def build(self):
		self.load()
		if os.path.isdir(self.out):
			shutil.rmtree(self.out)
		os.makedirs(self.out)
		self.docs = docsmod.Docs(self.repo_url, self.ref, self.i18n.codes, self.i18n.default)
		shutil.copytree(repo.path("desktop", "cps", "static"), os.path.join(self.out, "static"))
		self.version_imports(os.path.join(self.out, "static", "js"))
		shutil.rmtree(os.path.join(self.out, "static", "img", "radios", "src"), ignore_errors=True)
		for b in self.editor_boards:
			img = device.render(b, b["name"])
			self.write("static/img/radios/%s-frame.svg" % b["id"], img["frame"])
			b["frame_geometry"] = img["geometry"]
			b["render"] = img
			if b["id"] == W2_RADIO:
				with open(repo.path("docs", "ux", "screens", b["gallery"], "boot.png"), "rb") as f:
					boot = f.read()
				self.shots.use(b["gallery"], img["geometry"]["screen_pct"]["width"] if device.has_display(b) else 0)
				self.write("static/img/radios/%s.svg" % b["id"], device.boot(img, boot) if device.has_display(b) else img["frame"])
			else:
				self.write("static/img/radios/%s.svg" % b["id"], img["frame"])
		self.tool = toolzip.write(os.path.join(self.out, "downloads"))
		data = self.json_data()
		for name, obj in data.items():
			self.write("data/" + name, json.dumps(obj, indent=1, ensure_ascii=False) + "\n")
		self.copy_firmware()
		for lang in self.i18n.codes:
			self.docs_assets(lang)
			self.flash_page(lang)
			self.tools_page(lang)
			self.support_pages(lang)
			self.codeplug_page(lang)
			self.docs_pages(lang)
			self.not_found(lang)
		scales = self.shots.write(self.out)
		self.log("screenshots: " + ", ".join("%s x%d" % gk for gk in scales.items()))
		self.check_links()
		for problem in i18n.check(self.i18n_dir):
			self.warn(problem)
		missing = self.i18n.unused_check()
		if missing:
			self.warn("keys missing from the %s catalog: %s" % (self.i18n.default, ", ".join(missing)))
		return self.warnings

	LINK = re.compile(r'(?:href|src)="([^"]*)"')

	def check_links(self):
		"""Every relative href and src in the pages names a file the build wrote (a directory: its index.html)."""
		broken = {}
		for dirpath, _, files in os.walk(self.out):
			for f in files:
				if not f.endswith(".html"):
					continue
				page = os.path.join(dirpath, f)
				with open(page, encoding="utf-8") as fh:
					text = fh.read()
				for url in self.LINK.findall(text):
					url = html.unescape(url).split("#")[0].split("?")[0]
					if not url or re.match(r"[a-z][a-z0-9+.-]*:|//|\{\{", url):
						continue
					target = os.path.normpath(os.path.join(dirpath, url))
					if os.path.isdir(target):
						target = os.path.join(target, "index.html")
					if not os.path.exists(target):
						broken.setdefault(url, os.path.relpath(page, self.out))
		for url, page in sorted(broken.items()):
			self.warn("broken link %s (first in %s)" % (url, page))

	def version_imports(self, js_dir):
		"""Stamp the build into the scripts' relative imports (./x.js -> ./x.js?v=<git>), so a browser that cached
		one module of an earlier build doesn't mix it with the new ones (the pages stamp the entry scripts)."""
		for dirpath, _, files in os.walk(js_dir):
			for f in files:
				if f.endswith(".js"):
					p = os.path.join(dirpath, f)
					with open(p, encoding="utf-8") as fh:
						text = fh.read()
					text = re.sub(r'((?:from|import)\s+"\.{1,2}/[^"?]+\.js)"', r'\1?v=%s"' % self.asset_version, text)
					with open(p, "w", encoding="utf-8") as fh:
						fh.write(text)

	def copy_firmware(self):
		for m, img in self.releases:
			d = os.path.join(self.out, "firmware", m["board"])
			os.makedirs(d, exist_ok=True)
			shutil.copy2(img, d)
			shutil.copy2(img[:-4] + ".json", d)
			with open(img, "rb") as f:
				if hashlib.sha256(f.read()).hexdigest() != m["image"]["sha256"]:
					raise repo.SourceError("%s doesn't match its manifest" % img)
		if self.releases:
			self.log("firmware: %d image(s) from %s" % (len(self.releases), self.firmware))

	def docs_assets(self, lang):
		n = self.docs.copy_assets(os.path.join(self.out, self.i18n.prefix(lang)))
		if lang == self.i18n.default:
			self.log("docs: %d pages, %d other files" % (len(self.docs.pages), n))

	def flash_page(self, lang):
		# the radio's picture with its screen laid over it (static/js/flasher/radiotop.js)
		for b in self.boards:
			if device.has_display(b):
				self.shots.use(b["gallery"], shots.css_px(".rt-pic", "max-width"))
		subset = {k: v for k, v in self.i18n.subset(lang, ("flash.", "state.", "status.", "variant.", "group.", "feature.", "report.", "editor.qdmr.note.", "update.")).items()
			  if not k.startswith("flash.beta.")}
		strings = json.dumps(subset, ensure_ascii=False).replace("</", "<\\/")
		scripts = ('<script type="application/json" id="i18n">%s</script>'
			   '<script type="module" src="{{root}}static/js/flasher/app.js?v=%s"></script>' % (strings, self.asset_version))
		beta = self.tpl.partial("beta_notice", {"repo": self.repo_url, "community": COMMUNITY_URL, "home": "{{home}}"}, lang)
		self.page(lang, "flash/index.html", self.t(lang, "flash.title"), self.tpl.render("flash", {"beta": beta}, lang),
			  "flash", scripts=scripts, nav="flash", footer=self.tpl.partial("flash_log", {"errors": self.errors_paragraph(lang)}, lang))

	def tools_page(self, lang):
		strings = json.dumps(self.i18n.subset(lang, ("tools.", "flash.convert.", "update.")),
				     ensure_ascii=False).replace("</", "<\\/")
		scripts = ('<script type="application/json" id="i18n">%s</script>'
			   '<script type="module" src="{{root}}static/js/tools.js?v=%s"></script>' % (strings, self.asset_version))
		self.page(lang, "tools/index.html", self.t(lang, "tools.title"),
			  self.tpl.render("tools", {}, lang), "tools", scripts=scripts, nav="tools")

	def support_pages(self, lang):
		strings = json.dumps(self.i18n.subset(lang, ("support.dl.", "flash.err.", "flash.net.", "flash.part.incomplete", "flash.progress.", "flash.stay_on_page", "update.")),
				     ensure_ascii=False).replace("</", "<\\/")
		scripts = ('<script type="application/json" id="i18n">%s</script>'
			   '<script type="module" src="{{root}}static/js/supportpage.js?v=%s"></script>' % (strings, self.asset_version))
		self.shots.use("160x120i5", 200)	# the About page picture (support.html)
		self.page(lang, "support/index.html", self.t(lang, "support.title"),
			  self.tpl.render("support", {"issues": self.repo_url + "/issues/new/choose"}, lang), "support",
			  description=self.t(lang, "support.lead"), scripts=scripts, nav="support")
		items = self.faq_items(lang)
		self.page(lang, "support/faq.html", self.t(lang, "faq.title"), self.tpl.render("faq", {"items": items}, lang),
			  "support", description=self.t(lang, "faq.lead"), nav="support")

	def faq_items(self, lang):
		"""The FAQ (desktop/cps/faq/<lang>.md, English where the language has no file): each "## " line a question, the
		lines under it its answer, as Markdown."""
		path = repo.path("desktop", "cps", "faq", lang + ".md")
		if not os.path.isfile(path):
			path = repo.path("desktop", "cps", "faq", "en.md")
		with open(path, encoding="utf-8") as f:
			text = re.sub(r"<!--.*?-->", "", f.read(), flags=re.S)
		items = []
		for part in re.split(r"^## ", text, flags=re.M)[1:]:
			question, _, answer = part.partition("\n")
			body = self.docs.md.render(answer.strip())
			body = re.sub(r'href="(?!https?://|#|/|\{\{)([^"]*)"', lambda m: 'href="{{home}}%s"' % self.faq_link(m.group(1)), body)
			body = re.sub(r'href="(https?://[^"]*)"', r'href="\1" target="_blank" rel="noopener"', body)
			items.append('<details class="faq-item"><summary>%s</summary>%s</details>' % (html.escape(question.strip()), body))
		if not items:
			raise repo.SourceError("%s: no FAQ items (\"## \" lines)" % path)
		return "".join(items)

	@staticmethod
	def faq_link(href):
		"""A link in desktop/cps/faq/*.md to a docs page, written as a repository link (../../docs/user/x.md#a), as that
		page's place in the app (docs/user/x.html#a)."""
		target, sep, anchor = href.partition("#")
		resolved = posixpath.normpath(posixpath.join("desktop/cps/faq", target))
		if resolved.startswith("docs/") and resolved.endswith(".md"):
			return docsmod.site_path(resolved) + sep + anchor
		return href

	def codeplug_page(self, lang):
		strings = json.dumps(self.i18n.subset(lang, ("editor.", "flash.part.", "flash.net.", "report.", "flash.progress.", "flash.stay_on_page", "update.")), ensure_ascii=False).replace("</", "<\\/")
		scripts = ('<script type="application/json" id="i18n">%s</script>'
			   '<script src="{{root}}static/vendor/tom-select/tom-select.complete.min.js?v=%s"></script>'
			   '<script type="module" src="{{root}}static/js/editor/app.js?v=%s"></script>' % (strings, self.asset_version, self.asset_version))
		styles = '<link rel="stylesheet" href="{{root}}static/vendor/tom-select/tom-select.default.css?v=%s">\n' % self.asset_version
		self.page(lang, "codeplug/index.html", self.t(lang, "editor.title"), self.tpl.render("codeplug", {}, lang),
			  "codeplug", description=self.t(lang, "editor.lead"), scripts=scripts, styles=styles, nav="codeplug", footer=self.reports_footer(lang))

	def errors_paragraph(self, lang):
		"""The error tracker's note, folded into the flasher's one privacy note: only when the build has an address."""
		return "<p>%s</p>" % html.escape(self.t(lang, "report.privacy_text")) if self.sentry_dsn else ""

	def reports_footer(self, lang):
		"""The privacy note on automatic error reports, on the pages that send them: only when the build has an address."""
		return self.tpl.partial("error_reports", {}, lang) if self.sentry_dsn else ""

	def docs_pages(self, lang):
		sections = []
		for sec in docsmod.SECTIONS:
			pages = self.docs.section_pages(sec)
			if not pages:
				continue
			links = "".join('<li><a href="{{home}}%s">%s</a></li>' % (p["out"], html.escape(self.docs.title_for(p, lang)))
					for p in pages)
			sections.append(self.tpl.partial("docs_section", {
				"title": self.t(lang, "docs.section." + sec), "blurb": self.t(lang, "docs.blurb." + sec),
				"links": links}, lang))
		self.page(lang, "docs/index.html", self.t(lang, "docs.title"),
			  self.tpl.render("docs_index", {"sections": "".join(sections)}, lang), "docs", nav="docs")
		for sec in docsmod.SECTIONS:
			pages = self.docs.section_pages(sec)
			for i, p in enumerate(pages):
				if p["out"] == "docs/index.html":
					continue
				body, toc, fallback = self.docs.render(p, lang)
				here = posixpath.dirname(p["out"])
				side = "".join('<li><a href="%s"%s>%s</a></li>' % (
					docsmod.relpath(q["out"], here), ' aria-current="page"' if q is p else "",
					html.escape(self.docs.title_for(q, lang))) for q in pages)
				toc_html = "".join('<li class="l%d"><a href="#%s">%s</a></li>' % (lvl, hid, html.escape(text))
						   for lvl, hid, text in toc)
				prev_next = ""
				if sec == "user":
					prev = pages[i - 1] if i > 0 else None
					nxt = pages[i + 1] if i + 1 < len(pages) else None
					prev_next = "".join('<a class="%s" href="%s">%s</a>' % (cls, docsmod.relpath(q["out"], here),
											 html.escape(self.docs.title_for(q, lang)))
							    for cls, q in (("prev", prev), ("next", nxt)) if q)
				ctx = {"body": body, "side": side, "toc": toc_html, "section": self.t(lang, "docs.section." + sec),
				       "source": "%s/blob/%s/%s" % (self.repo_url, self.ref, p["src"]), "prev_next": prev_next,
				       "fallback": ('<p class="notice">%s</p>' % html.escape(self.t(lang, "docs.fallback")))
				       if fallback else ""}
				if fallback:
					ctx["body"] = '<div lang="%s">%s</div>' % (self.i18n.default, body)
				self.page(lang, p["out"], self.docs.title_for(p, lang), self.tpl.render("doc", ctx, lang), "doc",
					  nav="docs")

	def not_found(self, lang):
		"""404.html in each language's tree: the app server serves the one nearest the missing address."""
		self.page(lang, "404.html", self.t(lang, "notfound.title"), self.tpl.render("notfound", {}, lang), "404")

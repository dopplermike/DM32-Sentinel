# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
"""The CPS app's string catalogs: the check every catalog must pass
(desktop/buildlib/i18n.py check), plural forms, and a whole build with a second language made up for the test.
Needs desktop/requirements.txt (tools/ci.sh runs it with the app build's Python).

    python3 desktop/test/i18n_test.py
"""
import json
import os
import re
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from buildlib import build, i18n, repo  # noqa: E402

EN = repo.path("desktop", "cps", "i18n", "en.json")


def catalogs(tmp, extra, languages=None, raw=None):
	"""desktop/cps/i18n in tmp: the real en.json, a test language "es" with the keys in extra (or the text raw)."""
	shutil.copy(EN, os.path.join(tmp, "en.json"))
	langs = languages or [{"code": "en", "name": "English", "dir": "ltr", "locale": "en-US"},
			      {"code": "es", "name": "Español", "dir": "ltr", "locale": "es-ES"}]
	with open(os.path.join(tmp, "languages.json"), "w", encoding="utf-8") as f:
		json.dump({"default": "en", "languages": langs}, f)
	with open(os.path.join(tmp, "es.json"), "w", encoding="utf-8") as f:
		f.write(raw if raw is not None else json.dumps(extra, ensure_ascii=False))
	return tmp


class Check(unittest.TestCase):
	def problems(self, extra=None, **kw):
		with tempfile.TemporaryDirectory() as tmp:
			return i18n.check(catalogs(tmp, extra or {}, **kw))

	def test_repository_catalogs_pass(self):
		self.assertEqual(i18n.check(), [])
		# the fork's catalogs may lag behind new English keys; each message must still name a catalog
		for msg in i18n.missing():
			self.assertRegex(msg, r"^desktop/cps/i18n/[a-z]+\.json: \d+ key\(s\) not translated: ")

	def test_missing_keys_listed(self):
		with tempfile.TemporaryDirectory() as tmp:
			catalogs(tmp, {"nav.radios": "Radios"})
			out = i18n.missing(tmp)
		self.assertEqual(len(out), 1)
		self.assertRegex(out[0], r"^desktop/cps/i18n/es\.json: \d+ key\(s\) not translated: ")
		self.assertNotIn("nav.radios,", out[0])
		with tempfile.TemporaryDirectory() as tmp:
			with open(EN, encoding="utf-8") as f:
				full = {k: v for k, v in json.load(f).items() if not k.startswith("_")}
			# a plural family needs only .other (a language may have other forms than English)
			self.assertEqual(i18n.missing(catalogs(tmp, {k: v for k, v in full.items() if not k.endswith(".one")})), [])

	def test_good_translation_passes(self):
		self.assertEqual(self.problems({"_about": "x", "nav.radios": "Radios", "screens.count.one": "una captura · {display}",
						"screens.count.other": "{n} capturas · {display}",
						"screens.count.many": "{n} de capturas · {display}"}), [])

	def test_unknown_key(self):
		p = self.problems({"nav.nothing": "x"})
		self.assertEqual(len(p), 1)
		self.assertIn("nav.nothing: not in en.json", p[0])

	def test_plural_of_a_plain_key_is_refused(self):
		p = self.problems({"nav.radios.one": "Radio"})
		self.assertIn("add the plural forms there first", p[0])

	def test_placeholders_kept(self):
		self.assertIn("placeholders", self.problems({"radio.description": "Una radio"})[0])
		self.assertIn("placeholders", self.problems({"radio.description": "{name} {extra}"})[0])
		# the count's form for one may leave the number out, the others may not
		self.assertEqual(self.problems({"screens.count.one": "una · {display}"}), [])
		self.assertIn("placeholders", self.problems({"screens.count.other": "capturas · {display}"})[0])

	def test_html_tags_kept(self):
		with tempfile.TemporaryDirectory() as tmp:
			catalogs(tmp, {})
			p = os.path.join(tmp, "en.json")
			with open(p, encoding="utf-8") as f:
				en = json.load(f)
			en["test.tagged"] = "Press <b>Start</b> at <radio address>"
			with open(p, "w", encoding="utf-8") as f:
				json.dump(en, f)
			with open(os.path.join(tmp, "es.json"), "w", encoding="utf-8") as f:
				json.dump({"test.tagged": "Pulse Iniciar en <dirección>"}, f)
			self.assertIn("HTML tags", i18n.check(tmp)[0])
			with open(os.path.join(tmp, "es.json"), "w", encoding="utf-8") as f:
				json.dump({"test.tagged": "Pulse <b>Iniciar</b> en <dirección de la radio>"}, f)
			self.assertEqual(i18n.check(tmp), [])

	def test_bad_json_and_duplicates(self):
		self.assertIn("es.json", self.problems(raw="{\"nav.radios\": ")[0])
		self.assertIn("duplicate keys: nav.radios", self.problems(raw='{"nav.radios": "a", "nav.radios": "b"}')[0])
		self.assertIn("not a string", self.problems({"nav.radios": 3})[0])

	def test_languages_file(self):
		p = self.problems(languages=[{"code": "en", "name": "English"}, {"code": "Spanish", "name": "Español"}])
		self.assertTrue(any("needs a code" in x for x in p), p)


class Plurals(unittest.TestCase):
	def setUp(self):
		self.tmp = tempfile.mkdtemp()
		catalogs(self.tmp, {"screens.count.one": "una captura · {display}", "screens.count.other": "{n} capturas · {display}"},
			 languages=[{"code": "en", "name": "English"}, {"code": "es", "name": "Español"}, {"code": "fr", "name": "Français"}])
		shutil.copy(os.path.join(self.tmp, "en.json"), os.path.join(self.tmp, "fr.json"))
		self.c = i18n.load(self.tmp)

	def tearDown(self):
		shutil.rmtree(self.tmp)

	def test_forms(self):
		self.assertEqual(self.c.t("en", "screens.count", n=1, display="d"), "1 screen · d")
		self.assertEqual(self.c.t("en", "screens.count", n=0, display="d"), "0 screens · d")
		self.assertEqual(self.c.t("es", "screens.count", n=1, display="d"), "una captura · d")
		self.assertEqual(self.c.t("es", "screens.count", n=4, display="d"), "4 capturas · d")
		self.assertEqual(i18n.plural("fr", 0), "one")
		self.assertEqual(i18n.plural("pt-BR", 1), "one")
		self.assertEqual(i18n.plural("ru", 22), "few")

	def test_scripts_get_the_language_forms_only(self):
		es = self.c.subset("es", ("screens.",))
		self.assertEqual(es["screens.count.other"], "{n} capturas · {display}")
		self.assertEqual(es["screens.count.one"], "una captura · {display}")
		self.assertEqual(self.c.subset("en", ("screens.",))["screens.count.one"], "{n} screen · {display}")


class SecondLanguage(unittest.TestCase):
	"""A whole build with a made-up Spanish catalog: pages under /es/, the switcher, and English for every key the
	catalog lacks."""

	@classmethod
	def setUpClass(cls):
		cls.tmp = tempfile.mkdtemp()
		cls.out = os.path.join(cls.tmp, "app")
		os.makedirs(os.path.join(cls.tmp, "i18n"))
		cats = catalogs(os.path.join(cls.tmp, "i18n"),
				{"nav.flash": "Instalar (es)", "flash.title": "Instalar (es)"})
		site = build.Site(cls.out, "https://github.com/o/r", "main", log=lambda *a: None, i18n_dir=cats)
		cls.warnings = site.build()

	@classmethod
	def tearDownClass(cls):
		shutil.rmtree(cls.tmp)

	def read(self, rel):
		with open(os.path.join(self.out, rel), encoding="utf-8") as f:
			return f.read()

	def test_builds_clean(self):
		self.assertEqual(self.warnings, [])

	def test_pages_under_the_code(self):
		for rel in ("flash/index.html", "codeplug/index.html", "tools/index.html", "support/index.html",
			    "support/faq.html", "docs/index.html", "404.html"):
			page = self.read("es/" + rel)
			self.assertIn('<html lang="es" dir="ltr">', page, rel)
		self.assertIn('<html lang="en" dir="ltr">', self.read("flash/index.html"))
		self.assertFalse(os.path.exists(os.path.join(self.out, "es", "index.html")))

	def test_switcher(self):
		page = self.read("es/flash/index.html")
		sw = re.search(r'<details class="lang-switch">(.*?)</details>', page).group(1)
		self.assertIn('>ES</summary>', sw)	# the menu shows the page's language
		self.assertRegex(sw, r'href="\.\./\.\./flash/index\.html" lang="en" hreflang="en" data-hint="[^"]+" data-go="[^"]+" '
			 r'data-no="[^"]+">English</a>')
		self.assertRegex(sw, r'href="\.\./\.\./es/flash/index\.html" aria-current="true" lang="es" hreflang="es" '
			 r'data-hint="[^"]+"[^>]*>Español</a>')
		self.assertIn('lang-switch', self.read("flash/index.html"))

	def test_translated_and_fallback(self):
		page = self.read("es/flash/index.html")
		self.assertIn("<title>Instalar (es) · RadioFoundry</title>", page)
		self.assertIn(">Instalar (es)</a>", page)
		self.assertIn(">Codeplug</a>", page)	# not in the catalog: English
		# links between pages stay in the language
		self.assertIn('href="../../es/codeplug/index.html"', page)

	def test_scripts_get_the_language(self):
		strings = json.loads(re.search(r'<script type="application/json" id="i18n">(.*?)</script>',
					       self.read("es/flash/index.html"), re.S).group(1).replace("<\\/", "</"))
		self.assertEqual(strings["flash.title"], "Instalar (es)")
		self.assertIn("flash.build.pack_text", strings)	# English fills in

	def test_codeplug_page_has_its_scripts_keys(self):
		# the page gets the keys under a few prefixes only: one outside them shows as the key itself (flash.net.*)
		strings = json.loads(re.search(r'<script type="application/json" id="i18n">(.*?)</script>',
					       self.read("codeplug/index.html"), re.S).group(1).replace("<\\/", "</"))
		with open(EN, encoding="utf-8") as f:
			known = set(json.load(f))
		js = repo.path("desktop", "cps", "static", "js", "editor")
		for name in sorted(os.listdir(js)):
			with open(os.path.join(js, name), encoding="utf-8") as f:
				used = set(re.findall(r'"([a-z_]+(?:\.[a-z0-9_]+)+)"', f.read())) & known
			self.assertEqual(sorted(used - set(strings)), [], name)

	def test_every_page_has_the_keys_its_modules_ask_for(self):
		# A page's script gets the keys under a few prefixes only (desktop/buildlib/build.py). A key a module asks for
		# outside them shows as the key itself: flash.stay_on_page in the editor (#938). The modules are followed through
		# their imports, since flasher/dom.js and link.js serve several pages. Only keys written out in a call to t(),
		# tOr() or opt() are seen; a key built from a variable is not.
		with open(EN, encoding="utf-8") as f:
			known = set(json.load(f))
		root = repo.path("desktop", "cps", "static", "js")
		call = re.compile(r'\b(?:t|tOr|opt)\(\s*"([a-z][a-z0-9_.]+)"')
		built = re.compile(r'\b(?:t|tOr|opt)\(\s*`([a-z][a-z0-9_.]*)\$\{')
		link = re.compile(r'(?:import|export)\s[^;]*?from\s+"(\.[^"]+)"|import\s+"(\.[^"]+)"')

		def modules(path, seen):
			if path in seen or not os.path.exists(path):
				return seen
			seen.add(path)
			with open(path, encoding="utf-8") as f:
				src = f.read()
			for m in link.finditer(src):
				rel = m.group(1) or m.group(2)
				modules(os.path.normpath(os.path.join(os.path.dirname(path), rel)), seen)
			return seen

		checked = 0
		for dirpath, _, names in os.walk(self.out):
			for name in names:
				if not name.endswith(".html"):
					continue
				with open(os.path.join(dirpath, name), encoding="utf-8") as f:
					html = f.read()
				data = re.search(r'<script type="application/json" id="i18n">(.*?)</script>', html, re.S)
				# the page's own scripts: site.js is on every page and has no catalog of its own
				entries = [e for e in re.findall(r'<script type="module" src="[^"]*static/js/([^"?]+\.js)', html) if e != "site.js"]
				if not data or not entries:
					continue
				page = os.path.relpath(os.path.join(dirpath, name), self.out)
				strings = json.loads(data.group(1).replace("<\\/", "</"))
				asked, prefixes = {}, {}
				graph = set()
				for entry in entries:
					modules(os.path.join(root, entry), graph)
				for path in graph:
					with open(path, encoding="utf-8") as f:
						src = f.read()
					for key in call.findall(src):
						if key in known:
							asked.setdefault(key, set()).add(os.path.basename(path))
					for key in built.findall(src):
						prefixes.setdefault(key, set()).add(os.path.basename(path))
				self.assertEqual({k: sorted(v) for k, v in asked.items() if k not in strings}, {}, page)
				self.assertEqual({k: sorted(v) for k, v in prefixes.items()
						  if any(x.startswith(k) for x in known) and not any(x.startswith(k) for x in strings)}, {}, page)
				checked += 1
		self.assertGreaterEqual(checked, 3, "the codeplug, flash and tools pages at least")

	def test_no_satellite_page_without_the_feature(self):
		# W2WFP (docs/spec/w2wfp.md 54): the DM-32UV builds without CONFIG_SATELLITE_TLE, so no TLE page or card
		self.assertFalse(os.path.exists(os.path.join(self.out, "tools", "satellite", "index.html")))
		self.assertNotIn("tools/satellite/", self.read("tools/index.html"))

	def test_english_docs_marked(self):
		page = self.read("es/docs/user/02-installing.html")
		self.assertIn('<p class="notice">', page)
		self.assertIn('<div lang="en">', page)


if __name__ == "__main__":
	unittest.main()

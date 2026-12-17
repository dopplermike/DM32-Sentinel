// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// W2WFP RadioWorks CPS: the Codeplug Editor and the flasher as a Windows program (docs/spec/w2wfp.md 6). Electron, because it
// carries Chromium, the browser engine whose Web Serial and WebUSB reach the radio (the system WebView doesn't).
// The site the build made (site/build.py) is in app/ and is served on 127.0.0.1 only: localhost is a secure context,
// so Web Serial works, and nothing is reachable from the network. Pages from anywhere else open in the browser.
"use strict";
const { app, BrowserWindow, Menu, dialog, shell, session, net } = require("electron");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { sameOrigin, webLink, inside } = require("./guard.js");

const ROOT = path.join(__dirname, "app");
const APP = "W2WFP RadioWorks CPS";
const MAC = process.platform === "darwin";
const APP_CSS = `
.site-header, .site-footer, .beta-links { display: none !important; }
main#main { padding-top: 12px !important; }
main#main > .wrap > h1:first-child, main#main h1:first-of-type { font-size: 1.25rem; margin: 0 0 8px; }
main#main > .wrap:first-of-type::before { content: ""; display: block; height: 44px; margin: 0 0 10px; border-radius: 6px;
	background: #13203A url("/static/img/w2wfp-lockup.svg") no-repeat 10px center / auto 36px; }
`;
const TYPES = {
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
	".jpg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff",
	".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv", ".pdf": "application/pdf",
	".zip": "application/zip", ".bin": "application/octet-stream", ".wasm": "application/wasm",
	".webmanifest": "application/manifest+json", ".xml": "application/xml",
};

// The satellite page's AMSAT bulletin (tletool.js): the site's own server fetches it for the page (site/build.py
// --serve), because AMSAT's server doesn't let a page from another origin read it. Without this route the program
// answered 404 and the page's Push and Create buttons stayed greyed out. Through Electron's net, so the system's proxy
// settings apply; capped at 1 MB and 20 s, as the site's server is
const AMSAT_TLE = "https://www.amsat.org/tle/daily-bulletin.txt";
const TLE_MAX = 1000000;
let tleCache = null;	// { at, body }: an hour, as the site's Cache-Control says
async function amsatTle(res) {
	try {
		if (tleCache === null || Date.now() - tleCache.at > 3600 * 1000) {
			const ctl = new AbortController();
			const timer = setTimeout(() => ctl.abort(), 20000);
			let body;
			try {
				const r = await net.fetch(AMSAT_TLE, { headers: { Accept: "text/plain", "User-Agent": "W2WFP RadioWorks CPS TLE updater" },
					signal: ctl.signal });
				if (!r.ok) throw new Error(`AMSAT answered ${r.status}`);
				body = Buffer.from(await r.arrayBuffer());
			} finally {
				clearTimeout(timer);
			}
			if (body.length > TLE_MAX) {
				res.writeHead(502, { "Content-Type": TYPES[".txt"] }).end("AMSAT bulletin exceeds the size limit");
				return;
			}
			tleCache = { at: Date.now(), body };
		}
		res.writeHead(200, { "Content-Type": TYPES[".txt"], "Cache-Control": "no-store" }).end(tleCache.body);
	} catch {
		res.writeHead(502, { "Content-Type": TYPES[".txt"] }).end("AMSAT bulletin is temporarily unavailable");
	}
}

// The site on 127.0.0.1, a free port: resolves to its origin
function serve() {
	const server = http.createServer((req, res) => {
		let rel;
		try {
			rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
		} catch {
			res.writeHead(400).end();
			return;
		}
		if (rel === "/api/amsat-tle") {
			amsatTle(res);
			return;
		}
		let file = path.normalize(path.join(ROOT, rel));
		if (!inside(ROOT, file)) {
			res.writeHead(403).end();
			return;
		}
		try {
			if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
		} catch { /* not there: 404 below */ }
		fs.readFile(file, (err, data) => {
			if (err) {
				fs.readFile(path.join(ROOT, "404.html"), (e2, nf) => res.writeHead(404, { "Content-Type": TYPES[".html"] }).end(e2 ? "" : nf));
				return;
			}
			res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" }).end(data);
		});
	});
	return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
}

// Which device the page may use: the one the user picks here. One candidate is taken as it is; several are listed
function choose(win, title, items, label) {
	if (items.length === 0) {
		dialog.showMessageBoxSync(win, { type: "info", title, message: "No radio found. Check the cable and that the radio is on." });
		return "";
	}
	if (items.length === 1) return items[0].id;
	const pick = dialog.showMessageBoxSync(win, {
		type: "question", title, message: "Choose the radio's port:",
		buttons: [...items.map(label), "Cancel"], cancelId: items.length, noLink: true,
	});
	return pick < items.length ? items[pick].id : "";
}

// The session outlives the window: macOS keeps the program after the last window closes and the Dock makes a new one on
// the same session, so the handlers go on it once. A second copy of them answers the one callback Chromium allows
// twice and it throws "One-time callback was called more than once" (the Mac's crash). Which window is asked on the
// spot, because the one they were made with is gone by then.
let wired = null;
function devices(win) {
	const s = win.webContents.session;
	if (wired === s) return;
	wired = s;
	const here = () => BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null;
	// The radio's ports, for the program's own pages only. The site uses no WebHID, so HID is never granted
	s.setPermissionCheckHandler((wc, permission, requestingOrigin) =>
		["serial", "usb"].includes(permission) && sameOrigin(requestingOrigin, origin));
	s.setDevicePermissionHandler((d) => ["serial", "usb"].includes(d.deviceType) && sameOrigin(d.origin, origin));
	s.on("select-serial-port", (event, ports, wc, callback) => {
		event.preventDefault();
		const w = here();
		callback(w ? choose(w, "Serial port", ports.map((p) => ({ ...p, id: p.portId })),
			(p) => `${p.displayName || p.portName || "Port"}${p.portName && p.displayName ? ` (${p.portName})` : ""}`) : "");
	});
	s.on("select-usb-device", (event, details, callback) => {
		event.preventDefault();
		const w = here();
		callback(w ? choose(w, "USB device", details.deviceList.map((d) => ({ ...d, id: d.deviceId })),
			(d) => d.productName || `USB ${d.vendorId.toString(16)}:${d.productId.toString(16)}`) : "");
	});
}

// The program's window: one at a time, made again when macOS reopens the program from the Dock
function createWindow(origin) {
	const win = new BrowserWindow({
		width: 1360, height: 900, title: APP, autoHideMenuBar: false, backgroundColor: "#f6f6f4",
		icon: path.join(__dirname, "icon.png"),
		webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
	});
	devices(win);
	// A program, not a web page: the site's header, footer and community boxes go; the title stays the program's
	win.on("page-title-updated", (e, title) => {
		e.preventDefault();
		win.setTitle(`${APP} · ${title.replace(/ · RadioFoundry$/, "")}`);
	});
	win.webContents.on("did-finish-load", () => win.webContents.insertCSS(APP_CSS));
	const go = (p) => win.loadURL(origin + p);
	Menu.setApplicationMenu(Menu.buildFromTemplate([
		...(MAC ? [{ role: "appMenu" }] : []),	// macOS's own menu: About, Settings, Quit
		{ label: "File", submenu: [{ label: "Codeplug Editor", accelerator: "CmdOrCtrl+E", click: () => go("/codeplug/index.html") },
			{ label: "Install Firmware", click: () => go("/flash/index.html") }, { type: "separator" }, { role: "quit" }] },
		// macOS sends the editing keys through the menu bar: Cmd C, V, X, A and Z reach the window as menu commands, so
		// without this menu a Mac has no copy or paste at all. A text field's own right-click menu has the same items
		{ label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" },
			{ role: "paste" }, ...(MAC ? [{ role: "pasteAndMatchStyle" }] : []), { role: "delete" }, { type: "separator" },
			{ role: "selectAll" }] },
		{ label: "View", submenu: [{ role: "reload" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
			{ type: "separator" }, { role: "togglefullscreen" }, { role: "toggleDevTools" }] },
		{ label: "Help", submenu: [{ label: "Manual", click: () => go("/docs/index.html") },
			{ label: "License and Credits", click: () => shell.openPath(path.join(__dirname, "NOTICE.md")) },
			{ label: "About", click: () => dialog.showMessageBox(win, { title: APP, message: `${APP} ${app.getVersion()}`,
				detail: "Kenwood-style programming for the Baofeng DM-32UV, by W2WFP RadioWorks.\n\n" +
					"Based on RadioFoundry (radiofoundry.org), © The RadioFoundry Authors, MIT License. " +
					"W2WFP changes © W2WFP RadioWorks, MIT License.\n\n" +
					"Not affiliated with or endorsed by the RadioFoundry project, Baofeng or Kenwood. KPG is a " +
					"Kenwood product name, used only to describe the workflow.\n\nHelp > License and Credits has the full notices." }) }] },
	]));
	go("/codeplug/index.html");
	return win;
}

let origin = "";

// Links off this program (GitHub, the community, radioid.net) open in the browser, web pages only. On every window,
// a window.open child (the editor's Install Firmware) included
const away = (url) => {
	if (webLink(url)) shell.openExternal(url);
};
app.on("web-contents-created", (e, wc) => {
	wc.setWindowOpenHandler(({ url }) => {
		if (sameOrigin(url, origin)) return { action: "allow" };
		away(url);
		return { action: "deny" };
	});
	wc.on("will-navigate", (event, url) => {
		if (!sameOrigin(url, origin)) {
			event.preventDefault();
			away(url);
		}
	});
});

app.whenReady().then(async () => {
	origin = await serve();
	createWindow(origin);
});
// macOS keeps the program and its menu bar after the last window closes; the Dock icon opens a new window
app.on("window-all-closed", () => {
	if (!MAC) app.quit();
});
app.on("activate", () => {
	if (MAC && origin && !BrowserWindow.getAllWindows().length) createWindow(origin);
});

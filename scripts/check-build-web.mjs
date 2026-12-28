// Prüft dist-web/ nach dem Build (Vorbild: pdf-ausfuellen):
//  1) keine externen Ressourcen; erlaubt sind nur Navigationslinks (Kopfleiste, Impressum, Datenschutz, Quellcode)
//  2) keine internen Begriffe (scripts/interne-begriffe.mjs) in Ausgabe und Quelltexten
//  3) keine Netzwerkzugriffe im Programm (fetch, XMLHttpRequest, WebSocket …) außer im Service Worker
//  4) Pflichtdateien; sw.js mit vollständiger Dateiliste
//  5) kein eval / new Function / WebAssembly, kein innerHTML im eigenen Quelltext, keine Inline-Skripte oder -Stile (CSP)
//  6) Schriften und Lizenzen; nur helles Erscheinungsbild
//  7) gemeinsame Kopfleiste: Kopie unverändert (Prüfsumme)
//  8) Mediabunny steckt im Worker, nicht in der Startdatei
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { APPS } from "../src/gemeinsam/kopf/apps.ts";
import { pruefsummePruefen } from "../src/gemeinsam/kopf/pruefsumme.mjs";
import { interneBegriffeZaehlen, quelltexteDurchsuchen } from "./interne-begriffe.mjs";

const OUT = "dist-web";
const probleme = [];
const fehler = (t) => probleme.push(t);
if (!existsSync(join(OUT, "index.html"))) {
  console.error(`✗ ${OUT}/index.html fehlt – bitte „npm run build“ ausführen.`);
  process.exit(1);
}
const auflisten = (o) => readdirSync(o, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(o, join(e.parentPath, e.name)).replaceAll("\\", "/"));
const dateien = auflisten(OUT);
const text = (d) => readFileSync(join(OUT, d), "utf8");
const istText = (d) => /\.(html|js|css|webmanifest|svg|json|txt)$/.test(d);
const html = text("index.html");
const css = dateien.filter((d) => d.endsWith(".css")).map(text).join("\n");

// 1) externe Ressourcen
const START = "https://www.dusberger.com/";
const ERLAUBT = [START, ...["#werkzeuge", "#ueber", "#kontakt", "impressum/", "datenschutz/"].map((x) => START + x),
  ...APPS.filter((a) => a.status === "live").flatMap((a) => [a.url, a.quellcode])];
for (const m of html.matchAll(/<(\w+)[^>]*?\b(?:src|href|action)\s*=\s*["']?\s*((?:https?:)?\/\/[^"'\s>]+)/gi))
  if (m[1].toLowerCase() !== "a" || !ERLAUBT.includes(m[2])) fehler(`index.html: externe Ressource ${m[2]}`);
for (const m of css.matchAll(/(?:url\(\s*["']?|@import\s+["'])((?:https?:)?\/\/[^"')\s]+)/gi)) fehler(`CSS: externe Ressource ${m[1]}`);
for (const d of dateien.filter(istText)) {
  const s = text(d);
  for (const cdn of ["cdnjs", "jsdelivr", "unpkg", "googleapis", "gstatic", "googletagmanager", "google-analytics"]) if (s.includes(cdn)) fehler(`${d}: CDN-/Tracking-Verweis „${cdn}“`);
  // 2) interne Begriffe
  if (interneBegriffeZaehlen(s)) fehler(`${d}: enthält einen internen Begriff`);
  if (!d.endsWith(".js")) continue;
  if (/\bimport\s*\(?\s*["'](https?:)?\/\//.test(s)) fehler(`${d}: externer Import`);
  // 3) Netzwerkzugriffe
  if (d !== "sw.js") for (const m of s.matchAll(/(?<![\w$.])(?:fetch\s*\(|new\s+(?:XMLHttpRequest|WebSocket|EventSource|WebTransport)\b)|sendBeacon/g)) fehler(`${d}: Netzwerkzugriff „${m[0]}“`);
  // 5) eval
  if (/\beval\s*\(|\bnew\s+Function\s*\(|\bWebAssembly\b/.test(s)) fehler(`${d}: enthält eval, new Function oder WebAssembly`);
}
for (const d of quelltexteDurchsuchen(".")) fehler(`Quelltext ${d}: enthält einen internen Begriff`);

// 4) Pflichtdateien
for (const d of ["sw.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.svg", "favicon.ico"]) if (!dateien.includes(d)) fehler(`Pflichtdatei fehlt: ${d}`);
const liste = JSON.parse(/const DATEIEN = (\[.*?\]);/.exec(text("sw.js"))?.[1] ?? "[]"), soll = dateien.filter((d) => d !== "sw.js");
if (liste.length !== soll.length || soll.some((d) => !liste.includes(d))) fehler("sw.js: Dateiliste unvollständig");

// 5) CSP-Tauglichkeit
if (/<script(?![^>]*\bsrc=)/i.test(html) || /<style/i.test(html) || /<[^>]+\s(?:style|on\w+)=/i.test(html)) fehler("index.html: Inline-Skript, -Stil oder -Ereignis");
for (const d of auflisten("src").filter((x) => /\.ts$/.test(x))) if (/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/.test(readFileSync(join("src", d), "utf8"))) fehler(`src/${d}: innerHTML o. Ä.`);

// 6) Schriften, Lizenzen, Farben
for (const s of ["inter-latin-400-normal", "inter-latin-500-normal", "inter-latin-600-normal", "outfit-latin-300-normal", "outfit-latin-500-normal"])
  if (!dateien.some((d) => d.startsWith(`assets/${s}-`))) fehler(`Schrift fehlt: ${s}`);
for (const n of ["Mediabunny", "Inter", "Outfit"]) if (!html.includes(`<b>${n}</b>`)) fehler(`index.html: Lizenz für ${n} fehlt`);
if (!html.includes("Mozilla Public License Version 2.0")) fehler("index.html: Text der MPL 2.0 fehlt");
if ((html.match(/SIL OPEN FONT LICENSE Version 1\.1/g) ?? []).length !== 2) fehler("index.html: zwei OFL-Texte erwartet");
if (/\{\{\w+\}\}/.test(html)) fehler("index.html: offener Platzhalter");
if (!/<meta name="color-scheme" content="light"/.test(html) || !/<meta name="theme-color" content="#f2f3f2"/.test(html)) fehler("index.html: color-scheme/theme-color");
if (/prefers-color-scheme|data-farbschema|color-scheme:\s*dark/.test(css) || !/color-scheme:\s*light/.test(css)) fehler("CSS: nur helles Erscheinungsbild erlaubt");

// 7) Kopfleiste
for (const f of pruefsummePruefen("src/gemeinsam/kopf")) fehler(`src/gemeinsam/kopf: ${f} (Kopie nicht von Hand ändern)`);
if ((html.match(/<header class="dk-kopf"/g) ?? []).length !== 1 || !html.includes('id="vollmenue"')) fehler("index.html: gemeinsame Kopfleiste fehlt");

// 8) Startdatei klein halten
const start = [...html.matchAll(/src="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
for (const d of start) if (statSync(join(OUT, d)).size > 80_000 || /VideoSampleSink|matroska/i.test(text(d))) fehler(`${d}: Mediabunny steckt in der Startdatei`);

const kb = Math.round(dateien.reduce((s, d) => s + statSync(join(OUT, d)).size, 0) / 1024);
if (probleme.length) {
  console.error(`✗ ${OUT}/ (${dateien.length} Dateien, ${kb} KB) – Prüfung fehlgeschlagen:\n  ` + probleme.join("\n  "));
  process.exit(1);
}
console.log(`✓ ${OUT}/ (${dateien.length} Dateien, ${kb} KB): keine externen Ressourcen, keine Netzwerkzugriffe, keine internen Begriffe, ` +
  "Service Worker mit vollständiger Dateiliste, kein eval, CSP-tauglich, Schriften und Lizenzen, nur hell, Kopfleiste unverändert.");

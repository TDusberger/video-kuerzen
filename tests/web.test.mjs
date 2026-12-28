// Auslieferung: Header aus vercel.json, CSP, Icons, Service Worker/Offline, Kopf-Modul, Build-Prüfung.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pruefsummeBerechnen, pruefsummePruefen } from "../src/gemeinsam/kopf/pruefsumme.mjs";
import { feld, oeffnen, speichern, umgebung } from "./browser.mjs";
import { gruppe, PROJEKT } from "./hilfen.mjs";
import { routenAnwenden, routenAusVercelJson, WEB } from "./vercel-server.mjs";

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

export async function ausfuehren() {
  const g = gruppe("Auslieferung (dist-web, Header aus vercel.json)");
  let aus = "", ok = true;
  try { aus = execFileSync(process.execPath, ["scripts/check-build-web.mjs"], { cwd: PROJEKT, encoding: "utf8", stdio: "pipe" }); } catch (e) { ok = false; aus = e.stderr; }
  g.pruefe("Build-Prüfung", ok, aus.trim().slice(0, 300));
  const kopie = join(PROJEKT, "src/gemeinsam/kopf"), original = join(PROJEKT, "../dusberger-com/gemeinsam/kopf");
  g.gleich("Kopf-Modul: Prüfsumme", pruefsummePruefen(kopie), []);
  if (existsSync(original)) g.gleich("Kopf-Modul: gleich dem Original in dusberger-com", pruefsummeBerechnen(kopie).gesamt, pruefsummeBerechnen(original).gesamt);
  const routen = routenAusVercelJson(), kopf = (p) => routenAnwenden(routen, p).header;
  g.gleich("CSP streng (kein unsafe-*, kein blob:, keine fremden Quellen)", kopf("/")["content-security-policy"], CSP);
  g.gleich("Sicherheitsheader", ["x-content-type-options", "referrer-policy", "x-frame-options", "cross-origin-opener-policy"].map((n) => kopf("/index.html")[n]), ["nosniff", "no-referrer", "DENY", "same-origin"]);
  const asset = "/assets/" + readdirSync(join(WEB, "assets")).find((d) => d.endsWith(".css"));
  g.pruefe("Zwischenspeicher: Seite no-cache, Assets unveränderlich", kopf("/")["cache-control"] === "no-cache" && kopf("/sw.js")["cache-control"] === "no-cache" && /immutable/.test(kopf(asset)["cache-control"]));
  const datei = (d) => readFileSync(join(WEB, d)), masse = (b) => `${b.readUInt32BE(16)}×${b.readUInt32BE(20)}`, ico = datei("favicon.ico");
  const iconSvg = datei("icon.svg").toString(), favSvg = datei("favicon.svg").toString();
  g.pruefe("Icon: Schieferblau, weißes Schlüsselloch und Abzeichen „Schere am Filmstreifen“ (aus dusberger-com/docs/icons)",
    iconSvg.includes('fill="#1f3a5f"') && iconSvg.includes('fill="#ffffff"') && iconSvg.includes('fill="#d5deea"') && iconSvg.includes('data-zeichen="schere"') && iconSvg.includes("<rect x=\"15.5\""));
  g.pruefe("Favicon: vereinfacht – nur die Schere weiß auf Schieferblau, ohne Abzeichen und Filmstreifen",
    /viewBox="0 0 32 32"/.test(favSvg) && favSvg.includes('fill="#1f3a5f"') && favSvg.includes('data-zeichen="schere"') && favSvg.includes('stroke="#ffffff"') && !favSvg.includes("#d5deea") && !favSvg.includes('x="15.5"'));
  g.pruefe("Icons gleich der Vorlage in dusberger-com", ["icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.svg", "favicon.ico"]
    .every((d) => !existsSync(join(PROJEKT, "../dusberger-com/docs/icons/video-kuerzen", d)) || datei(d).equals(readFileSync(join(PROJEKT, "../dusberger-com/docs/icons/video-kuerzen", d)))));
  g.pruefe("Manifest: maskable-Icon eingetragen", JSON.parse(datei("manifest.webmanifest").toString()).icons.some((i) => i.purpose === "maskable" && i.src === "icon-maskable-512.png"));
  g.gleich("Icon: favicon.ico mit 16 und 32", [ico.readUInt16LE(4), ico[6], ico[7], ico[22], ico[23]], [2, 16, 16, 32, 32]);
  g.gleich("Icon: Maße 192, 512, maskable 512, Apple 180", ["icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png"].map((d) => masse(datei(d))), ["192×192", "512×512", "512×512", "180×180"]);
  g.pruefe("Manifest: alle Icons vorhanden", JSON.parse(datei("manifest.webmanifest").toString()).icons.every((i) => datei(i.src).length));

  const u = await umgebung();
  try {
    const p = await u.seite({ sw: "allow" });
    g.pruefe("Fußzeile: Impressum, Datenschutz, Lizenzen", await p.evaluate(() => ["impressum", "datenschutz"].every((t) => document.querySelector(`footer a[href*="${t}"]`)) && !!document.querySelector("#lizenzen")));
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.reload();
    await p.waitForFunction(() => navigator.serviceWorker.controller);
    await p.waitForTimeout(500);
    g.pruefe("Alle Dateien gefunden", u.server.protokoll.every((x) => x.status === 200), u.server.protokoll.filter((x) => x.status !== 200).map((x) => x.pfad).join());
    u.server.gesperrt = true; // „Server weg“
    await p.reload();
    const vorher = u.server.protokoll.length;
    await oeffnen(p, "mov-25-pcm.mov");
    await feld(p, "zielFeld", "3");
    const e = await speichern(p, "offline.mp4");
    g.pruefe("Offline: öffnen, schneiden, speichern", e.gut, e.text || e.fehler);
    // /sw.js fragt der Browser von sich aus an (Prüfung auf eine neue Fassung des Service Workers)
    g.gleich("Vom Öffnen bis zum Speichern keine einzige Anfrage an den Server (außer der Update-Prüfung des Browsers für sw.js)", u.server.protokoll.slice(vorher).map((x) => x.pfad).filter((x) => x !== "/sw.js"), []);
    const cache = await p.evaluate(async () => { const n = await caches.keys(); const l = await (await caches.open(n[0])).keys(); return { n: n.length, fremd: l.filter((r) => !r.url.startsWith(location.origin)).length, video: l.filter((r) => /\.(mp4|mov|webm)$|blob:/.test(r.url)).length }; });
    g.gleich("Zwischenspeicher enthält nur eigene Programmdateien", cache, { n: 1, fremd: 0, video: 0 });
    g.gleich("Keine fremden Anfragen, CSP-Verstöße oder Skriptfehler", [...new Set(u.probleme)], []);
  } finally { await u.schliessen(); }
  return g;
}

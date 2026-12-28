// Ansicht bei 375 und 1280 px mit geladenem Video und mehreren Schnitten: Überlaufen, Kontraste AA, Fokus, Fingergröße, Fußzeile.
// Bildschirmfotos: tests/.tmp/bilder.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { feld, kopfAuf, oeffnen, schnitt, umgebung, werte } from "./browser.mjs";
import { gruppe, TMP } from "./hilfen.mjs";

/** Läuft im Browser: Texte mit Kontrast unter 4,5:1 (große Schrift 3:1), halbtransparente Flächen eingerechnet. */
function kontrastMaengel() {
  const rgba = (s) => { const m = (s.match(/[\d.]+/g) ?? []).map(Number); return m.length < 3 ? [0, 0, 0, 0] : [m[0], m[1], m[2], m[3] ?? 1]; };
  const ueber = (o, u) => { const a = o[3] + u[3] * (1 - o[3]); return a ? [0, 1, 2].map((i) => (o[i] * o[3] + u[i] * u[3] * (1 - o[3])) / a).concat(a) : [0, 0, 0, 0]; };
  const lum = (c) => c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const maengel = []; let anzahl = 0;
  const bereich = document.querySelector("dialog[open]") ?? document.body;
  for (const e of bereich.querySelectorAll("*")) {
    if (["SCRIPT", "STYLE", "OPTION", "CANVAS"].includes(e.tagName)) continue;
    const eingabe = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !/checkbox|radio|file/.test(e.type);
    if (!eingabe && ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!e.checkVisibility({ visibilityProperty: true })) continue;
    let hg = [255, 255, 255, 1]; const schichten = [];
    for (let x = e; x; x = x.parentElement) { const b = rgba(getComputedStyle(x).backgroundColor); if (b[3] > 0) { schichten.push(b); if (b[3] === 1) break; } }
    while (schichten.length) hg = ueber(schichten.pop(), hg);
    const cs = getComputedStyle(e), t = ueber(rgba(cs.color), hg), [a, b] = [lum(t), lum(hg)].sort((x, y) => y - x), w = (a + 0.05) / (b + 0.05);
    anzahl++;
    if (w < (parseFloat(cs.fontSize) >= 24 ? 3 : 4.5)) maengel.push(`${e.tagName}#${e.id}.${e.className} ${w.toFixed(2)}`);
  }
  return { maengel, anzahl };
}

export async function ausfuehren() {
  const g = gruppe("Ansicht bei 375 und 1280 px");
  const bilder = join(TMP, "bilder");
  mkdirSync(bilder, { recursive: true });
  const u = await umgebung();
  const ansicht = async ([breite, hoehe, handy]) => {
    const n = `${breite} px`;
    try {
      const p = await u.seite({ breite, hoehe, handy });
      const foto = (name) => p.screenshot({ path: join(bilder, `${breite}-${name}.png`), fullPage: !/dialog/.test(name) });
      const ohneUeberlauf = async (was) => g.pruefe(`${n}: ${was} ohne waagerechtes Überlaufen`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const kontrast = async (was) => { const k = await p.evaluate(kontrastMaengel); g.pruefe(`${n}: ${was} Kontraste AA`, k.anzahl > 3 && !k.maengel.length, k.maengel.slice(0, 4).join("; ") || `${k.anzahl} Texte`); };
      const klein = async (was, sel) => g.gleich(`${n}: ${was} groß genug für den Finger`, await p.locator(sel).evaluateAll((e) => e.filter((x) => x.checkVisibility()).map((x) => [x.id || x.className, x.getBoundingClientRect()]).filter(([, b]) => b.height < 43.5 || b.width < 38).map(([i, b]) => `${i} ${Math.round(b.width)}×${Math.round(b.height)}`)), []);
      await p.evaluate(() => document.fonts.ready);
      await foto("1-start"); await ohneUeberlauf("Start"); await kontrast("Start");
      await oeffnen(p, "mp4-30.mp4");
      await schnitt(p, 300, 419); await schnitt(p, 900, 960); await schnitt(p, 1500, 1544);
      await feld(p, "zielFeld", "0:50"); await feld(p, "anfangFeld", "5");
      await kopfAuf(p, 700); await p.click("#ausschneiden");
      const w = await werte(p);
      g.gleich(`${n}: drei Schnitte, Ziellänge erreicht`, [await p.locator("#schnittliste li").count(), w.laenge], [3, "0:50,000"]);
      await p.waitForTimeout(1200);
      await foto("2-geschnitten"); await ohneUeberlauf("geschnitten"); await kontrast("geschnitten");
      if (handy) await klein("Knöpfe und Felder", "#schneiden button, #schneiden select, #schneiden input[type=text], #dateiknopf");
      await p.click("#ausschneidenAbbrechen");
      if (handy) {
        const b = await p.locator(".zl-griff--ende").evaluate((e) => { e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height * 0.6]; });
        const cdp = await p.context().newCDPSession(p), t = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: b[1] }] });
        const vorher = await werte(p);
        await t("touchStart", b[0]); for (const d of [5, 10, 20]) await t("touchMove", b[0] + d); await t("touchEnd");
        const nachher = await werte(p);
        g.pruefe(`${n}: Griff mit dem Finger ziehen`, nachher.e > vorher.e && nachher.laenge === "0:50,000", `${vorher.e} → ${nachher.e}`);
      }
      for (let i = 0; i < 6; i++) await p.click("#zlGroesser");
      await ohneUeberlauf("Zeitleiste vergrößert"); await p.waitForTimeout(700); await foto("3-zoom");
      // Alle Bedienelemente mit der Tabulatortaste erreichbar, Fokus überall sichtbar, alle benannt
      await p.locator("#haupt").focus();
      const ohne = [], reihe = [];
      for (let i = 0; i < 80; i++) {
        await p.keyboard.press("Tab");
        const f = await p.evaluate(() => { const e = document.activeElement, s = getComputedStyle(e); return { id: e.id || String(e.className), rand: (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2) || s.boxShadow !== "none", ende: !e.closest("main"), name: e.getAttribute("aria-label") || e.textContent.trim() || e.labels?.[0]?.textContent.trim() }; });
        if (f.ende) break;
        reihe.push(f.id); if (!f.rand || !f.name) ohne.push(f.id);
      }
      g.gleich(`${n}: Fokus sichtbar und jedes Element benannt`, ohne, []);
      const noetig = ["dateiknopf", "bildZurueck", "abspielen", "bildVor", "fassung", "anfangFeld", "endeFeld", "zielFeld", "teiler", "anfangHier", "endeHier", "ausschneiden", "zlZoom", "aufloesung", "qualitaet", "mitTon", "speichern"];
      g.pruefe(`${n}: alles mit der Tastatur erreichbar`, noetig.every((x) => reihe.includes(x)) && ["anfang", "ende", "kopf"].every((x) => reihe.some((y) => y.includes(`zl-griff--${x}`))) && reihe.filter((x) => /schnittweg/.test(x)).length === 3, `${reihe.length} Halte; fehlt: ${noetig.filter((x) => !reihe.includes(x))}`);
      const regler = await p.locator('[role="slider"]').evaluateAll((e) => e.map((x) => ["aria-label", "aria-valuemin", "aria-valuemax", "aria-valuenow", "aria-valuetext"].every((a) => x.getAttribute(a))));
      g.pruefe(`${n}: Regler der Zeitleiste mit Name, Grenzen, Wert und Klartext`, regler.length >= 3 && regler.every(Boolean), `${regler.length} Regler`);
      await p.check('input[name="weg"][value="schnell"]');
      await p.click("#zlAlles"); await p.waitForTimeout(600);
      await foto("5-schnell"); await ohneUeberlauf("ohne Neuberechnung"); await kontrast("ohne Neuberechnung");
      await p.check('input[name="weg"][value="genau"]');
      await feld(p, "zielFeld", "1");
      await p.click("#speichern"); await p.waitForSelector("#ausgabeFertig:not([hidden]), #ausgabeFehler:not([hidden])", { timeout: 60_000 });
      await foto("4-dialog"); await kontrast("Dialog");
      g.pruefe(`${n}: Dialog passt ins Fenster`, await p.locator("#ausgabe").evaluate((d) => { const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && d.scrollWidth <= d.clientWidth; }));
      await p.click("#ausgabeZu");
      for (const d of await p.locator("footer summary").all()) await d.click();
      await ohneUeberlauf("Fußzeile offen"); await kontrast("alles offen");
      await p.context().close();
    } catch (e) { g.pruefe(`${n}: läuft durch`, false, e.message.split("\n").slice(0, 4).join(" ")); }
  };
  const start = async ([breite, hoehe]) => {
    const p = await u.seite({ breite, hoehe }), n = `${breite} × ${hoehe}`;
    await p.evaluate(() => document.fonts.ready);
    const a = await p.evaluate(() => {
      const ab = document.getElementById("ablage"), cs = getComputedStyle(ab), r = ab.getBoundingClientRect(), f = document.querySelector("footer.dk-fuss").getBoundingClientRect();
      const h = document.querySelector("main h1.dk-seitentitel").getBoundingClientRect();
      return { fuesse: document.querySelectorAll("footer").length, fussUnten: Math.round(f.bottom + scrollY), vh: innerHeight, main: Math.round(document.querySelector("main").getBoundingClientRect().width), h1: [Math.round(h.left), Math.round(h.top)],
        rahmen: `${cs.borderTopWidth} ${cs.borderTopStyle}`, symbol: !!ab.querySelector(".ablage__icon svg"), hoehe: Math.round(r.height), schrift: [getComputedStyle(document.querySelector("h1")).fontFamily.split(",")[0], getComputedStyle(document.body).fontFamily.split(",")[0]] };
    });
    g.pruefe(`${n}: gemeinsame Fußzeile ohne Scrollen vollständig sichtbar`, a.fuesse === 1 && a.fussUnten <= a.vh, JSON.stringify(a));
    if (breite === 1280) g.pruefe("1280 px: Seitenrahmen wie in den anderen Werkzeugen (960 px, Titel bei 184/100), Ablage gestrichelt mit Symbol, Outfit/Inter", a.main === 960 && a.h1[0] === 184 && a.h1[1] === 100 && a.rahmen === "2px dashed" && a.symbol && a.hoehe >= 200 && a.schrift.join() === "Outfit,Inter", JSON.stringify(a));
    await p.context().close();
  };
  try {
    await Promise.all([ansicht([375, 740, true]), ansicht([1280, 900, false]), start([1920, 940]), start([1280, 800])]);
    g.gleich("Keine fremden Anfragen, CSP-Verstöße oder Skriptfehler", [...new Set(u.probleme)], []);
  } finally { await u.schliessen(); }
  return g;
}

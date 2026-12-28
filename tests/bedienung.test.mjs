// Bedienung: öffnen, Vorschau, Tastatur, Zeitleiste, Kopplung, Wiedergabe, Abbrechen, Fehlerformate, Verlassen.
import { bildDa, feld, kopfAuf, oeffnen, schnellWaehlen, schnitt, speichern, umgebung, werte, zaehler } from "./browser.mjs";
import { gruppe } from "./hilfen.mjs";
import { datei } from "./testvideos.mjs";

/** teil "wiedergabe": nur die Echtzeitmessung; sie läuft ohne die anderen Gruppen daneben */
export async function ausfuehren(teil) {
  const g = gruppe(teil ? "Wiedergabe in Echtzeit" : "Bedienung");
  const u = await umgebung();
  const teile = teil ? { wiedergabe } : { zweiWege, vorschauUndTastatur, zeitleisteUndZiel, abbrechenUndVerlassen, fehlerformate, ohneFaehigkeiten };
  try {
    await Promise.all(Object.entries(teile).map(async ([name, f]) => { try { await f(g, u); } catch (e) { g.pruefe(`${name}: läuft durch`, false, e.message.split("\n").slice(0, 4).join(" ")); } }));
    g.gleich("Keine fremden Anfragen, CSP-Verstöße oder Skriptfehler", [...new Set(u.probleme)], []);
  } finally { await u.schliessen(); }
  return g;
}

async function vorschauUndTastatur(g, u) {
  const p = await u.seite();
  await oeffnen(p, "mp4-2997.mp4");
  const info = await p.innerText("#technik");
  g.pruefe("Angaben zum Video", ["1:10,070", "H.264", "640 × 360", "29,97 Bilder/s", "AAC", "44,1 kHz", "stereo"].every((t) => info.includes(t)), info);
  g.gleich("Erstes Bild in der Vorschau", await zaehler(p), 0);
  await p.locator("#bildVor").focus();
  const folge = [];
  for (const [taste, soll] of [["ArrowRight", 1], ["ArrowRight", 2], ["Shift+ArrowRight", 32], ["ArrowLeft", 31], ["ArrowLeft", 30], ["Shift+ArrowLeft", 0], ["ArrowLeft", 0]]) { await p.keyboard.press(taste); await bildDa(p, soll); folge.push((await zaehler(p)) === soll); }
  g.gleich("Pfeiltasten ±1 Bild, mit Umschalt ±1 Sekunde, angezeigtes Bild stimmt", folge, Array(7).fill(true));
  const stellen = [];
  for (const n of [1500, 1499, 1480, 777, 778, 2099]) { await kopfAuf(p, n); await bildDa(p, n); stellen.push(await zaehler(p)); }
  g.gleich("Sprünge an beliebige Bilder", stellen, [1500, 1499, 1480, 777, 778, 2099]);
  await kopfAuf(p, 400); await p.click("#anfangHier"); await kopfAuf(p, 500); await p.click("#endeHier");
  let w = await werte(p);
  g.gleich("„Anfang hier“ / „Ende hier“: angezeigtes Bild ist das erste bzw. letzte", [w.a, w.e], [400, 501]);
  await feld(p, "anfangFeld", "10,01");
  w = await werte(p);
  g.gleich("Getippte Zeit wird auf das Bild gerundet", [w.a, w.anfang], [300, "0:10,010"]);
  await feld(p, "endeFeld", "quatsch");
  g.pruefe("Unlesbare Zeit: Meldung, nichts geändert", /ist keine Zeit/.test((await werte(p)).ansage) && (await werte(p)).e === 501 && (await p.getAttribute("#endeFeld", "aria-invalid")) === "true");
  await p.locator("#bildVor").focus();
  await p.keyboard.press("Control+z"); await p.keyboard.press("Control+z");
  g.gleich("Rückgängig", [(await werte(p)).a, (await werte(p)).e], [400, 2100]);
  await p.keyboard.press("Control+y");
  g.gleich("Wiederholen", [(await werte(p)).a, (await werte(p)).e], [400, 501]);
  await p.context().close();
}

async function zeitleisteUndZiel(g, u) {
  const p = await u.seite();
  await oeffnen(p, "mp4-30.mp4");
  await feld(p, "zielFeld", "1:00");
  let w = await werte(p);
  g.gleich("Ziellänge 1:00: exakt erreicht", [w.a, w.e, w.laenge, w.status], [0, 1800, "1:00,000", "✓ Ziellänge exakt erreicht"]);
  await p.locator(".zl-griff--anfang").focus();
  await p.keyboard.press("Shift+ArrowRight"); await p.keyboard.press("ArrowRight");
  w = await werte(p);
  g.gleich("Griff „Anfang“ mit der Tastatur: Ende folgt", [w.a, w.e, w.folgt], [31, 1831, "ende"]);
  await p.locator(".zl-griff--ende").focus();
  await p.keyboard.press("End");
  w = await werte(p);
  g.gleich("Griff „Ende“: Anfang folgt, Umschalter springt um", [w.a, w.e, w.folgt], [300, 2100, "anfang"]);
  const ziehen = async (sel, dx) => { await p.locator(sel).scrollIntoViewIfNeeded(); const b = await p.locator(sel).boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + 70); await p.mouse.down(); await p.mouse.move(b.x + b.width / 2 + dx / 2, b.y + 70); await p.mouse.move(b.x + b.width / 2 + dx, b.y + 70); await p.mouse.up(); };
  await ziehen(".zl-griff--anfang", -60);
  w = await werte(p);
  g.pruefe("Griff mit der Maus ziehen: Länge bleibt exakt", w.a < 300 && w.a > 50 && w.e - w.a === 1800, `${w.a}–${w.e}`);
  await p.locator("#bildVor").focus(); await p.keyboard.press("Control+z");
  g.gleich("Eine Ziehbewegung ist ein Schritt für „Rückgängig“", (await werte(p)).a, 300);
  await schnitt(p, 600, 689);
  w = await werte(p);
  g.gleich("Mittlerer Schnitt: Länge bleibt, Anfang folgt", [w.a, w.e, w.laenge], [210, 2100, "1:00,000"]);
  g.gleich("Liste der Schnitte", await p.locator("#schnittliste li").evaluateAll((e) => e.map((x) => [x.querySelector(".schnittname").textContent, ...[...x.querySelectorAll("input")].map((i) => i.value)])), [["Schnitt 1 0:03,000", "0:20,000", "0:23,000"]]);
  await p.locator("#schnittliste input").nth(1).fill("0:22"); await p.keyboard.press("Enter");
  w = await werte(p);
  g.gleich("Schnitt einzeln ändern", [w.a, w.laenge], [240, "1:00,000"]);
  await p.locator("#teiler").fill("50");
  w = await werte(p);
  g.gleich("Aufteilen 50 %: je 120 Bilder vorn und hinten", [w.a, 2100 - w.e, w.laenge], [120, 120, "1:00,000"]);
  await p.check('input[name="folgt"][value="aus"]');
  await feld(p, "endeFeld", "1:08,4");
  g.gleich("Nicht gekoppelt, zu lang", (await werte(p)).status, "noch 2,40 s zu viel");
  await feld(p, "endeFeld", "1:02,8");
  g.gleich("Nicht gekoppelt, zu kurz", (await werte(p)).status, "3,20 s zu kurz");
  await p.check('input[name="folgt"][value="ende"]');
  await feld(p, "zielFeld", "1:30");
  g.pruefe("Ziel länger als das Video: Meldung", /länger als das Video/.test((await werte(p)).ansage) && /zu kurz/.test((await werte(p)).status), (await werte(p)).ansage);
  await p.click(".schnittweg");
  g.gleich("Schnitt zurücknehmen", await p.locator("#schnittliste li").count(), 0);
  await feld(p, "zielFeld", "");
  g.gleich("Ziellänge löschen", [(await werte(p)).status, await p.locator("#kopplung").isVisible()], ["", false]);
  // Zoom
  const breite = () => p.evaluate(() => document.getElementById("zlInhalt").offsetWidth), vorher = await breite();
  for (let i = 0; i < 12; i++) await p.click("#zlGroesser");
  g.pruefe("Zoom bis zum einzelnen Bild", (await breite()) / 2100 >= 13.5, `${((await breite()) / 2100).toFixed(1)} px je Bild`);
  const bunt = await p.waitForFunction(() => { const c = document.getElementById("zlBild"), d = c.getContext("2d").getImageData(0, 40, c.width, 1).data; const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`); return s.size > 3 && s.size; }, null, { timeout: 15_000 }).then((h) => h.jsonValue(), () => 0);
  g.pruefe("Vorschaubilder sind gezeichnet", bunt > 3, `${bunt} Farben`);
  await p.click("#zlAlles");
  g.gleich("„Alles zeigen“", await breite(), vorher);
  const welle = await p.evaluate(() => { const c = document.getElementById("zlBild"), d = c.getContext("2d").getImageData(0, 90, c.width, 1).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 90 && d[i + 2] < 150 && d[i + 3] > 200) n++; return n; });
  g.pruefe("Hüllkurve zeigt die Pieptöne", welle >= 40 && welle < 500, `${welle} Ausschläge`);
  await p.context().close();
}

async function zweiWege(g, u) {
  const p = await u.seite();
  await oeffnen(p, "key5-30.mp4");
  const zeilen = () => p.evaluate(() => [document.getElementById("wegGenau").textContent, document.getElementById("wegSchnell").textContent, document.querySelector('input[name="weg"]:checked').value]);
  let z = await zeilen();
  g.pruefe("Vorgabe „Genaue Länge“, beide Zeilen mit Länge", z[2] === "genau" && /^Ergebnis 0:30,000 · /.test(z[0]) && /^Ergebnis 0:30,000 · in wenigen Sekunden · keine Qualitätsverluste$/.test(z[1]), z.join(" | "));
  await p.waitForFunction(() => /ca\. \d+ s Rechenzeit/.test(document.getElementById("wegGenau").textContent), null, { timeout: 30_000 });
  await feld(p, "anfangFeld", "7");
  z = await zeilen();
  g.pruefe("Längen folgen den Schnitten: genau 23 s, ungefähr 25 s", /0:23,000/.test(z[0]) && /0:25,000/.test(z[1]), z.join(" | "));
  g.pruefe("Abweichung wird schon vor der Wahl erklärt", /nur an einem Schlüsselbild/.test(await p.innerText("#schnellHinweis")));
  await schnellWaehlen(p);
  const s = await p.evaluate(() => ({ zu: ["aufloesung", "qualitaet", "mitTon"].map((i) => document.getElementById(i).disabled), hinweis: document.getElementById("optionenHinweis").checkVisibility(), warum: document.getElementById("schnellHinweis").innerText, dazu: [...document.querySelectorAll(".zl-weg--dazu")].filter((e) => !e.hidden).map((e) => { const i = document.getElementById("zlInhalt").clientWidth - 36; return [(e.offsetLeft - 18) / i, e.offsetWidth / i].map((x) => Math.round(x * 30)); }) }));
  g.pruefe("Schnell: Auflösung und Qualität ausgegraut mit Hinweis, Ton wählbar", s.zu.join() === "true,true,false" && s.hinweis, JSON.stringify(s.zu));
  g.pruefe("Schnell: Grund genannt", /nur an einem Schlüsselbild beginnen.*0:02,000/.test(s.warum), s.warum);
  g.gleich("Zeitleiste zeigt, wo der Anfang landet (5 bis 7 s)", s.dazu, [[5, 2]]);
  const braun = await p.evaluate(() => { const c = document.getElementById("zlBild"), dpr = c.width / c.clientWidth, d = c.getContext("2d").getImageData(0, Math.round(18 * dpr), c.width, 1).data; let n = 0, an = false; for (let i = 0; i < d.length; i += 4) { const b = d[i] > 110 && d[i] < 165 && d[i + 2] < 60 && d[i + 3] > 150; if (b && !an) n++; an = b; } return n; });
  g.gleich("Markierung an jedem der 6 Schlüsselbilder", braun, 6);
  await p.evaluate(() => { window.gesehen = []; const c = document.getElementById("vorschau"); new MutationObserver(() => window.gesehen.push(Number(c.dataset.bild))).observe(c, { attributes: true, attributeFilter: ["data-bild"] }); });
  await feld(p, "endeFeld", "7,5"); await kopfAuf(p, 0); await bildDa(p, 0); await p.evaluate(() => { window.gesehen = []; });
  await p.click("#fassung");
  await p.waitForFunction(() => document.querySelector(".schneiden.laeuft"), null, { timeout: 5000 });
  await p.waitForFunction(() => !document.querySelector(".schneiden.laeuft"), null, { timeout: 15000 });
  const b = await p.evaluate(() => window.gesehen);
  g.pruefe("„Geschnittene Fassung“ spielt, was gespeichert wird", b[0] === 150 && b.at(-1) >= 222 && b.at(-1) < 225, `${b[0]} … ${b.at(-1)}`);
  await p.check('input[name="weg"][value="genau"]');
  g.gleich("Zurück zu „Genaue Länge“: Optionen wieder frei", await p.evaluate(() => [document.getElementById("qualitaet").disabled, [...document.querySelectorAll(".zl-weg--dazu")].filter((e) => !e.hidden).length]), [false, 0]);
  await p.context().close();
}

async function wiedergabe(g, u) {
  const p = await u.seite();
  await oeffnen(p, "mp4-30.mp4");
  await feld(p, "anfangFeld", "1"); await schnitt(p, 45, 1199); await feld(p, "endeFeld", "41,5");
  await kopfAuf(p, 0); await bildDa(p, 0);
  await p.evaluate(() => {
    window.gesehen = [];
    const c = document.getElementById("vorschau");
    new MutationObserver(() => window.gesehen.push([Number(c.dataset.bild), performance.now()])).observe(c, { attributes: true, attributeFilter: ["data-bild"] });
  });
  await p.click("#fassung");
  await p.waitForFunction(() => document.querySelector(".schneiden.laeuft"), null, { timeout: 5000 });
  await p.waitForFunction(() => !document.querySelector(".schneiden.laeuft"), null, { timeout: 15000 });
  const s = (await p.evaluate(() => window.gesehen)).filter(([n]) => n > 0), dauer = (s.at(-1)[1] - s[0][1]) / 1000;
  const inLuecke = s.filter(([n]) => n < 30 || (n >= 45 && n < 1200) || n >= 1245);
  g.pruefe("Geschnittene Fassung: überspringt die Lücken", !inLuecke.length && s[0][0] <= 32 && s.at(-1)[0] >= 1242, `${s[0][0]} … ${s.at(-1)[0]}, ${s.length} Bilder`);
  g.pruefe("Wiedergabe in Echtzeit (2 s)", dauer > 1.8 && dauer < 2.3, `${dauer.toFixed(2)} s`);
  await kopfAuf(p, 300);
  await p.locator("#haupt").focus();
  await bildDa(p, 300);
  await p.keyboard.press("Space");
  await p.waitForFunction(() => Number(document.querySelector(".zl-griff--kopf").getAttribute("aria-valuenow")) >= 310, null, { timeout: 5000 });
  await p.keyboard.press("Space");
  const n = Number(await p.getAttribute(".zl-griff--kopf", "aria-valuenow"));
  g.pruefe("Leertaste spielt ab und hält an", n >= 310 && n < 330 && !(await p.locator(".schneiden.laeuft").count()) && (await p.waitForTimeout(400), Number(await p.getAttribute(".zl-griff--kopf", "aria-valuenow"))) === n, `Bild ${n}`);
  await p.context().close();
}

async function abbrechenUndVerlassen(g, u) {
  const p = await u.seite();
  let gefragt = 0;
  p.on("dialog", (d) => { gefragt++; void d.accept(); });
  await oeffnen(p, "hd-60s.mp4");
  await p.click("#speichern");
  await p.waitForFunction(() => document.getElementById("balken").value > 0.02, null, { timeout: 30000 });
  await p.click("#ausgabeZu");
  await p.waitForFunction(() => !document.getElementById("ausgabe").open, null, { timeout: 5000 });
  g.pruefe("Abbrechen: Dialog zu, Hinweis, Schnitte noch da", /abgebrochen/.test((await werte(p)).ansage));
  const reste = () => p.evaluate(async () => { const n = []; for await (const k of (await navigator.storage.getDirectory()).keys()) n.push(k); return n; });
  g.gleich("Abbrechen hinterlässt keine Zwischendatei", await reste(), []);
  await p.selectOption("#aufloesung", { index: 1 });
  await feld(p, "zielFeld", "2");
  const e = await speichern(p, "nach-abbruch.mp4");
  g.pruefe("Danach lässt sich normal speichern (720p)", e.gut && /1280 × 720/.test(e.liste), e.text || e.fehler);
  // Heruntergeladen: keine Warnung; neue Änderung: Warnung
  await p.reload();
  g.gleich("Nach dem Herunterladen keine Warnung beim Verlassen", gefragt, 0);
  await oeffnen(p, "mp4-25-stumm.mp4");
  await feld(p, "anfangFeld", "1");
  await p.setInputFiles("#dateiwahl", datei("webm-30-stumm.webm"));
  await p.waitForSelector("#frage[open]");
  await p.click("#frageNein");
  g.pruefe("Anderes Video öffnen fragt bei ungespeicherten Schnitten", /mp4-25-stumm/.test(await p.innerText("#dateiinfo")) && (await werte(p)).a === 25);
  await p.reload();
  g.gleich("Warnung beim Verlassen mit ungespeicherten Schnitten", gefragt, 1);
  // Fremde Zwischendatei ohne offenes Fenster wird beim Start gelöscht
  await p.evaluate(async () => { await (await navigator.storage.getDirectory()).getFileHandle("video-kuerzen-verwaist.1", { create: true }); });
  await p.reload();
  await p.waitForTimeout(800);
  g.gleich("Verwaiste Zwischendateien werden beim Start gelöscht", await reste(), []);
  g.gleich("Nichts in localStorage, sessionStorage, Cookies", await p.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]), [0, 0, ""]);
  await p.context().close();
}

async function fehlerformate(g, u) {
  const p = await u.seite();
  const faelle = [["kein-video.mp4", /kein lesbares Video/], ["leer.mp4", /leer/], ["abgeschnitten.mp4", /beschädigt|unvollständig|kein lesbares|keine Bilder/], ["fremdes-verfahren.mp4", /nicht lesen.*H\.264.*(VLC|HandBrake)/s]];
  for (const [n, muster] of faelle) {
    await p.setInputFiles("#dateiwahl", datei(n));
    await p.waitForFunction(() => !document.getElementById("meldung").hidden && document.getElementById("laden").hidden, null, { timeout: 20000 });
    const t = await p.innerText("#meldung");
    g.pruefe(`${n}: verständliche Meldung`, muster.test(t) && !(await p.locator("#schneiden").isVisible()), t);
  }
  await oeffnen(p, "webm-30-stumm.webm");
  g.pruefe("Danach lässt sich ein gutes Video öffnen", !(await p.locator("#meldung").isVisible()));
  await p.setInputFiles("#dateiwahl", datei("beschaedigt.mp4"));
  await p.waitForFunction(() => /beschaedigt/.test(document.getElementById("dateiinfo").textContent), null, { timeout: 20000 });
  await p.click("#speichern");
  await p.waitForFunction(() => !document.getElementById("ausgabeFertig").hidden || !document.getElementById("ausgabeFehler").hidden, null, { timeout: 60000 });
  const e = await p.evaluate(() => [document.getElementById("ausgabeFehler").hidden, document.getElementById("ausgabeFehler").textContent, document.getElementById("pruefText").textContent]);
  g.pruefe("Beschädigte Bilddaten: Speichern endet mit Meldung, hängt nicht", !e[0] && e[1].length > 20, e.join(" | "));
  await p.context().close();
}

async function ohneFaehigkeiten(g, u) {
  const p = await u.seite({ vorher: () => { delete window.VideoDecoder; delete window.VideoEncoder; } });
  g.pruefe("Ohne WebCodecs: Meldung schon beim Start", /WebCodecs/.test(await p.innerText("#meldung")), await p.innerText("#meldung"));
  await p.context().close();
}

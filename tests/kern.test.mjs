// Rechenkern unter Node: Zeiten, Schnitte, Ziellänge, Kopplung, Bildraster, Ton-Zuschnitt, Optionen.
import { ausgabemasse, bitrateSchaetzen, dateiname } from "../src/optionen.ts";
import { nichtDekodierbar } from "../src/meldungen.ts";
import { quellbild, rasterBestimmen } from "../src/raster.ts";
import { keyLagen, schnellPlan } from "../src/schnell.ts";
import * as S from "../src/schnitt.ts";
import { aufStereo, tonBloecke, tonPlan, Umrechner } from "../src/ton.ts";
import { gruppe } from "./hilfen.mjs";

const R30 = { num: 30, den: 1, anzahl: 2100 }, R2997 = { num: 30000, den: 1001, anzahl: 2100 }, R25 = { num: 25, den: 1, anzahl: 500 };

export async function ausfuehren() {
  const g = gruppe("Rechenkern");
  g.abschnitt("Zeiten");
  g.gleich("Zeiten schreiben", [0, 1.0005, 59.9996, 61.25, 3723.004].map(S.zeitText), ["0:00,000", "0:01,001", "1:00,000", "1:01,250", "1:02:03,004"]);
  g.gleich("Zeiten lesen", ["1:00", "1:00,000", "1:00.5", "75", "75,5 s", "1:02:03,25", " 0:07 "].map(S.zeitLesen), [60000, 60000, 60500, 75000, 75500, 3723250, 7000]);
  g.gleich("Unlesbares abweisen", ["", "abc", "1:75", "1:61:00", "-5", "1:2:3:4", "1,2,3"].map(S.zeitLesen), Array(7).fill(null));
  g.pruefe("Angezeigte Zeit führt immer zum selben Bild zurück", [R30, R2997, R25, { num: 120, den: 1, anzahl: 9 }].every((r) => Array.from({ length: 5000 }, (_, n) => n).every((n) => S.bilder(r, S.zeitLesen(S.zeitText(S.sekunden(r, n))) / 1000) === n)));

  g.abschnitt("Schnitte und Ziellänge");
  const st = S.neuerStand(2100);
  let e = S.zielSetzen(R30, st, 60000);
  g.gleich("Ziel 1:00 bei 30 Bildern/s: genau 1800 Bilder", [e.stand.anfang, e.stand.ende, S.laenge(e.stand)], [0, 1800, 1800]);
  e = S.anfangSetzen(R30, e.stand, 150);
  g.gleich("Anfang verschieben: Ende folgt", [e.stand.anfang, e.stand.ende, e.stand.folgt], [150, 1950, "ende"]);
  e = S.endeSetzen(R30, e.stand, 2000);
  g.gleich("Ende verschieben: Anfang folgt", [e.stand.anfang, e.stand.ende, e.stand.folgt], [200, 2000, "anfang"]);
  e = S.schnittDazu(R30, e.stand, 500, 600);
  g.gleich("Schnitt in der Mitte wird mitgerechnet (Anfang folgt)", [e.stand.anfang, e.stand.ende, S.laenge(e.stand)], [100, 2000, 1800]);
  e = S.schnittDazu(R30, e.stand, 700, 800);
  g.gleich("Zweiter Schnitt: Anfang rückt bis 0", [e.stand.anfang, e.stand.ende, S.laenge(e.stand)], [0, 2000, 1800]);
  const zuLang = S.schnittDazu(R30, e.stand, 900, 1100);
  g.pruefe("Ziel nicht mehr erreichbar: klare Meldung, ganzes Video", /länger als das Video ohne/.test(zuLang.meldung) && zuLang.stand.anfang === 0 && zuLang.stand.ende === 2100 && S.abweichung(R30, zuLang.stand) === -100, zuLang.meldung);
  e = S.anfangSetzen(R30, S.zielSetzen(R30, st, 60000).stand, 900);
  g.pruefe("Anfang zu weit hinten: späteste mögliche Stelle, Meldung", e.stand.anfang === 300 && e.stand.ende === 2100 && /spätesten/.test(e.meldung), e.meldung);
  e = S.endeSetzen(R30, S.zielSetzen(R30, st, 60000).stand, 100);
  g.pruefe("Ende zu weit vorn: früheste mögliche Stelle, Meldung", e.stand.anfang === 0 && e.stand.ende === 1800 && /frühesten/.test(e.meldung), e.meldung);
  g.pruefe("Ziel länger als das Video", /länger als das Video \(1:10,000\)/.test(S.zielSetzen(R30, st, 80000).meldung));
  g.pruefe("Ziel kürzer als ein Bild", /kürzer als ein Bild/.test(S.zielSetzen(R30, st, 5).meldung));
  e = S.anfangSetzen(R30, { ...st, ende: 100 }, 100);
  g.pruefe("Ohne Ziel: Anfang kann nicht hinter das Ende", e.stand.anfang === 99 && /vor dem Ende/.test(e.meldung));
  e = S.endeSetzen(R30, { ...st, anfang: 100 }, 50);
  g.pruefe("Ohne Ziel: Ende kann nicht vor den Anfang", e.stand.ende === 101 && /hinter dem Anfang/.test(e.meldung));
  e = S.zielSetzen(R2997, S.neuerStand(2100), 60000);
  g.gleich("29,97 Bilder/s: 1:00 wird 59,993 s (1798 Bilder)", [S.laenge(e.stand), S.zeitText(S.sekunden(R2997, S.laenge(e.stand)))], [1798, "0:59,993"]);
  const frei = S.folgtSetzen(R30, S.zielSetzen(R30, st, 60000).stand, "aus").stand;
  g.gleich("Nicht gekoppelt: Abweichung in beide Richtungen", [S.abweichung(R30, S.endeSetzen(R30, frei, 1830).stand), S.abweichung(R30, S.anfangSetzen(R30, frei, 96).stand)], [30, -96]);

  const mitte = S.schnittDazu(R30, S.zielSetzen(R30, st, 60000).stand, 1000, 1100).stand;
  g.gleich("Aufteilen 0/50/100 % (Rest 200 Bilder)", [0, 50, 100].map((p) => { const x = S.aufteilen(R30, mitte, p).stand; return [x.anfang, x.ende, S.laenge(x), Math.round(S.anteilVorn(R30, x))]; }), [[0, 1900, 1800, 0], [100, 2000, 1800, 50], [200, 2100, 1800, 100]]);
  let s = S.schnittDazu(R30, st, 100, 200).stand;
  g.gleich("Überlappende und angrenzende Schnitte werden einer", S.schnittDazu(R30, S.schnittDazu(R30, s, 150, 250).stand, 250, 260).stand.schnitte.map((x) => [x.von, x.bis]), [[100, 260]]);
  s = S.schnittDazu(R30, s, 300, 400).stand;
  g.gleich("Schnittrand stößt am Nachbarn an", S.schnittAendern(R30, s, s.schnitte[0].id, "bis", 350).stand.schnitte.map((x) => [x.von, x.bis]), [[100, 300], [300, 400]]);
  g.gleich("Schnitt zurücknehmen", S.schnittWeg(R30, s, s.schnitte[0].id).stand.schnitte.map((x) => [x.von, x.bis]), [[300, 400]]);
  g.pruefe("Alles herausschneiden wird abgelehnt", /nichts übrig/.test(S.schnittDazu(R30, st, 0, 2100).meldung) && S.schnittDazu(R30, st, 0, 2100).stand === st);
  g.gleich("Anfang im Schnitt rückt an dessen Ende", S.anfangSetzen(R30, s, 150).stand.anfang, 200);

  // Zufallsprobe: nach jeder Änderung ist das Ziel exakt erreicht oder es gibt eine Meldung
  let z = 7, treffer = 0, falsch = 0;
  const zufall = (n) => (z = (z * 48271) % 2147483647) % n;
  for (let lauf = 0; lauf < 400; lauf++) {
    let x = S.zielSetzen(R30, S.neuerStand(2100), (1 + zufall(2000)) * 100 / 3).stand;
    for (let i = 0; i < 12; i++) {
      const w = zufall(5), y = w === 0 ? S.anfangSetzen(R30, x, zufall(2300) - 100) : w === 1 ? S.endeSetzen(R30, x, zufall(2300) - 100) : w === 2 ? S.schnittDazu(R30, x, zufall(2100), zufall(2100)) : w === 3 ? S.aufteilen(R30, x, zufall(101)) : S.folgtSetzen(R30, x, ["ende", "anfang"][zufall(2)]);
      x = y.stand;
      const gut = S.abweichung(R30, x) === 0, erreichbar = S.laenge({ ...x, anfang: 0, ende: 2100 }) >= S.zielBilder(R30, x);
      if (x.anfang < 0 || x.ende > 2100 || x.anfang >= x.ende || gut !== erreichbar) falsch++; else treffer++;
    }
  }
  g.pruefe("Zufallsprobe: 4800 Änderungen, Ziel immer exakt, wenn erreichbar", falsch === 0, `${treffer} richtig, ${falsch} falsch`);

  g.abschnitt("Bildraster");
  const f = (n, h) => Float64Array.from({ length: n }, (_, i) => h(i)), kurz = (r) => [r.num, r.den, r.anzahl, r.variabel];
  for (const [name, ts, d, soll] of [
    ["25", f(500, (i) => i / 25), 0.04, [25, 1, 500, false]], ["29,97", f(3000, (i) => (i * 1001) / 30000), 0.0334, [30000, 1001, 3000, false]],
    ["29,97 auf ms gerundet (WebM)", f(3000, (i) => Math.round((i * 1001) / 30) / 1000), 0, [30000, 1001, 3000, false]], ["23,976", f(3000, (i) => (i * 1001) / 24000), 0, [24000, 1001, 3000, false]],
    ["12,5", f(100, (i) => i / 12.5), 0.08, [25, 2, 100, false]], ["schwankend", f(300, (i) => i / 30 + 0.012 * Math.sin(i)), 0.033, [30, 1, 300, true]],
  ]) {
    const r = rasterBestimmen(ts, d);
    g.gleich(`Bildrate ${name}`, kurz(r), soll);
    g.pruefe(`Bildrate ${name}: Rasterbild n ist Dateibild n`, Array.from(ts, (_, n) => quellbild(ts, r, n)).every((x, n) => x === n));
  }
  const luecke = f(100, (i) => (i + (i >= 50 ? 5 : 0)) / 30), rl = rasterBestimmen(luecke, 1 / 30);
  g.gleich("Fehlende Bilder: letztes Bild bleibt stehen", [rl.anzahl, quellbild(luecke, rl, 49), quellbild(luecke, rl, 54), quellbild(luecke, rl, 55)], [105, 49, 49, 50]);

  g.abschnitt("Plan ohne Neuberechnung");
  const R = { ...R30, t0: 0, variabel: false }, lagen = Float64Array.from({ length: 35 }, (_, i) => i * 60), kurzPlan = (x, l = lagen) => { const p = schnellPlan(R, x, l); return [p.abschnitte.map((a) => [a.start, a.wunsch, a.bis]), p.laenge, p.entfallen]; };
  const mitSchnitt = { ...st, anfang: 100, ende: 2000, schnitte: [{ id: 1, von: 500, bis: 650 }] };
  g.gleich("Anfänge rasten auf das Schlüsselbild davor, Enden bleiben", kurzPlan(mitSchnitt), [[[60, 100, 500], [600, 650, 2000]], 1840, 0]);
  g.gleich("Anfang genau auf einem Schlüsselbild bleibt", kurzPlan({ ...st, anfang: 120 }), [[[120, 120, 2100]], 1980, 0]);
  g.gleich("Schnitt ohne Schlüsselbild darin entfällt", kurzPlan({ ...st, schnitte: [{ id: 1, von: 500, bis: 530 }] }), [[[0, 0, 2100]], 2100, 1]);
  g.gleich("Schlüsselbild genau am Schnittbeginn: Schnitt entfällt", kurzPlan({ ...st, schnitte: [{ id: 1, von: 480, bis: 530 }] }), [[[0, 0, 2100]], 2100, 1]);
  g.gleich("Ende folgt: Ziellänge wird mit eingerasteten Anfängen erreicht", kurzPlan({ ...mitSchnitt, zielMs: 40000, ende: 1450 }), [[[60, 100, 500], [600, 650, 1360]], 1200, 0]);
  g.gleich("Anfang folgt: Ende bleibt stehen", kurzPlan({ ...mitSchnitt, zielMs: 40000, ende: 1450, folgt: "anfang" })[1], 1290);
  g.gleich("Letzter Abschnitt bestünde nur aus Vorlauf: entfällt", kurzPlan({ ...mitSchnitt, zielMs: 16000, ende: 730 }), [[[60, 100, 500]], 440, 0]);
  g.gleich("Ziel kürzer als der Vorlauf: gewählter Inhalt bleibt", kurzPlan({ ...st, anfang: 110, ende: 140, zielMs: 1000 }), [[[60, 110, 140]], 80, 0]);
  g.gleich("Lagen bei 29,97 auf ms gerundet", [...keyLagen(Float64Array.of(0, 2.002, 4.004), { ...R2997, t0: 0, variabel: false })], [0, 60, 120]);
  let planFehler = 0;
  for (let lauf = 0; lauf < 2000; lauf++) {
    const x = { ...st, anfang: zufall(1000), ende: 1100 + zufall(1000), folgt: ["ende", "anfang", "aus"][zufall(3)], zielMs: zufall(2) ? 100 * zufall(500) : null, schnitte: Array.from({ length: zufall(5) }, (_, id) => { const von = zufall(2000); return { id, von, bis: von + 1 + zufall(200) }; }) };
    const l = Float64Array.from([0, ...Array.from({ length: 30 }, () => zufall(2100)).sort((a, b) => a - b)]), p = schnellPlan(R, x, l), b = S.behalten(x);
    if (!b.length) continue;
    const gut = p.abschnitte.length && p.abschnitte.every((a, i) => l.includes(a.start) && l.findLast((k) => k <= a.wunsch) === a.start && a.wunsch < a.bis && (!i || a.start > p.abschnitte[i - 1].bis));
    // Ohne folgendes Ende geht vom gewählten Inhalt nichts verloren
    const alles = (x.zielMs !== null && x.zielMs > 16 && x.folgt === "ende") || b.every(([v, e]) => p.abschnitte.some((a) => a.start <= v && a.bis >= e));
    if (!gut || !alles || p.laenge !== p.abschnitte.reduce((s, a) => s + a.bis - a.start, 0)) planFehler++;
  }
  g.gleich("Zufallsprobe: 2000 Pläne halten die Regel ein, nichts Gewähltes geht verloren", planFehler, 0);

  g.abschnitt("Ton");
  const raster = { ...R2997, t0: 0, variabel: false }, bereiche = [[10, 333], [400, 401], [777, 2100]], plan = tonPlan(bereiche, raster, 44100);
  g.gleich("Ton nie länger als das Bild, Rundung summiert sich nicht", plan.reduce((x, p) => x + p.laenge, 0), Math.floor((S.summe(bereiche) * 1001 * 44100) / 30000));
  const lesen = async function* (ab, bis) { for (let p = Math.floor((ab - 3000) / 1024) * 1024; p < bis; p += 1024) yield { ab: p + (p % 3), kanaele: [Float32Array.from({ length: 1024 }, (_, i) => (p + i >= 0 ? 0.5 + (p + i) / 1e8 : 0))] }; };
  const plan2 = tonPlan([[30, 60], [300, 330]], { num: 30, den: 1, anzahl: 900, t0: 0, variabel: false }, 48000), aus = [];
  for await (const b of tonBloecke(plan2, 48000, 1, lesen)) aus.push(...b[0]);
  const quelle = (x) => Math.round((x - 0.5) * 1e8);
  g.pruefe("Stücke lückenlos und an der richtigen Stelle", aus.length === 96000 && Math.abs(quelle(aus[24000]) - 72000) < 8 && Math.abs(quelle(aus[72000]) - 504000) < 8, `${aus.length}, ${quelle(aus[24000])}, ${quelle(aus[72000])}`);
  g.pruefe("Blende 5 ms an jeder Schnittkante", aus[0] < 0.001 && aus[47999] < 0.001 && aus[48000] < 0.001 && aus[95999] < 0.001 && aus[240] > 0.499 && aus[47759] > 0.499 && aus.slice(1).every((x, i) => Math.abs(x - aus[i]) < 0.005));
  const kurzQuelle = async function* () { yield { ab: 0, kanaele: [new Float32Array(1000).fill(0.5)] }; }, still = [];
  for await (const b of tonBloecke([{ start: 0, laenge: 5000, einblenden: false, ausblenden: false }], 48000, 1, kurzQuelle)) still.push(...b[0]);
  g.gleich("Tonspur zu kurz: Rest ist Stille", [still.length, still[999], still[1000], still[4999]], [5000, 0.5, 0, 0]);
  const u = new Umrechner(32000, 48000), teile = [], sinus = (r) => (_, i) => Math.sin((2 * Math.PI * 1000 * i) / r);
  const ein = Float32Array.from({ length: 32000 }, sinus(32000));
  for (let i = 0; i < 32000; i += 999) teile.push(...u.weiter([ein.slice(i, i + 999)], 48000)[0]);
  teile.push(...u.weiter(null, 48000)[0]);
  g.pruefe("Umrechnen 32 → 48 kHz: Länge genau, kein Versatz", teile.length === 48000 && Math.max(...Float32Array.from({ length: 47000 }, sinus(48000)).map((x, i) => (i < 100 ? 0 : Math.abs(x - teile[i])))) < 0.01);
  g.gleich("5.1 auf Stereo", aufStereo([1, 0, 0, 1, 0, 0].map((x) => Float32Array.of(x))).map((k) => k[0] > 0.3), [true, false]);

  g.abschnitt("Optionen und Meldungen");
  g.gleich("Auflösungen quer, hochkant, klein, ungerade", [[3840, 2160], [1080, 1920], [640, 360], [1281, 721]].map(([b, h]) => ausgabemasse(b, h).map((m) => `${m.breite}x${m.hoehe}`)), [["3840x2160", "1920x1080", "1280x720"], ["1080x1920", "720x1280"], ["640x360"], ["1280x720", "1280x720"]]);
  const q = { codec: "avc", bitrate: 8e6, breite: 1920, hoehe: 1080, rate: 30 };
  g.pruefe("Bitrate: Original bleibt, 720p weniger, HEVC mehr", bitrateSchaetzen(q, 1920, 1080, 1) === 8e6 && bitrateSchaetzen(q, 1280, 720, 1) < 5e6 && bitrateSchaetzen({ ...q, codec: "hevc" }, 1920, 1080, 1) > 12e6);
  g.gleich("Dateiname", ["Urlaub.2026.MOV", "clip", "a b.webm"].map((n) => dateiname(n)), ["Urlaub.2026-gekuerzt.mp4", "clip-gekuerzt.mp4", "a b-gekuerzt.mp4"]);
  g.pruefe("HEVC-Meldung nennt Auswege", /HEVC-Videoerweiterungen/.test(nichtDekodierbar("hevc", "hvc1")) && /HandBrake/.test(nichtDekodierbar("hevc", "hvc1")));
  return g;
}

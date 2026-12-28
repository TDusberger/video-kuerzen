// Speichern ohne Neuberechnung: über die Oberfläche schneiden, kopieren, unabhängig neu einlesen und Bild für Bild prüfen.
import { existsSync } from "node:fs";
import { feld, oeffnen, schnellWaehlen, schnitt, speichern, umgebung } from "./browser.mjs";
import { gruppe } from "./hilfen.mjs";
import { laborStarten } from "./labor.mjs";
import { datei, wechselnd } from "./testvideos.mjs";

const bereich = (a, e) => Array.from({ length: e - a }, (_, i) => a + i), N = 30000 / 1001;
/** Zeit wie in der Seite: m:ss,mmm */
const text = (s) => { const ms = Math.round(s * 1000); return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`; };

// stuecke: erwarteter Inhalt, von Hand ausgerechnet: Anfänge auf dem Schlüsselbild davor (Vielfache von key), Enden auf dem Bild
const FAELLE = {
  a: [
    { name: "MP4 25, alle 1 s, AAC, zwei Schnitte", datei: "key1-25.mp4", rate: 25, key: 25, tun: async (p) => { await feld(p, "anfangFeld", "1,4"); await schnitt(p, 90, 139); await schnitt(p, 200, 312); await feld(p, "endeFeld", "17,48"); }, stuecke: [[25, 90], [125, 200], [300, 437]] },
    { name: "MP4 30, alle 5 s, AAC 44,1 kHz, Ziel 20 s", datei: "key5-30.mp4", rate: 30, key: 150, tun: async (p) => { await feld(p, "zielFeld", "20"); await feld(p, "anfangFeld", "6"); await schnitt(p, 400, 459); }, stuecke: [[150, 400], [450, 800]] },
    { name: "MP4 29,97, alle 2 s, AAC, Ende steht", datei: "mp4-2997.mp4", rate: N, key: 60, tun: async (p) => { await feld(p, "anfangFeld", "3"); await schnitt(p, 500, 1000); await feld(p, "endeFeld", "50"); }, stuecke: [[60, 500], [960, 1499]] },
    { name: "MP4 29,97, alle 1 s, ohne Ton", datei: "key1-2997-stumm.mp4", rate: N, key: 30, tun: async (p) => { await feld(p, "zielFeld", "10"); await feld(p, "anfangFeld", "3,5"); }, stuecke: [[90, 390]] },
    { name: "Hochformat: Drehung bleibt", datei: "hochkant.mp4", rate: 30, key: 60, tun: async (p) => { await feld(p, "anfangFeld", "2,5"); }, stuecke: [[60, 150]], masse: [360, 640] },
  ],
  b: [
    { name: "WebM 30, alle 1 s, Opus, zwei Schnitte", datei: "key1-30.webm", rate: 30, key: 30, tun: async (p) => { await feld(p, "anfangFeld", "1,1"); await schnitt(p, 100, 199); await schnitt(p, 300, 345); }, stuecke: [[30, 100], [180, 300], [330, 600]] },
    { name: "WebM 25, alle 2 s, ohne Ton", datei: "key2-25-stumm.webm", rate: 25, key: 50, tun: async (p) => { await feld(p, "zielFeld", "8"); await schnitt(p, 40, 119); }, stuecke: [[0, 40], [100, 260]] },
    { name: "WebM 29,97, alle 5 s, Opus, Schnitt entfällt", datei: "key5-2997.webm", rate: N, key: 150, tun: async (p) => { await feld(p, "anfangFeld", "0"); await schnitt(p, 200, 259); await schnitt(p, 400, 469); await feld(p, "endeFeld", "25"); }, stuecke: [[0, 400], [450, 749]], hinweis: /Ein Schnitt entfällt/ },
    { name: "MOV mit PCM-Ton: Bild kopiert, Ton als AAC", datei: "mov-25-pcm.mov", rate: 25, key: 50, tun: async (p) => { await feld(p, "anfangFeld", "2,2"); await schnitt(p, 120, 209); }, stuecke: [[50, 120], [200, 300]], tonGenau: true, hinweis: null },
    { name: "Ton entfernen", datei: "key1-30.webm", rate: 30, key: 30, stumm: true, tun: async (p) => { await p.uncheck("#mitTon"); await feld(p, "endeFeld", "3,1"); }, stuecke: [[0, 93]] },
  ],
  c: [
    // Offene Bildgruppen: Der Container nennt jedes Bild Schlüsselbild, sauber beginnen kann ein Decoder nur bei Bild 0
    ...["b-bilder.mp4", "b-bilder-offen.mp4"].map((d) => ({ name: `B-Bilder (${/offen/.test(d) ? "offene" : "geschlossene"} Bildgruppen)`, datei: d, rate: 30, bBilder: true,
      tun: async (p) => { await feld(p, "anfangFeld", "7"); await schnitt(p, 303, 499); await schnitt(p, 804, 1000); await feld(p, "endeFeld", "46,7"); }, ...(/offen/.test(d) ? { enden: [1401], anfaenge: [210], hinweis: /2 Schnitte entfallen/ } : { enden: [303, 804, 1401], anfaenge: [210, 500, 1001], verdeckt: true }) })),
    { name: "Schwankende Bildrate", datei: "schwankend.mp4", rate: 30, vfr: true, tun: async (p) => { await feld(p, "anfangFeld", "2,5"); await schnitt(p, 100, 184); } },
  ],
};

export async function ausfuehren(teil) {
  const g = gruppe(`Ohne Neuberechnung, Teil ${teil}`);
  const [u, labor] = await Promise.all([umgebung(), laborStarten()]);
  try {
    const p = await u.seite();
    p.on("dialog", (d) => d.accept());
    for (const f of FAELLE[teil]) {
      g.abschnitt(f.name);
      if (f.bBilder && !existsSync(datei(f.datei))) { console.log("  – übersprungen: VLC ist nicht installiert"); continue; }
      const quelle = f.bBilder || f.vfr ? await labor.analysieren(datei(f.datei)) : null;
      await oeffnen(p, f.datei);
      await f.tun(p);
      const angezeigt = await schnellWaehlen(p), hinweis = await p.textContent("#schnellHinweis");
      const e = await speichern(p, `schnell-${teil}-${f.stumm ? "stumm-" : ""}${f.datei.replace(/mov$/, "mp4")}`);
      if (e.fehler) { g.pruefe("Speichern", false, e.fehler); continue; }
      const a = await labor.analysieren(e.pfad), webm = /webm$/.test(f.datei);
      // Erwarteter Inhalt als Liste von [Zähler, Zeit]; bei Sonderfällen aus der unabhängig gelesenen Quelle abgeleitet
      let soll = [], stuecke = f.stuecke, laenge = 0;
      if (/offen/.test(f.datei)) {
        // Hier stehen auch die Bildzeiten der Quelle nicht auf einem Raster: Vergleich mit den Paketzeiten
        laenge = 1401 / 30;
        const zeiten = quelle.paketzeiten.filter((x) => x < laenge - 1 / 60);
        soll = zeiten.map((x, i) => [a.bilder[i]?.[0], x]);
        // VLC lässt hier einzelne Bilder aus und verschiebt die Zeiten: geprüft wird Reihenfolge und Vollständigkeit
        g.pruefe("Bilder in der richtigen Reihenfolge und vollzählig", a.bilder.slice(0, zeiten.length).every((b, i) => !i || b[0] > a.bilder[i - 1][0]) && Math.abs(a.bilder[0][0]) === 0 && a.bilder[zeiten.length - 1][0] - zeiten.length < 5, `${zeiten.length} Bilder, letztes ${a.bilder[zeiten.length - 1][0]}`);
        stuecke = [[0, 1401]];
      } else if (f.bBilder) {
        const t0 = quelle.bilder[0][1], n = (t) => Math.round((t - t0) * 30), keys = quelle.schluessel.filter((k) => k[1]).map((k) => n(k[0]));
        stuecke = f.anfaenge.map((x, i) => [keys.findLast((k) => k <= x), f.enden[i]]);
        for (const [x, y] of stuecke) { for (const b of quelle.bilder) if (n(b[1]) >= x && n(b[1]) < y) soll.push([b[0], laenge + (n(b[1]) - x) / 30]); laenge += (y - x) / 30; }
      } else if (f.vfr) {
        // Schlüsselbilder alle 2 s; der Schnitt beginnt mit Rasterbild 100 und endet hinter 184
        const keys = quelle.schluessel.map((k) => k[0]), teile = [[75, 100], [185, null]].map(([x, y]) => [keys.findLast((k) => k <= (x + 0.499) / 30), y === null ? wechselnd[240] : y / 30]);
        for (const [x, y] of teile) { for (const b of quelle.bilder) if (b[1] > x - 1e-4 && b[1] < y - 0.0166) soll.push([b[0], laenge + b[1] - x]); laenge += y - x; }
        laenge += Math.round(wechselnd[240] * 30) / 30 - wechselnd[240]; // das Raster endet auf einer ganzen Bilddauer
      } else for (const [x, y] of stuecke) { soll.push(...bereich(x, y).map((n) => [n, laenge + (n - x) / f.rate])); laenge += (y - x) / f.rate; }

      const zeit = webm ? 0.0011 : 0.0001, sichtbar = a.bilder.filter((b) => !f.bBilder || soll.some((s) => Math.abs(s[1] - b[1]) < (/offen/.test(f.datei) ? 1e-5 : 5e-6))), extra = a.bilder.length - sichtbar.length;
      const falsch = soll.findIndex(([n, t], i) => sichtbar[i]?.[0] !== n || Math.abs(sichtbar[i][1] - t) > zeit);
      g.pruefe(`Bilder anhand des Zählers und Zeiten: ${soll.length} Stück, Enden bildgenau`, falsch < 0 && sichtbar.length === soll.length, `${sichtbar.length} Bilder${extra ? `, dazu ${extra} verdeckte Bezugsbilder` : ""}${falsch < 0 ? "" : `; ab Stelle ${falsch}: ist ${JSON.stringify(sichtbar[falsch])}, soll ${JSON.stringify(soll[falsch])}`}`);
      if (f.bBilder) g.pruefe("Verdeckte Bilder liegen in den letzten 0,2 ms eines Abschnitts", a.bilder.filter((b) => !sichtbar.includes(b)).every((b) => { let t = 0; return stuecke.some(([x, y]) => { t += (y - x) / 30; return b[1] < t && t - b[1] < 0.0002; }); }));
      // Jeder Abschnitt beginnt mit einem echten Schlüsselbild
      if (stuecke) {
        let t = 0;
        const anfaenge = stuecke.map(([x, y]) => { const s = t; t += (y - x) / f.rate; return [x, s]; });
        g.pruefe(`Abschnitte beginnen an Schlüsselbildern: ${anfaenge.map((x) => x[0]).join(", ")}`, anfaenge.every(([x, s]) => (!f.key || x % f.key === 0) && a.schluessel.some((k) => k[1] && Math.abs(k[0] - s) < zeit)));
      }
      const ms = webm ? 1.1 : 0.5;
      g.pruefe("Angezeigte Länge = tatsächliche Länge", angezeigt === text(laenge) && e.gut && e.text.includes(text(a.dateidauer)) && Math.abs(a.dateidauer - laenge) * 1000 < ms && Math.abs(a.videoElement - laenge) * 1000 < ms, `angezeigt ${angezeigt}, errechnet ${laenge.toFixed(4)}, Datei ${a.dateidauer}, <video> ${a.videoElement} · ${e.text}`);
      g.pruefe("Format und Name", a.behaelter === (webm ? "WebM" : "MP4") && e.name === f.datei.replace(/\.\w+$/, webm ? "-gekuerzt.webm" : "-gekuerzt.mp4") && a.codec === (webm ? (/key2|stumm/.test(f.datei) ? "vp8" : "vp9") : "avc"), `${a.behaelter}, ${a.codec}, ${e.name}`);
      if (f.masse) g.gleich("Maße aufrecht", [a.breite, a.hoehe], f.masse);
      if (f.hinweis) g.pruefe("Hinweis in der Seite", f.hinweis.test(hinweis), hinweis);
      if (/stumm/.test(f.datei) || f.stumm) { g.gleich("Keine Tonspur", a.ton, null); continue; }
      if (!stuecke) { g.pruefe("Ton vorhanden, nicht länger als das Bild", a.ton.dauer <= laenge + 0.001, `${a.ton.dauer}`); continue; }
      // Pieptöne: höchstens ein halbes Tonpaket (AAC 10,7–11,6 ms, Opus 10 ms) neben der errechneten Stelle
      const piepe = quelle ? quelle.ton.piep.map(([z, s]) => [z - quelle.bilder[0][1], s]) : bereich(0, 71).map((k) => [k, k % 40]);
      let geprueft = 0, abstand = 0, t = 0;
      for (const [x, y] of stuecke) {
        for (const [k, sekunde] of piepe) if (k >= x / f.rate + 0.05 && k + 0.1 <= y / f.rate) {
          const s = t + k - x / f.rate, nah = a.ton.piep.reduce((v, w) => (Math.abs(w[0] - s) < Math.abs(v[0] - s) ? w : v), [Infinity, -1]);
          geprueft++;
          abstand = Math.max(abstand, Math.abs(nah[1] - sekunde) > 1 ? Infinity : Math.abs(nah[0] - s));
        }
        t += (y - x) / f.rate;
      }
      const grenze = f.tonGenau ? 0.0015 : 0.0132;
      g.pruefe("Ton synchron", geprueft > 1 && abstand < grenze && a.ton.dauer <= laenge + 0.0011, `${geprueft} Pieptöne, größte Abweichung ${(abstand * 1000).toFixed(1)} ms (vom Werkzeug errechnet ${(e.versatz * 1000).toFixed(1)} ms), Ton ${a.ton.codec} ab ${a.ton.start.toFixed(3)} bis ${a.ton.dauer.toFixed(3)} s`);
    }
    g.gleich("Keine fremden Anfragen, CSP-Verstöße oder Skriptfehler", [...new Set(u.probleme)], []);
  } finally { await Promise.all([u.schliessen(), labor.schliessen()]); }
  return g;
}

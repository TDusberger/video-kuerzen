// Ergebnisdateien: über die Oberfläche schneiden, speichern, unabhängig neu einlesen (labor.mjs) und Bild für Bild prüfen.
import { feld, oeffnen, schnitt, speichern, umgebung, werte, zaehler } from "./browser.mjs";
import { gruppe } from "./hilfen.mjs";
import { laborStarten } from "./labor.mjs";
import { wechselnd } from "./testvideos.mjs";

const bereich = (a, e) => Array.from({ length: e - a }, (_, i) => a + i);
/** Wo ein Piepton der Quellsekunde k im Ergebnis liegen muss */
const erwartet = (stuecke, rate, k) => { let t = 0; for (const [a, e] of stuecke) { if (k >= a / rate + 0.011 && k + 0.08 <= e / rate) return t + k - a / rate; t += (e - a) / rate; } return null; };

const FAELLE = {
  a: [
    { name: "30 Bilder/s, Ziel 1:00, zwei Schnitte", datei: "mp4-30.mp4", rate: 30, text: "1:00,000", sek: 60,
      tun: async (p) => { await feld(p, "zielFeld", "1:00"); await feld(p, "anfangFeld", "2,5"); await schnitt(p, 299, 330); await schnitt(p, 1200, 1259); }, stuecke: [[75, 299], [331, 1200], [1260, 1967]] },
    { name: "Hochformat (gedreht)", datei: "hochkant.mp4", rate: 30, text: "0:03,000", sek: 3, tun: (p) => feld(p, "zielFeld", "3"), stuecke: [[0, 90]], masse: [360, 640], gedreht: true },
    { name: "25 Bilder/s, PCM-Ton 32 kHz, Länge ohne Schnitt", datei: "mov-25-32k.mov", rate: 25, text: "0:10,000", sek: 10, tun: async () => {}, stuecke: [[0, 250]] },
  ],
  b: [
    { name: "29,97 Bilder/s, Ziel 1:00, Ende gesetzt", datei: "mp4-2997.mp4", rate: 30000 / 1001, text: "0:59,993", sek: (1798 * 1001) / 30000,
      tun: async (p) => { await feld(p, "zielFeld", "1:00,000"); await feld(p, "endeFeld", "1:08"); await schnitt(p, 1000, 1000); }, stuecke: [[239, 1000], [1001, 2038]] },
    { name: "25 Bilder/s ohne Ton", datei: "mp4-25-stumm.mp4", rate: 25, text: "0:12,000", sek: 12, tun: async (p) => { await feld(p, "zielFeld", "12"); await schnitt(p, 10, 34); }, stuecke: [[0, 10], [35, 325]] },
  ],
  c: [
    { name: "WebM 29,97 mit Opus", datei: "webm-2997.webm", rate: 30000 / 1001, text: "0:12,012", sek: 12.012,
      tun: async (p) => { await feld(p, "anfangFeld", "2,002"); await schnitt(p, 150, 209); await feld(p, "endeFeld", "16,016"); }, stuecke: [[60, 150], [210, 480]] },
    { name: "WebM 30 ohne Ton", datei: "webm-30-stumm.webm", rate: 30, text: "0:01,000", sek: 1, tun: (p) => feld(p, "zielFeld", "1"), stuecke: [[0, 30]] },
    { name: "MOV 25, PCM-Ton (genaue Tonlage)", datei: "mov-25-pcm.mov", rate: 25, text: "0:07,000", sek: 7, tun: async (p) => { await feld(p, "zielFeld", "7"); await schnitt(p, 90, 139); await feld(p, "anfangFeld", "0,48"); }, stuecke: [[12, 90], [140, 237]] },
    { name: "Ton entfernen", datei: "mov-25-pcm.mov", rate: 25, text: "0:12,000", sek: 12, tun: (p) => p.uncheck("#mitTon"), stuecke: [[0, 300]], stumm: true },
    { name: "Schwankende Bildrate, Ziel 5 s", datei: "schwankend.mp4", rate: 30, text: "0:05,000", sek: 5, tun: async (p) => { await feld(p, "zielFeld", "5"); await feld(p, "anfangFeld", "2"); }, stuecke: [[60, 210]],
      // An jeder Stelle das Bild, das in der Quelle in der Mitte der Bilddauer zu sehen ist
      bilder: bereich(60, 210).map((n) => wechselnd.slice(0, 240).findLastIndex((t) => t <= (n + 0.5) / 30)) },
  ],
};

export async function ausfuehren(teil) {
  const g = gruppe(`Ergebnisdateien, Teil ${teil}`);
  const [u, labor] = await Promise.all([umgebung(), laborStarten()]);
  try {
    const p = await u.seite();
    p.on("dialog", (d) => d.accept());
    for (const f of FAELLE[teil]) {
      g.abschnitt(f.name);
      await oeffnen(p, f.datei);
      await f.tun(p);
      const w = await werte(p), e = await speichern(p, `${teil}-${f.datei}${f.stumm ? "-stumm" : ""}.mp4`);
      if (e.fehler) { g.pruefe("Speichern", false, e.fehler); continue; }
      g.pruefe("Länge in der Seite und Selbstprüfung", w.laenge === f.text && e.gut && e.text.includes(f.text), `${w.laenge} · ${e.text}`);
      g.gleich("Dateiname", e.name, f.datei.replace(/\.\w+$/, "-gekuerzt.mp4"));
      const a = await labor.analysieren(e.pfad, f.gedreht), soll = f.bilder ?? f.stuecke.flatMap(([x, y]) => bereich(x, y));
      if (f.masse) g.gleich("Maße aufrecht", [a.breite, a.hoehe], f.masse);
      const ist = a.bilder.map((b) => b[0]), falsch = soll.findIndex((x, i) => x !== ist[i]);
      g.pruefe(`Bilder anhand des Zählers: ${soll.length} Stück, erstes ${soll[0]}, letztes ${soll.at(-1)}, alle dazwischen`, ist.length === soll.length && falsch < 0, `ist ${ist.length}: ${ist[0]} … ${ist.at(-1)}${falsch < 0 ? "" : `, ab Stelle ${falsch}: ${ist.slice(falsch, falsch + 5)} statt ${soll.slice(falsch, falsch + 5)}`}`);
      g.pruefe("Zeitstempel gleichmäßig, Länge exakt", a.bilder.every((b, i) => Math.abs(b[1] - i / f.rate) < 1e-4) && Math.abs(a.dauer - f.sek) < 1e-6 && Math.abs(a.videoElement - f.sek) < 0.0005, `Bildspur ${a.dauer}, <video> ${a.videoElement}`);
      if (/stumm/.test(f.datei) || f.stumm) { g.gleich("Keine Tonspur", a.ton, null); continue; }
      g.pruefe("H.264 und AAC, Ton nicht länger als das Bild", a.codec === "avc" && a.ton.codec === "aac" && f.sek - a.ton.dauer >= -1e-6 && f.sek - a.ton.dauer < 1e-4, `Ton ${a.ton.dauer}`);
      // Jeder vollständig behaltene Piepton muss auf 1,5 ms genau an der errechneten Stelle liegen
      let geprueft = 0, abstand = 0;
      for (let k = 0; k < 71; k++) {
        const t = erwartet(f.stuecke, f.rate, k);
        if (t === null) continue;
        const nah = a.ton.piep.reduce((x, y) => (Math.abs(y[0] - t) < Math.abs(x[0] - t) ? y : x), [Infinity, -1]);
        geprueft++;
        abstand = Math.max(abstand, Math.abs(nah[0] - t));
        if (Math.abs(nah[1] - (k % 40)) > 1) abstand = Infinity; // falsche Sekunde
      }
      g.pruefe("Ton synchron: Pieptöne an der richtigen Stelle", geprueft > 0 && abstand < 0.0015, `${geprueft} geprüft, größte Abweichung ${(abstand * 1000).toFixed(2)} ms`);
    }
    if (teil === "a") g.pruefe("Vorschau zeigt nach dem Speichern weiter Bilder", (await zaehler(p)) >= 0);
    g.gleich("Keine fremden Anfragen, CSP-Verstöße oder Skriptfehler", [...new Set(u.probleme)], []);
  } finally { await Promise.all([u.schliessen(), labor.schliessen()]); }
  return g;
}

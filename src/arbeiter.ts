// Worker-Einstieg. Dasselbe Programm läuft in mehreren Exemplaren: Vorschau, Zeitleiste und Ausgabe stören sich so nicht.
import mediabunnyArbeiter from "../node_modules/mediabunny/dist/bundles/mediabunny.worker.js?url&no-inline";
import { aacRate } from "./aac.ts";
import { ausgeben, kannH264, type Auftrag } from "./ausgabe.ts";
import { kopieren, type Kopierauftrag } from "./kopieren.ts";
import { Abgebrochen, Meldung } from "./meldungen.ts";
import { Quelle, type Vorab } from "./quelle.ts";
import type { Bereich } from "./schnitt.ts";
import { huellkurve, Vorschau, vorschaubilder } from "./vorschau.ts";
import { aufraeumen, type Ablage } from "./ziel.ts";

// Mediabunny startet für Videos mit Transparenz eigene Worker – aus einer Datei statt aus blob: (CSP)
(globalThis as Record<symbol, unknown>)[Symbol.for("mediabunny:workerUrl")] = new URL(mediabunnyArbeiter, location.href);

const melden = (n: Record<string, unknown>, uebertragen: Transferable[] = []): void => (self as unknown as Worker).postMessage(n, uebertragen);
let quelle: Quelle | null = null;
let vorschau: Vorschau | null = null;
let ablage: Ablage | null = null;
const abbruch = { aktiv: false };

const AUFGABEN = {
  async oeffnen(d: { datei: File; vorab?: Vorab }) {
    const { quelle: q, info } = await Quelle.oeffnen(d.datei, d.vorab, (anteil) => melden({ ereignis: "zaehlen", anteil }));
    quelle = q;
    return { info, vorab: info ? q.vorab : null };
  },
  vorschau(d: { breite: number; hoehe: number }) { vorschau = new Vorschau(quelle!, d.breite, d.hoehe, melden); },
  zeigen(d: { n: number }) { vorschau?.zeigen(d.n); },
  abspielen(d: { bereiche: Bereich[]; nr: number }) { void vorschau?.abspielen(d.bereiche, d.nr); },
  uhr(d: { start: number }) { vorschau?.uhr(d.start); },
  anhalten() { vorschau?.anhalten(); },
  minis(d: { nummern: number[]; schritt: number; hoehe: number }) { return vorschaubilder(quelle!, d.nummern, d.schritt, d.hoehe, melden); },
  huelle() { return huellkurve(quelle!, melden); },
  async faehigkeiten(d: { breite: number; hoehe: number; rate: number; ton: Vorab["ton"] }) {
    return { h264: await kannH264(d.breite, d.hoehe, 8_000_000, d.rate), h264Klein: await kannH264(1280, 720, 4_000_000, 30), aac: !d.ton || (await aacRate(d.ton.rate, Math.min(2, d.ton.kanaele))) !== null };
  },
  async ausgeben(d: Auftrag) {
    abbruch.aktiv = false;
    const e = await ausgeben(quelle!, d, abbruch, (fertig, gesamt) => melden({ ereignis: "fortschritt", fertig, gesamt }));
    ablage = e.ablage;
    return { datei: e.datei, art: e.ablage.art, pruefung: e.pruefung, rechenzeit: e.rechenzeit, versatz: e.versatz };
  },
  async kopieren(d: Kopierauftrag) {
    abbruch.aktiv = false;
    const e = await kopieren(quelle!, d, abbruch, (fertig, gesamt) => melden({ ereignis: "fortschritt", fertig, gesamt }));
    ablage = e.ablage;
    return { datei: e.datei, art: e.ablage.art, pruefung: e.pruefung, rechenzeit: e.rechenzeit, versatz: e.versatz };
  },
  /** Kurze Probe für die Schätzung der Rechenzeit: Sekunden je Bild und fester Anteil */
  async messen(d: Auftrag) {
    const n = quelle!.raster.anzahl, m = Math.floor(n / 3), probe = async (bilder: number) => {
      const e = await ausgeben(quelle!, { ...d, bereiche: [[m, Math.min(n, m + bilder)]] }, abbruch, () => { /* ohne Anzeige */ });
      e.pruefung.erstes.close(); e.pruefung.letztes.close();
      await e.ablage.verwerfen();
      return e.rechenzeit;
    };
    await probe(8); // Aufwärmen
    const kurz = await probe(15), lang = await probe(105);
    const jeBild = Math.max(0.0002, (lang - kurz) / 90);
    return { jeBild, fest: Math.max(0.05, kurz - 15 * jeBild) };
  },
  abbrechen() { abbruch.aktiv = true; },
  async verwerfen() { await ablage?.verwerfen(); ablage = null; },
  aufraeumen,
  schliessen() { vorschau?.schliessen(); quelle?.schliessen(); vorschau = null; quelle = null; },
};
export type Aufgaben = typeof AUFGABEN;

self.addEventListener("message", (ev: MessageEvent<{ id: number; art: keyof Aufgaben; daten: never }>) => {
  const { id, art, daten } = ev.data;
  void (async () => {
    try { melden({ id, wert: await AUFGABEN[art](daten) }); }
    catch (e) { melden({ id, fehler: { art: e instanceof Meldung ? "meldung" : e instanceof Abgebrochen ? "abgebrochen" : "unerwartet", text: e instanceof Error ? e.message : String(e) } }); }
  })();
});

// Ton: sample-genau passend zu den Bildbereichen ausschneiden, an Schnittstellen kurz überblenden, bei Bedarf auf eine
// AAC-taugliche Abtastrate umrechnen. Vorschau und Ausgabe nutzen denselben Weg. Ohne Browser-Schnittstellen außer den
// gelesenen Tonstücken, daher auch unter Node prüfbar.
import type { Bereich } from "./schnitt.ts";
import { dateizeit, type Bildraster } from "./raster.ts";

/** Dauer der Blende an jeder Schnittkante */
export const BLENDE_S = 0.005;
/** Punkte der Hüllkurve in der Zeitleiste je Sekunde */
export const HUELLE_JE_S = 200;

export interface Tonstueck { start: number; laenge: number; einblenden: boolean; ausblenden: boolean }

/** Legt je Bereich fest, welche Samples der Datei gebraucht werden. Die Rundung summiert sich nicht auf. */
export function tonPlan(bereiche: readonly Bereich[], r: Bildraster, rate: number): Tonstueck[] {
  let bilderBisher = 0, samplesBisher = 0;
  return bereiche.map(([von, bis]) => {
    bilderBisher += bis - von;
    const nachher = Math.floor((bilderBisher * r.den * rate) / r.num + 1e-6);
    const laenge = nachher - samplesBisher;
    samplesBisher = nachher;
    return { start: Math.round(dateizeit(r, von) * rate), laenge, einblenden: von > 0, ausblenden: bis < r.anzahl };
  });
}

/** Ein dekodiertes Stück Ton: ab Sample `ab` (Dateizeit), je Kanal ein Feld */
export interface Tonblock { ab: number; kanaele: Float32Array[] }

/**
 * Liefert die Stücke lückenlos hintereinander. Fehlt Ton in der Datei (Lücke, Spur kürzer als das Bild), kommt Stille.
 * `lesen` liefert dekodierte Blöcke ab einem Sample (früher ist erlaubt) bis zu einem Sample.
 */
export async function* tonBloecke(plan: readonly Tonstueck[], rate: number, kanalzahl: number, lesen: (ab: number, bis: number) => AsyncIterable<Tonblock>): AsyncGenerator<Float32Array[], void, unknown> {
  // Zeitstempel sind je nach Container auf 1 ms gerundet: kleine Abweichungen sind keine Lücken
  const spiel = Math.round(rate * 0.004);
  for (const st of plan) {
    if (!st.laenge) continue;
    let fertig = 0, pos: number | null = null;
    const blende = Math.min(Math.round(BLENDE_S * rate), st.laenge >> 1);
    const ausgeben = (k: Float32Array[]): Float32Array[] => {
      blenden(k, fertig, st, blende);
      fertig += k[0].length;
      return k;
    };
    const stille = function* (n: number) { for (; n > 0; n -= rate) yield ausgeben(leer(kanalzahl, Math.min(n, rate))); };
    for await (const b of lesen(st.start, st.start + st.laenge)) {
      if (pos === null || Math.abs(b.ab - pos) > spiel) pos = b.ab;
      const n = b.kanaele[0].length, ziel = st.start + fertig;
      if (pos > ziel) yield* stille(Math.min(pos - ziel, st.laenge - fertig));
      const von = Math.max(0, st.start + fertig - pos), bis = Math.min(n, st.start + st.laenge - pos);
      if (bis > von) yield ausgeben(b.kanaele.map((k) => k.slice(von, bis)));
      pos += n;
      if (fertig >= st.laenge) break;
    }
    yield* stille(st.laenge - fertig);
  }
}
const leer = (kanaele: number, n: number): Float32Array[] => Array.from({ length: kanaele }, () => new Float32Array(n));

function blenden(k: Float32Array[], ab: number, st: Tonstueck, blende: number): void {
  const n = k[0].length;
  const faktor = (i: number) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / blende);
  if (st.einblenden) for (let i = ab; i < Math.min(blende, ab + n); i++) for (const s of k) s[i - ab] *= faktor(i);
  if (st.ausblenden) for (let i = Math.max(ab, st.laenge - blende); i < ab + n; i++) for (const s of k) s[i - ab] *= faktor(st.laenge - 1 - i);
}

/** Mehr als zwei Kanäle auf Stereo mischen (Reihenfolge L, R, C, LFE, hinten L, hinten R). */
export function aufStereo(k: Float32Array[]): Float32Array[] {
  if (k.length <= 2) return k;
  const w = Math.SQRT1_2, mitte = k.length === 4 ? undefined : k[2], [hl, hr] = k.length === 4 ? [k[2], k[3]] : k.length === 5 ? [k[3], k[4]] : [k[4], k[5]];
  const norm = 1 / (1 + (mitte ? w : 0) + (hl ? w : 0));
  const eins = (vorn: Float32Array, hinten?: Float32Array) => vorn.map((x, i) => (x + w * (mitte?.[i] ?? 0) + w * (hinten?.[i] ?? 0)) * norm);
  return [eins(k[0], hl), eins(k[1], hr)];
}

/** Rechnet einen Strom auf eine andere Abtastrate um (gefensterter Sinc, 32 Stützstellen), ohne Zeitversatz. */
export class Umrechner {
  private rest: Float32Array[] | null = null;
  /** Lage von rest[0] im Eingangsstrom */
  private ab = 0;
  private naechstes = 0;
  private readonly schritt: number;
  constructor(von: number, nach: number) { this.schritt = von / nach; }
  /** Letzter Aufruf mit null: gibt den Rest aus, bis insgesamt `gesamt` Samples erreicht sind. */
  weiter(neu: Float32Array[] | null, gesamt = Infinity): Float32Array[] {
    const HALB = 16;
    if (neu) this.rest = this.rest ? this.rest.map((a, k) => verbinden(a, neu[k])) : neu;
    const ein = this.rest;
    if (!ein) return [];
    const ende = this.ab + ein[0].length, grenz = Math.min(1, 1 / this.schritt);
    const breite = Math.ceil(HALB / grenz);
    const n = Math.max(0, Math.min(neu ? Math.ceil((ende - breite - 1) / this.schritt) : Infinity, gesamt) - this.naechstes);
    const aus = leer(ein.length, n);
    for (let j = 0; j < n; j++) {
      const mitte = (this.naechstes + j) * this.schritt, start = Math.floor(mitte) - breite + 1;
      let gewicht = 0;
      for (let i = start; i < start + 2 * breite; i++) {
        const x = (i - mitte) * grenz, w = x === 0 ? 1 : Math.abs(x) >= HALB ? 0 : (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / HALB));
        gewicht += w;
        const q = i - this.ab;
        if (q >= 0 && q < ein[0].length) for (let k = 0; k < ein.length; k++) aus[k][j] += ein[k][q] * w;
      }
      for (const a of aus) a[j] /= gewicht;
    }
    this.naechstes += n;
    const weg = Math.max(0, Math.min(ein[0].length, Math.floor(this.naechstes * this.schritt) - breite - this.ab));
    this.rest = ein.map((k) => k.slice(weg));
    this.ab += weg;
    return aus;
  }
}
function verbinden(a: Float32Array, b: Float32Array): Float32Array {
  const c = new Float32Array(a.length + b.length);
  c.set(a);
  c.set(b, a.length);
  return c;
}

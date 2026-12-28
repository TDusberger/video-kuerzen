// Plan für das Speichern ohne Neuberechnung. Reine Funktionen, laufen in den Tests auch unter Node.
//
// Regel: Ein Abschnitt beginnt immer an einem Schlüsselbild, enden darf er an jedem Bild. Jeder Anfang rückt deshalb auf
// das Schlüsselbild davor; vom gewählten Inhalt geht nichts verloren, es kommt höchstens etwas davor dazu.
import type { Bildraster } from "./raster.ts";
import { behalten, zielBilder, type Bereich, type Stand } from "./schnitt.ts";

export interface Abschnitt {
  /** Nummer des Schlüsselbilds in der Liste */
  readonly key: number;
  /** Seine Lage im Bildraster; nur bei schwankender Bildrate keine ganze Zahl, vor Bild 0 auch negativ */
  readonly start: number;
  /** Gewählter Anfang */
  readonly wunsch: number;
  readonly bis: number;
}
export interface Schnellplan {
  abschnitte: Abschnitt[];
  /** Länge in Bilddauern */
  laenge: number;
  /** Mittlere Schnitte, die ohne Neuberechnung nicht möglich sind: Das nächste Schlüsselbild liegt vor ihrem Beginn */
  entfallen: number;
}

/** Lage jedes Schlüsselbilds im Bildraster (aufsteigend). */
export function keyLagen(keys: Float64Array, r: Bildraster): Float64Array {
  return keys.map((t) => { const n = ((t - r.t0) * r.num) / r.den; return r.variabel ? n : Math.round(n); });
}

export function schnellPlan(r: Bildraster, st: Stand, lagen: Float64Array): Schnellplan {
  let aus: Abschnitt[] = [], entfallen = 0;
  for (const [von, bis] of behalten(st)) {
    let key = 0;
    // +0,5: Bei schwankender Rate zeigt Rasterstelle n das Bild, das in ihrer Mitte zu sehen ist
    for (let a = 0, b = lagen.length - 1; a <= b;) { const m = (a + b) >> 1; if (lagen[m] <= von + 0.499) { key = m; a = m + 1; } else b = m - 1; }
    const letzter = aus.at(-1);
    if (letzter && lagen[key] <= letzter.bis) { aus[aus.length - 1] = { ...letzter, bis }; entfallen++; }
    else aus.push({ key, start: lagen[key], wunsch: von, bis });
  }
  const ziel = zielBilder(r, st);
  if (ziel !== null && ziel >= 1 && st.folgt === "ende") {
    let rest = ziel;
    for (const [i, a] of aus.entries()) {
      if (a.bis - a.start < rest) { rest -= a.bis - a.start; continue; }
      const bis = Math.round(a.start + rest);
      // Der letzte Abschnitt muss etwas vom gewählten Inhalt zeigen, nicht nur den Vorlauf ab dem Schlüsselbild
      if (bis > a.wunsch) aus = [...aus.slice(0, i), { ...a, bis }];
      else if (i > 0) aus = aus.slice(0, i);
      else aus = [a];
      break;
    }
  }
  return { abschnitte: aus, laenge: aus.reduce((s, a) => s + a.bis - a.start, 0), entfallen };
}
/** Die Abschnitte als ganze Bilder, für Zeitleiste und Vorschau. */
export const alsBereiche = (p: Schnellplan): Bereich[] => p.abschnitte.map((a) => [Math.max(0, Math.round(a.start)), a.bis]);

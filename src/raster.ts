// Bildraster: ordnet die Bilder der Quelle festen Bildnummern mit konstanter Bildrate zu. Reine Funktionen.
//
// Die meisten Videos haben eine feste Bildrate; dann ist Bild n des Rasters genau Bild n der Datei. Schwankt die Rate
// (viele Handy- und Bildschirmaufnahmen), wird die nächstliegende übliche Rate genommen, und jede Rasterstelle zeigt das
// Bild, das zu diesem Zeitpunkt zu sehen ist: Bilder werden dabei wiederholt oder ausgelassen.
import type { Raster } from "./schnitt.ts";

export interface Bildraster extends Raster {
  /** Zeitpunkt von Bild 0 in der Datei, Sekunden */
  t0: number;
  /** Keine feste Bildrate erkannt: Raster ist eine Umrechnung */
  variabel: boolean;
}

const UEBLICH: readonly [number, number][] = [
  [24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [48, 1], [50, 1], [60000, 1001], [60, 1],
  [100, 1], [120000, 1001], [120, 1], [240, 1], [20, 1], [15, 1], [12, 1], [10, 1], [5, 1],
];
const ggt = (a: number, b: number): number => (b ? ggt(b, a % b) : a);

/** WebM speichert Zeiten nur auf Millisekunden genau. */
const TOLERANZ = 0.0011;

/**
 * @param ts Anfangszeiten aller Bilder in Anzeigereihenfolge
 * @param letzteDauer Dauer des letzten Bildes laut Datei (0 = unbekannt)
 */
export function rasterBestimmen(ts: Float64Array, letzteDauer: number): Bildraster {
  const m = ts.length, t0 = ts[0];
  if (m === 1) {
    const d = letzteDauer > 0 ? letzteDauer : 1 / 25;
    return { num: 25, den: 1, anzahl: Math.max(1, Math.round(d * 25)), t0, variabel: false };
  }
  const schnitt = (m - 1) / (ts[m - 1] - t0), genau = Math.round(schnitt * 1e5), g = ggt(genau, 1e5);
  let beste: { num: number; den: number; luecken: number; fehler: number } | null = null;
  for (const [num, den] of [...UEBLICH, [genau / g, 1e5 / g] as [number, number]]) {
    const p = pruefen(ts, num, den);
    // Weniger Lücken zuerst, dann der kleinere Fehler; der errechnete Schnitt (letzter Kandidat) nur, wenn er klar besser passt
    if (p && (!beste || p.luecken < beste.luecken || (p.luecken === beste.luecken && p.fehler < beste.fehler * 0.8))) beste = { num, den, ...p };
  }
  // Mehr als die Hälfte der Rasterstellen leer: keine Bildrate, sondern Zufallstreffer eines feinen Rasters
  if (beste && beste.luecken <= m) {
    const { num, den } = beste, letzte = Math.round(((ts[m - 1] - t0) * num) / den);
    return { num, den, anzahl: letzte + Math.max(1, Math.round((letzteDauer * num) / den)), t0, variabel: false };
  }
  const abstaende = Float64Array.from({ length: m - 1 }, (_, i) => ts[i + 1] - ts[i]).sort();
  const median = 1 / Math.max(1 / 240, abstaende[(m - 1) >> 1]);
  const [num, den] = UEBLICH.filter(([z, n]) => z / n >= 10 && z / n <= 60).reduce((a, b) => (Math.abs(b[0] / b[1] - median) < Math.abs(a[0] / a[1] - median) ? b : a));
  const ende = ts[m - 1] + (letzteDauer > 0 ? letzteDauer : den / num);
  return { num, den, anzahl: Math.max(1, Math.round(((ende - t0) * num) / den)), t0, variabel: true };
}

/** Liegen alle Bilder auf dem Raster num/den? Liefert die Zahl leerer Stellen und den größten Fehler. */
function pruefen(ts: Float64Array, num: number, den: number): { luecken: number; fehler: number } | null {
  const erlaubt = Math.min(TOLERANZ, (0.25 * den) / num);
  let vorher = -1, min = Infinity, max = -Infinity;
  for (const t of ts) {
    const lage = t - ts[0], k = Math.round((lage * num) / den), f = lage - (k * den) / num;
    if (k <= vorher) return null;
    vorher = k; min = Math.min(min, f); max = Math.max(max, f);
    if (max - min > 2 * erlaubt) return null;
  }
  return { luecken: vorher + 1 - ts.length, fehler: max - min };
}

/** Index des Bildes in der Datei, das an Rasterstelle n zu sehen ist (gemessen in der Mitte der Rasterstelle). */
export function quellbild(ts: Float64Array, r: Bildraster, n: number): number {
  return Math.max(0, letzterBis(ts, r.t0 + ((n + 0.5) * r.den) / r.num));
}
/** Größter Index i mit ts[i] ≤ t, sonst −1. */
export function letzterBis(ts: Float64Array, t: number): number {
  let a = 0, b = ts.length;
  while (a < b) { const m = (a + b) >> 1; if (ts[m] <= t) a = m + 1; else b = m; }
  return a - 1;
}
export const dateizeit = (r: Bildraster, n: number): number => r.t0 + (n * r.den) / r.num;
/** „30“, „29,97“ … */
export const rateText = (r: Raster): string => (r.num / r.den).toLocaleString("de-DE", { maximumFractionDigits: 3 });

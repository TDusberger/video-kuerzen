// Ausgabeoptionen: Auflösung, Bitrate, Dateigröße, Dateiname. Reine Funktionen.
export interface Masse { name: string; breite: number; hoehe: number }
const gerade = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

/** Original und kleinere Stufen; 1080p und 720p beziehen sich auf die kurze Seite, damit Hochformat richtig bleibt. Nie vergrößern. */
export function ausgabemasse(breite: number, hoehe: number): Masse[] {
  const kurz = Math.min(breite, hoehe), aus: Masse[] = [{ name: "Original", breite: Math.max(2, breite & ~1), hoehe: Math.max(2, hoehe & ~1) }];
  for (const p of [1080, 720]) if (kurz > p) aus.push({ name: `${p}p`, breite: gerade((breite * p) / kurz), hoehe: gerade((hoehe * p) / kurz) });
  return aus;
}

/** Neuere Verfahren brauchen für dasselbe Bild weniger Daten als H.264. */
const BEDARF: Record<string, number> = { hevc: 1.6, vp9: 1.5, av1: 1.8 };

export function bitrateSchaetzen(q: { codec: string; bitrate: number; breite: number; hoehe: number; rate: number }, breite: number, hoehe: number, faktor: number): number {
  const punkte = breite * hoehe, anteil = punkte / (q.breite * q.hoehe);
  const wieOriginal = q.bitrate * (BEDARF[q.codec] ?? 1) * anteil ** 0.75;
  // Untergrenze gegen sichtbare Klötzchen, Obergrenze gegen riesige Dateien aus Schnittformaten
  const min = punkte * q.rate * 0.02, max = punkte * q.rate * 0.35;
  return Math.round(Math.min(150_000_000, Math.max(150_000, Math.min(max, Math.max(min, wieOriginal)) * faktor)));
}
export const TON_BITRATE = 200_000;
/** Geschätzte Dateigröße in Bytes */
export const groesseSchaetzen = (dauer: number, bitrate: number, ton: boolean): number => (dauer * (bitrate + (ton ? TON_BITRATE : 0))) / 8 + 20_000;

export function groesseText(bytes: number): string {
  const [w, e] = bytes >= 1e9 ? [bytes / 1e9, "GB"] : bytes >= 1e6 ? [bytes / 1e6, "MB"] : [bytes / 1e3, "KB"];
  return `${w.toLocaleString("de-DE", { maximumFractionDigits: w < 10 ? 1 : 0 })} ${e}`;
}
export const dateiname = (original: string, endung: "mp4" | "webm" = "mp4"): string => `${original.replace(/\.[^.\\/]{1,5}$/, "") || "video"}-gekuerzt.${endung}`;

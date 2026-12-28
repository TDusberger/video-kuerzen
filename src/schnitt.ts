// Rechenkern: Schnitte, Ziellänge und Kopplung. Reine Funktionen ohne Browser, laufen in den Tests auch unter Node.
// Gerechnet wird nur in ganzen Bildern. Bereiche sind halboffen: [von, bis) – „bis“ ist das erste Bild danach.

/** Bildrate als Bruch (num/den Bilder je Sekunde) und Anzahl der Bilder. */
export interface Raster { num: number; den: number; anzahl: number }
export type Bereich = readonly [von: number, bis: number];
export interface Schnitt { readonly id: number; readonly von: number; readonly bis: number }
export type Folgt = "ende" | "anfang" | "aus";

export interface Stand {
  readonly anfang: number;
  /** Grenze hinter dem letzten Bild */
  readonly ende: number;
  readonly schnitte: readonly Schnitt[];
  /** Ziellänge in ganzen Millisekunden */
  readonly zielMs: number | null;
  readonly folgt: Folgt;
}
export interface Ergebnis { stand: Stand; meldung: string }

// ---------- Zeiten ----------
export const sekunden = (r: Raster, bilder: number): number => (bilder * r.den) / r.num;
export const bilder = (r: Raster, sek: number): number => Math.round((sek * r.num) / r.den);
export const bildJeSekunde = (r: Raster): number => Math.max(1, Math.round(r.num / r.den));

/** m:ss,mmm bzw. h:mm:ss,mmm */
export function zeitText(sek: number): string {
  const ms = Math.round(Math.abs(sek) * 1000), z = (n: number, l: number) => String(n).padStart(l, "0");
  const h = Math.floor(ms / 3_600_000), m = Math.floor(ms / 60_000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${sek < 0 && ms ? "−" : ""}${h ? `${h}:${z(m, 2)}` : m}:${z(s, 2)},${z(ms % 1000, 3)}`;
}

/** Liest „1:00“, „1:00,5“, „1:02:03,250“, „75“ oder „75,5 s“ als Millisekunden; null = nicht lesbar. */
export function zeitLesen(text: string): number | null {
  const m = /^(?:(?:(\d{1,3}):)?(\d{1,4}):)?(\d{1,6})(?:[.,](\d{1,6}))?\s*(?:s|sek\.?)?$/i.exec(text.trim());
  if (!m) return null;
  const [, h, min, s, bruch] = m;
  if (min !== undefined && Number(s) > 59) return null;
  if (h !== undefined && Number(min) > 59) return null;
  return Math.round((Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s) + Number(`0.${bruch ?? 0}`)) * 1000);
}

// ---------- Bereiche ----------
/** Schnitte sortiert und zusammengefasst, beschnitten auf [a, e). */
export function vereinigt(schnitte: readonly { von: number; bis: number }[], a: number, e: number): Bereich[] {
  const aus: [number, number][] = [];
  for (const s of [...schnitte].sort((x, y) => x.von - y.von)) {
    const von = Math.max(a, s.von), bis = Math.min(e, s.bis), letzter = aus.at(-1);
    if (bis <= von) continue;
    if (letzter && von <= letzter[1]) letzter[1] = Math.max(letzter[1], bis);
    else aus.push([von, bis]);
  }
  return aus;
}

/** Was übrig bleibt: Bereiche der Quelle in der Reihenfolge des Ergebnisses. */
export function behalten(st: Pick<Stand, "anfang" | "ende" | "schnitte">): Bereich[] {
  const aus: Bereich[] = [];
  let pos = st.anfang;
  for (const [von, bis] of vereinigt(st.schnitte, st.anfang, st.ende)) {
    if (von > pos) aus.push([pos, von]);
    pos = bis;
  }
  if (st.ende > pos) aus.push([pos, st.ende]);
  return aus;
}
export const summe = (b: readonly Bereich[]): number => b.reduce((s, [von, bis]) => s + bis - von, 0);
export const laenge = (st: Pick<Stand, "anfang" | "ende" | "schnitte">): number => summe(behalten(st));
/** Behaltene Bilder zwischen a und e (nur mittlere Schnitte zählen). */
const zwischen = (st: Stand, a: number, e: number): number => laenge({ anfang: a, ende: e, schnitte: st.schnitte });

/** Kleinste Grenze e, sodass zwischen a und e genau n Bilder bleiben; null, wenn es bis `anzahl` nicht reicht. */
export function nachVorn(st: Stand, a: number, n: number, anzahl: number): number | null {
  if (n <= 0) return a;
  for (const [von, bis] of behalten({ anfang: a, ende: anzahl, schnitte: st.schnitte })) {
    if (n <= bis - von) return von + n;
    n -= bis - von;
  }
  return null;
}
/** Größtes a, sodass zwischen a und e genau n Bilder bleiben; null, wenn es nicht reicht. */
export function nachHinten(st: Stand, e: number, n: number): number | null {
  if (n <= 0) return e;
  for (const [von, bis] of behalten({ anfang: 0, ende: e, schnitte: st.schnitte }).reverse()) {
    if (n <= bis - von) return bis - n;
    n -= bis - von;
  }
  return null;
}

// ---------- Änderungen ----------
export const neuerStand = (anzahl: number): Stand => ({ anfang: 0, ende: anzahl, schnitte: [], zielMs: null, folgt: "ende" });
export const zielBilder = (r: Raster, st: Stand): number | null => (st.zielMs === null ? null : bilder(r, st.zielMs / 1000));

/** Anfang oder Ende innerhalb eines Schnitts rückt an dessen Rand. */
function angelegt(st: Stand): Stand {
  let { anfang, ende } = st;
  for (const [von, bis] of vereinigt(st.schnitte, 0, Infinity)) {
    if (anfang >= von && anfang < bis) anfang = bis;
    if (ende > von && ende <= bis) ende = von;
  }
  return anfang < ende ? { ...st, anfang, ende } : st;
}

/**
 * Stellt bei gesetzter Ziellänge die Kopplung her. `bewegt` ist das Ende, das gerade gesetzt wurde und stehen bleiben
 * soll; ohne Angabe bleibt das Ende stehen, das nicht folgt.
 */
export function koppeln(r: Raster, vorher: Stand, bewegt?: "anfang" | "ende"): Ergebnis {
  const st = angelegt(vorher), ziel = zielBilder(r, st), n = r.anzahl;
  if (ziel === null || st.folgt === "aus") return { stand: st, meldung: "" };
  if (ziel < 1) return { stand: st, meldung: "Die Ziellänge ist kürzer als ein Bild." };
  const moeglich = zwischen(st, 0, n);
  if (ziel > moeglich) {
    const wovon = st.schnitte.length ? "als das Video ohne die herausgeschnittenen Teile" : "als das Video";
    return { stand: { ...st, anfang: 0, ende: n }, meldung: `Die Ziellänge ist länger ${wovon} (${zeitText(sekunden(r, moeglich))}). Sie lässt sich nicht erreichen.` };
  }
  if ((bewegt ?? (st.folgt === "ende" ? "anfang" : "ende")) === "anfang") {
    const ende = nachVorn(st, st.anfang, ziel, n);
    if (ende !== null) return { stand: angelegt({ ...st, ende }), meldung: "" };
    const anfang = nachHinten(st, n, ziel)!;
    return { stand: angelegt({ ...st, anfang, ende: n }), meldung: `Weiter hinten reicht das Video nicht für die Ziellänge. Der Anfang liegt jetzt an der spätesten möglichen Stelle (${zeitText(sekunden(r, anfang))}).` };
  }
  const anfang = nachHinten(st, st.ende, ziel);
  if (anfang !== null) return { stand: angelegt({ ...st, anfang }), meldung: "" };
  const ende = nachVorn(st, 0, ziel, n)!;
  return { stand: angelegt({ ...st, anfang: 0, ende }), meldung: `Weiter vorn reicht das Video nicht für die Ziellänge. Das Ende liegt jetzt an der frühesten möglichen Stelle (${zeitText(sekunden(r, ende))}).` };
}

const grenze = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(n)));

/** Ist eine Ziellänge gekoppelt, zieht das andere Ende mit – der Umschalter „folgt“ springt entsprechend um. */
const gekoppelt = (st: Stand): boolean => st.zielMs !== null && st.folgt !== "aus";

export function anfangSetzen(r: Raster, st: Stand, n: number): Ergebnis {
  if (gekoppelt(st)) return koppeln(r, { ...st, anfang: grenze(n, 0, r.anzahl - 1), folgt: "ende", ende: r.anzahl }, "anfang");
  const anfang = grenze(n, 0, st.ende - 1);
  return { stand: angelegt({ ...st, anfang }), meldung: n >= st.ende ? "Der Anfang muss vor dem Ende liegen. Er steht jetzt ein Bild davor." : "" };
}
export function endeSetzen(r: Raster, st: Stand, n: number): Ergebnis {
  if (gekoppelt(st)) return koppeln(r, { ...st, ende: grenze(n, 1, r.anzahl), folgt: "anfang", anfang: 0 }, "ende");
  const ende = grenze(n, st.anfang + 1, r.anzahl);
  return { stand: angelegt({ ...st, ende }), meldung: n <= st.anfang ? "Das Ende muss hinter dem Anfang liegen. Es steht jetzt ein Bild dahinter." : "" };
}
export const zielSetzen = (r: Raster, st: Stand, zielMs: number | null): Ergebnis => koppeln(r, { ...st, zielMs });
export const folgtSetzen = (r: Raster, st: Stand, folgt: Folgt): Ergebnis => koppeln(r, { ...st, folgt });

/** Neuer Schnitt [von, bis); überlappende oder angrenzende Schnitte werden zu einem. */
export function schnittDazu(r: Raster, st: Stand, von: number, bis: number): Ergebnis {
  [von, bis] = [grenze(Math.min(von, bis), 0, r.anzahl), grenze(Math.max(von, bis), 0, r.anzahl)];
  if (von === bis) return { stand: st, meldung: "Der Bereich ist leer." };
  const beruehrt = st.schnitte.filter((s) => s.von <= bis && s.bis >= von);
  const neu: Schnitt = {
    id: Math.max(0, ...st.schnitte.map((s) => s.id)) + 1,
    von: Math.min(von, ...beruehrt.map((s) => s.von)), bis: Math.max(bis, ...beruehrt.map((s) => s.bis)),
  };
  return mitSchnitten(r, st, [...st.schnitte.filter((s) => !beruehrt.includes(s)), neu]);
}
export const schnittWeg = (r: Raster, st: Stand, id: number): Ergebnis => mitSchnitten(r, st, st.schnitte.filter((s) => s.id !== id));

/** Rand eines Schnitts verschieben; er stößt höchstens an seine Nachbarn. */
export function schnittAendern(r: Raster, st: Stand, id: number, rand: "von" | "bis", n: number): Ergebnis {
  const i = st.schnitte.findIndex((s) => s.id === id);
  if (i < 0) return { stand: st, meldung: "" };
  const s = st.schnitte[i], min = rand === "von" ? (st.schnitte[i - 1]?.bis ?? 0) : s.von + 1;
  const max = rand === "von" ? s.bis - 1 : (st.schnitte[i + 1]?.von ?? r.anzahl);
  const wert = grenze(n, min, max);
  const e = mitSchnitten(r, st, st.schnitte.map((x) => (x.id === id ? { ...x, [rand]: wert } : x)));
  return wert === Math.round(n) || e.meldung ? e : { ...e, meldung: "Der Schnitt kann sich nicht mit anderen überschneiden und muss mindestens ein Bild lang sein." };
}

function mitSchnitten(r: Raster, st: Stand, schnitte: readonly Schnitt[]): Ergebnis {
  const neu = { ...st, schnitte: [...schnitte].sort((a, b) => a.von - b.von) };
  if (zwischen(neu, 0, r.anzahl) === 0) return { stand: st, meldung: "So bliebe vom Video nichts übrig. Der Schnitt wurde nicht übernommen." };
  if (!gekoppelt(neu) && laenge(neu) === 0) return { stand: st, meldung: "Zwischen Anfang und Ende bliebe nichts übrig. Der Schnitt wurde nicht übernommen." };
  return koppeln(r, neu);
}

/** Verteilt, was bis zur Ziellänge wegfallen muss: prozent = Anteil, der vorn wegfällt. */
export function aufteilen(r: Raster, st: Stand, prozent: number): Ergebnis {
  const ziel = zielBilder(r, st);
  if (ziel === null || ziel < 1) return { stand: st, meldung: "" };
  const rest = zwischen(st, 0, r.anzahl) - ziel, folgt = st.folgt === "aus" ? "ende" : st.folgt;
  if (rest < 0) return koppeln(r, { ...st, folgt });
  const anfang = nachVorn(st, 0, Math.round((rest * prozent) / 100), r.anzahl)!;
  return koppeln(r, { ...st, anfang, folgt }, "anfang");
}
/** Anteil (0–100), der derzeit vorn wegfällt; null, wenn nichts aufzuteilen ist. */
export function anteilVorn(r: Raster, st: Stand): number | null {
  const ziel = zielBilder(r, st);
  if (ziel === null || ziel < 1) return null;
  const rest = zwischen(st, 0, r.anzahl) - ziel;
  return rest > 0 ? Math.min(100, (zwischen(st, 0, st.anfang) / rest) * 100) : null;
}

/** Abweichung von der Ziellänge in Bildern (positiv = zu lang). */
export const abweichung = (r: Raster, st: Stand): number | null => { const z = zielBilder(r, st); return z === null ? null : laenge(st) - z; };

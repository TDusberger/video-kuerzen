// Vorschau im Worker: Einzelbilder, Wiedergabe beliebiger Bereiche, Vorschaubilder und Hüllkurve für die Zeitleiste.
import { EncodedPacketSink, VideoSampleSink, type VideoSample } from "mediabunny";
import { Meldung } from "./meldungen.ts";
import type { Quelle } from "./quelle.ts";
import { quellbild } from "./raster.ts";
import type { Bereich } from "./schnitt.ts";
import { HUELLE_JE_S } from "./ton.ts";

export type Melden = (nachricht: Record<string, unknown>, uebertragen?: Transferable[]) => void;
const epoche = (): number => performance.timeOrigin + performance.now();
const warten = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const PUFFER = 24;

export class Vorschau {
  private readonly q: Quelle;
  private readonly melden: Melden;
  private readonly flaeche: OffscreenCanvas;
  private readonly stift: OffscreenCanvasRenderingContext2D;
  /** Zuletzt gelesene Bilder nach Index in der Datei – macht Rückwärtsschritte schnell */
  private readonly puffer = new Map<number, ImageBitmap>();
  private folge: { it: AsyncGenerator<VideoSample, void, unknown>; naechstes: number } | null = null;
  private wunsch: number | null = null;
  private arbeitet = false;
  /** Während der Wiedergabe kommt kein verspätetes Einzelbild mehr dazwischen */
  private spielt = false;
  private zuletzt = 0;
  private lauf = 0;
  private startEpoche: number | null = null;

  constructor(q: Quelle, breite: number, hoehe: number, melden: Melden) {
    this.q = q; this.melden = melden;
    this.flaeche = new OffscreenCanvas(breite, hoehe);
    this.stift = this.flaeche.getContext("2d")!;
  }

  // ---------- Einzelbild ----------
  /** Zeigt Bild n; kommen Wünsche schneller als Bilder, zählt nur der letzte. */
  zeigen(n: number): void {
    this.anhalten();
    this.spielt = false;
    this.wunsch = n;
    if (!this.arbeitet) void this.schleife();
  }
  private async schleife(): Promise<void> {
    this.arbeitet = true;
    try {
      while (this.wunsch !== null) {
        const n = this.wunsch;
        this.wunsch = null;
        const b = await this.holen(quellbild(this.q.vorab.ts, this.q.raster, n));
        if (b && !this.spielt) this.melden({ ereignis: "bild", n, bild: b });
      }
    } catch { this.melden({ ereignis: "bildfehler" }); } finally { this.arbeitet = false; }
  }
  private async holen(i: number): Promise<ImageBitmap | null> {
    const da = this.puffer.get(i);
    if (da) { this.zuletzt = i; return da; }
    const { ts } = this.q.vorab;
    if (!this.folge || this.folge.naechstes > i || i - this.folge.naechstes > 40) {
      await this.folge?.it.return();
      // Rückwärts: die Bilder davor gleich mitnehmen
      const von = i < this.zuletzt ? Math.max(0, i - PUFFER + 4) : i;
      this.folge = { it: new VideoSampleSink(this.q.video).samples(ts[von]), naechstes: von };
    }
    this.zuletzt = i;
    for (;;) {
      const { value, done } = await this.folge.it.next();
      if (done) { this.folge = null; return this.puffer.get(Math.max(...this.puffer.keys())) ?? null; }
      const j = this.q.index(value);
      this.folge.naechstes = j + 1;
      if (j >= i - PUFFER + 2) this.merken(j, this.malen(value));
      value.close();
      if (j >= i) return this.puffer.get(j)!;
    }
  }
  private malen(s: VideoSample): ImageBitmap {
    s.draw(this.stift, 0, 0, this.flaeche.width, this.flaeche.height);
    return this.flaeche.transferToImageBitmap();
  }
  private merken(i: number, b: ImageBitmap): void {
    this.puffer.get(i)?.close();
    this.puffer.delete(i);
    this.puffer.set(i, b);
    if (this.puffer.size > PUFFER) { const [alt, bild] = this.puffer.entries().next().value!; bild.close(); this.puffer.delete(alt); }
  }

  // ---------- Wiedergabe ----------
  anhalten(): void { this.lauf++; this.startEpoche = null; }
  /** Zeitpunkt (Epoche in ms), zu dem die Wiedergabe beginnt bzw. begonnen hat – die Tonuhr gibt den Takt vor. */
  uhr(start: number): void { this.startEpoche = start; }

  async abspielen(bereiche: readonly Bereich[], nr: number): Promise<void> {
    this.anhalten();
    this.wunsch = null;
    this.spielt = true;
    const lauf = this.lauf, laeuft = () => this.lauf === lauf, r = this.q.raster;
    const spielzeit = () => (this.startEpoche === null ? 0 : (epoche() - this.startEpoche) / 1000);
    const ton = this.q.vorab.ton ? this.tonSenden(bereiche, nr, laeuft, spielzeit) : null;
    const bilder = this.q.bilder(bereiche);
    try {
      for await (const { k, n, bild } of bilder) {
        if (!laeuft()) return;
        const faellig = (k * r.den) / r.num, dauer = r.den / r.num;
        if (k > 0) {
          while (laeuft() && this.startEpoche === null) await warten(5);
          for (let rest = faellig - spielzeit(); rest > 0.002 && laeuft(); rest = faellig - spielzeit()) await warten(Math.min(200, rest * 1000));
          if (!laeuft()) return;
          if (spielzeit() - faellig > dauer * 1.5) continue; // zu spät: auslassen, damit der Ton stimmt
        }
        const b = this.malen(bild);
        this.melden({ ereignis: "bild", n, bild: b, nr }, [b]);
        if (k === 0) { await ton?.bereit; if (laeuft()) this.melden({ ereignis: "bereit", nr }); }
      }
      const ende = bereiche.reduce((s, [a, b]) => s + b - a, 0) * (r.den / r.num);
      while (laeuft() && (this.startEpoche === null || spielzeit() < ende)) await warten(10);
      if (laeuft()) this.melden({ ereignis: "ende", nr });
    } catch { if (laeuft()) this.melden({ ereignis: "bildfehler" }); }
  }
  private tonSenden(bereiche: readonly Bereich[], nr: number, laeuft: () => boolean, spielzeit: () => number): { bereit: Promise<void> } {
    let bereit!: () => void;
    const versprechen = new Promise<void>((f) => (bereit = f));
    void (async () => {
      const { rate } = this.q.vorab.ton!;
      let ab = 0;
      try {
        for await (const kanaele of this.q.ton(bereiche)) {
          if (!laeuft()) return;
          // Die Länge vor dem Senden lesen: Übertragene Puffer sind danach leer
          const n = kanaele[0].length;
          this.melden({ ereignis: "ton", nr, ab: ab / rate, rate, kanaele }, kanaele.map((k) => k.buffer));
          ab += n;
          if (ab / rate > 0.4) bereit();
          while (laeuft() && ab / rate - spielzeit() > 1.5) await warten(50);
        }
      } catch (e) { if (laeuft()) this.melden({ ereignis: "tonfehler", nr, text: e instanceof Meldung ? e.message : `Der Ton ließ sich ab hier nicht lesen (${e instanceof Error ? e.message : String(e)}).` }); } finally { bereit(); }
    })();
    return { bereit: versprechen };
  }

  schliessen(): void {
    this.anhalten();
    this.wunsch = null;
    void this.folge?.it.return();
    for (const b of this.puffer.values()) b.close();
    this.puffer.clear();
  }
}

// ---------- Zeitleiste ----------
let miniAuftrag = 0;
/** Vorschaubilder zu den Bildnummern (aufsteigend); `schritt` = Abstand in Sekunden. Ein neuer Auftrag ersetzt den alten. */
export async function vorschaubilder(q: Quelle, nummern: number[], schritt: number, hoehe: number, melden: Melden): Promise<void> {
  const auftrag = ++miniAuftrag, { ts } = q.vorab;
  const b = Math.max(1, Math.round((hoehe * (await q.video.getDisplayWidth())) / (await q.video.getDisplayHeight())));
  const c = new OffscreenCanvas(b, hoehe), g = c.getContext("2d")!, sink = new VideoSampleSink(q.video), pakete = new EncodedPacketSink(q.video);
  const zeiten = async function* () {
    for (const n of nummern) {
      const t = ts[quellbild(ts, q.raster, n)];
      // Bei weitem Abstand reicht das Schlüsselbild davor – viel schneller als bis zum genauen Bild zu dekodieren
      const p = schritt >= 1 ? await pakete.getKeyPacket(t, { metadataOnly: true }) : null;
      yield p && p.timestamp >= ts[0] && t - p.timestamp < schritt * 0.75 ? p.timestamp : t;
    }
  };
  let i = 0;
  for await (const s of sink.samplesAtTimestamps(zeiten())) {
    const n = nummern[i++];
    if (auftrag !== miniAuftrag) { s?.close(); return; }
    if (!s) continue;
    s.draw(g, 0, 0, b, hoehe);
    s.close();
    const bild = c.transferToImageBitmap();
    melden({ ereignis: "mini", n, bild }, [bild]);
  }
}

/** Spitzenwerte des Tons (0–255), HUELLE_JE_S je Sekunde ab Bild 0; kommt stückweise. */
export async function huellkurve(q: Quelle, melden: Melden): Promise<void> {
  const { rate } = q.vorab.ton!, r = q.raster, punkte = Math.ceil(((r.anzahl * r.den) / r.num) * HUELLE_JE_S);
  const erste = Math.round(r.t0 * rate), STUECK = HUELLE_JE_S * 10;
  let feld = new Uint8Array(punkte), gesendet = 0;
  const senden = (bis: number) => { if (bis > gesendet) { melden({ ereignis: "huelle", ab: gesendet, werte: feld.slice(gesendet, bis) }); gesendet = bis; } };
  for await (const { ab, kanaele } of q.tonLesen(erste, erste + Math.ceil((punkte / HUELLE_JE_S) * rate))) {
    let p = 0;
    for (const k of kanaele) for (let i = 0; i < k.length; i++) {
      p = Math.floor(((ab - erste + i) * HUELLE_JE_S) / rate);
      if (p < 0 || p >= punkte) continue;
      const w = Math.min(255, Math.abs(k[i]) * 255);
      if (w > feld[p]) feld[p] = w;
    }
    if (p - gesendet > STUECK) senden(Math.min(punkte, p));
  }
  senden(punkte);
  feld = new Uint8Array(0);
}

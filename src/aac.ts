// AAC-Ausgabe über WebCodecs. AAC-Encoder stellen dem Ton einige hundert bis tausend Samples voran; wie viele, hängt vom
// Betriebssystem ab. Der Versatz wird deshalb einmal gemessen und in der Datei ausgeglichen (Bearbeitungsliste), sonst
// käme der Ton rund 20 bis 45 ms zu spät.
import { EncodedAudioPacketSource, EncodedPacket } from "mediabunny";

const PAKET = 1024;
const einstellung = (rate: number, kanaele: number): AudioEncoderConfig => ({ codec: "mp4a.40.2", sampleRate: rate, numberOfChannels: kanaele, bitrate: kanaele === 1 ? 128_000 : 192_000 });

/** Passende Abtastrate für die Ausgabe; null = dieser Browser erzeugt kein AAC. */
export async function aacRate(rate: number, kanaele: number): Promise<number | null> {
  if (typeof AudioEncoder === "undefined") return null;
  for (const r of rate === 44100 ? [44100, 48000] : rate === 48000 ? [48000, 44100] : rate % 11025 === 0 ? [44100, 48000] : [48000, 44100])
    if ((await AudioEncoder.isConfigSupported(einstellung(r, kanaele)).catch(() => null))?.supported) return r;
  return null;
}

function daten(k: Float32Array[], rate: number, ab: number): AudioData {
  const n = k[0].length, alle = new Float32Array(n * k.length);
  k.forEach((x, i) => alle.set(x, i * n));
  return new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: n, numberOfChannels: k.length, timestamp: Math.round((ab / rate) * 1e6), data: alle });
}

/** Misst den Versatz von Encoder und Dekoder mit einem kurzen Rauschen. */
export async function versatzMessen(rate: number, kanaele: number): Promise<number> {
  const LAGE = 8192, RAUSCHEN = 2048, probe = new Float32Array(24 * PAKET);
  let zufall = 1;
  for (let i = 0; i < RAUSCHEN; i++) {
    zufall = (zufall * 48271) % 2147483647;
    probe[LAGE + i] = (zufall / 2147483647 - 0.5) * 0.8;
  }
  const chunks: EncodedAudioChunk[] = [];
  let beschreibung: AudioDecoderConfig | undefined, fehler: unknown;
  const enc = new AudioEncoder({ output: (c, m) => { chunks.push(c); beschreibung ??= m?.decoderConfig; }, error: (e) => (fehler = e) });
  enc.configure(einstellung(rate, kanaele));
  const d = daten(Array.from({ length: kanaele }, () => probe), rate, 0);
  enc.encode(d);
  d.close();
  await enc.flush();
  enc.close();
  if (fehler || !beschreibung) throw fehler ?? new Error("AAC-Encoder liefert keine Beschreibung");
  const aus: Float32Array[] = [];
  const dec = new AudioDecoder({ output: (a) => { const f = new Float32Array(a.numberOfFrames); a.copyTo(f, { planeIndex: 0, format: "f32-planar" }); aus.push(f); a.close(); }, error: (e) => (fehler = e) });
  dec.configure(beschreibung);
  chunks.forEach((c) => dec.decode(c));
  await dec.flush();
  dec.close();
  if (fehler) throw fehler;
  const strom = new Float32Array(aus.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const a of aus) { strom.set(a, o); o += a.length; }
  let bester = 0, wert = 0;
  for (let v = 0; v <= 6 * PAKET; v++) {
    let s = 0;
    for (let i = 0; i < RAUSCHEN && LAGE + i + v < strom.length; i++) s += probe[LAGE + i] * strom[LAGE + i + v];
    if (s > wert) { wert = s; bester = v; }
  }
  return bester;
}

/** Nimmt lückenlosen Ton entgegen und schreibt AAC-Pakete; das Ergebnis dauert genau `gesamt` Samples. */
export class AacSchreiber {
  readonly spur = new EncodedAudioPacketSource("aac");
  private readonly enc: AudioEncoder;
  private readonly rate: number;
  private readonly kanaele: number;
  private readonly versatz: number;
  private readonly gesamt: number;
  private rein = 0;
  private pakete = 0;
  private fehler: unknown = null;
  private kette: Promise<void> = Promise.resolve();

  constructor(rate: number, kanaele: number, versatz: number, gesamt: number) {
    this.rate = rate; this.kanaele = kanaele; this.versatz = versatz; this.gesamt = gesamt;
    this.enc = new AudioEncoder({ output: (c, m) => this.paket(c, m), error: (e) => (this.fehler ??= e) });
    this.enc.configure(einstellung(rate, kanaele));
  }
  private paket(c: EncodedAudioChunk, m?: EncodedAudioChunkMetadata): void {
    const start = this.pakete++ * PAKET - this.versatz;
    if (start >= this.gesamt) return; // nur Füllung hinter dem Ende
    const bytes = new Uint8Array(c.byteLength);
    c.copyTo(bytes);
    // Das letzte Paket endet genau mit dem Bild
    const p = new EncodedPacket(bytes, "key", start / this.rate, Math.min(PAKET, this.gesamt - start) / this.rate);
    this.kette = this.kette.then(() => this.spur.add(p, m)).catch((e) => { this.fehler ??= e; });
  }
  async dazu(k: Float32Array[]): Promise<void> {
    if (this.fehler) throw this.fehler;
    if (!k.length || !k[0].length) return;
    const d = daten(k, this.rate, this.rein);
    this.rein += k[0].length;
    this.enc.encode(d);
    d.close();
    while (this.enc.encodeQueueSize > 8 && !this.fehler) await new Promise((r) => setTimeout(r, 2));
    await this.kette;
  }
  async fertig(): Promise<void> {
    // Stille nachschieben, bis auch das letzte echte Sample ausgegeben ist
    await this.dazu(Array.from({ length: this.kanaele }, () => new Float32Array(this.versatz + 2 * PAKET)));
    await this.enc.flush();
    await this.kette;
    this.enc.close();
    if (this.fehler) throw this.fehler;
    this.spur.close();
  }
  abbrechen(): void { if (this.enc.state !== "closed") this.enc.close(); }
}

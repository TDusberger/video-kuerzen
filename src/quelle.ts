// Quelldatei im Worker: öffnen, Bilder zählen, Bilder und Ton in Dateireihenfolge liefern. Gelesen wird stückweise.
import { AudioSampleSink, BlobSource, EncodedPacketSink, Input, MATROSKA, MP4, Mp4OutputFormat, QTFF, VideoSampleSink, WEBM, WebMInputFormat, WebMOutputFormat, type AudioCodec, type VideoCodec, type InputAudioTrack, type InputVideoTrack, type VideoSample } from "mediabunny";
import { codecName, Meldung, nichtDekodierbar } from "./meldungen.ts";
import { dateizeit, letzterBis, quellbild, rasterBestimmen, type Bildraster } from "./raster.ts";
import { summe, type Bereich } from "./schnitt.ts";
import { aufStereo, tonBloecke, tonPlan, type Tonblock, type Tonstueck } from "./ton.ts";

/** Ergebnis des ersten Durchgangs; die weiteren Worker übernehmen es, statt neu zu zählen. */
export interface Vorab {
  /** Anfangszeiten der sichtbaren Bilder, aufsteigend */
  ts: Float64Array;
  /** Bilder vor dem Nullpunkt (durch die Bearbeitungsliste der Datei ausgeblendet) */
  davor: Float64Array;
  /** Anfangszeiten der Schlüsselbilder, aufsteigend; das erste liegt nie hinter dem ersten sichtbaren Bild */
  keys: Float64Array;
  /** Speichern ohne Neuberechnung: Ausgabeformat, Umgang mit dem Ton, oder warum es nicht geht */
  schnell: { behaelter: "mp4" | "webm"; ton: "kopie" | "aac" | null; grund: string };
  raster: Bildraster; ton: { rate: number; kanaele: number } | null;
}
export interface Info {
  raster: Bildraster; breite: number; hoehe: number;
  videoCodec: string; videoCodecId: string; videoBitrate: number;
  ton: { codec: string; rate: number; kanaele: number } | null;
  hdr: boolean; hinweise: string[];
}

export class Quelle {
  readonly input: Input;
  readonly video: InputVideoTrack;
  readonly audio: InputAudioTrack | null;
  readonly vorab: Vorab;
  /** Dateigröße in Bytes */
  readonly groesse: number;
  private constructor(groesse: number, input: Input, video: InputVideoTrack, audio: InputAudioTrack | null, vorab: Vorab) {
    this.groesse = groesse; this.input = input; this.video = video; this.audio = vorab.ton ? audio : null; this.vorab = vorab;
  }
  get raster(): Bildraster { return this.vorab.raster; }
  get behaelter(): "mp4" | "webm" { return this.vorab.schnell.behaelter; }
  get tonweg(): "kopie" | "aac" | null { return this.vorab.schnell.ton; }
  schliessen(): void { this.input.dispose(); }

  static async oeffnen(datei: File, vorab?: Vorab, fortschritt?: (anteil: number) => void): Promise<{ quelle: Quelle; info: Info | null }> {
    if (typeof VideoDecoder === "undefined") throw new Meldung("Dieser Browser kann Videos nicht bildgenau verarbeiten (WebCodecs fehlt). Bitte verwenden Sie ein aktuelles Microsoft Edge oder Google Chrome.");
    if (!datei.size) throw new Meldung("Die Datei ist leer.");
    const input = new Input({ source: new BlobSource(datei, { maxCacheSize: 32 * 2 ** 20 }), formats: [MP4, QTFF, WEBM, MATROSKA] });
    try {
      if (!(await input.canRead())) throw new Meldung("Diese Datei ist kein lesbares Video. Unterstützt werden MP4, MOV, M4V und WebM.");
      let video: InputVideoTrack | null, audio: InputAudioTrack | null;
      try { video = await input.getPrimaryVideoTrack(); audio = await input.getPrimaryAudioTrack(); }
      catch { throw new Meldung("Die Datei ist beschädigt oder unvollständig und lässt sich nicht lesen."); }
      if (!video) throw new Meldung("Die Datei enthält kein Bild, nur Ton oder andere Daten.");
      if (vorab) return { quelle: new Quelle(datei.size, input, video, audio, vorab), info: null };
      const codec = await video.getCodec();
      if (codec === null || !(await video.canDecode())) throw new Meldung(nichtDekodierbar(codec, await video.getInternalCodecId()));

      const { ts, davor, keys, bytes, letzteDauer } = await bilderZaehlen(video, datei.size, fortschritt);
      if (!ts.length) throw new Meldung("Die Datei enthält keine Bilder. Vielleicht wurde die Aufnahme nicht zu Ende gespeichert.");
      const raster = rasterBestimmen(ts, letzteDauer);
      const hinweise: string[] = [];
      if (raster.variabel) hinweise.push(`Die Bildrate dieses Videos schwankt. Damit Schnitte genau sitzen, wird es mit festen ${(raster.num / raster.den).toLocaleString("de-DE", { maximumFractionDigits: 2 })} Bildern pro Sekunde bearbeitet und bei „Genaue Länge“ auch gespeichert.`);
      const ton = audio ? await tonPruefen(audio) : null;
      if (audio && !ton) hinweise.push(`Den Ton (${codecName(await audio.getCodec(), await audio.getInternalCodecId())}) kann dieser Browser nicht lesen. Das Ergebnis wird ohne Ton gespeichert.`);
      if ((await input.getAudioTracks()).length > 1 && ton) hinweise.push("Das Video hat mehrere Tonspuren. Verwendet wird die Hauptspur.");
      const hdr = await video.hasHighDynamicRange();
      if (hdr) hinweise.push("Das Video hat erweiterten Farbumfang (HDR). Bei „Genaue Länge“ wird es mit normalem Farbumfang gespeichert, Farben und Helligkeit können leicht abweichen.");
      const quelle = new Quelle(datei.size, input, video, audio, { ts, davor, keys: await echteSchluesselbilder(video, keys, ts[0]), raster, ton, schnell: await schnellweg(input, codec, ton ? await audio!.getCodec() : null) });
      const dauer = (raster.anzahl * raster.den) / raster.num;
      return { quelle, info: {
        raster, breite: await video.getDisplayWidth(), hoehe: await video.getDisplayHeight(),
        videoCodec: codecName(codec), videoCodecId: codec, videoBitrate: (bytes * 8) / dauer,
        ton: ton && { codec: codecName(await audio!.getCodec()), ...ton }, hdr, hinweise,
      } };
    } catch (e) {
      input.dispose();
      throw e;
    }
  }

  /** Bilder der Bereiche in Ausgabereihenfolge: k zählt im Ergebnis, n in der Quelle. Das Bild gehört dem Generator. */
  async *bilder(bereiche: readonly Bereich[]): AsyncGenerator<{ k: number; n: number; bild: VideoSample }, void, unknown> {
    const { ts, raster } = this.vorab;
    let k = 0;
    for (const [von, bis] of bereiche) {
      let n = von, aktuell: VideoSample | null = null;
      const it = new VideoSampleSink(this.video).samples(ts[quellbild(ts, raster, von)], ts[quellbild(ts, raster, bis - 1)] + 0.0005);
      try {
        for await (const s of it) {
          // Solange das neue Bild später beginnt als das gesuchte, gilt noch das vorige
          for (; aktuell && n < bis && ts[quellbild(ts, raster, n)] < s.timestamp - 0.0005; n++, k++) yield { k, n, bild: aktuell };
          aktuell?.close();
          aktuell = s;
        }
        if (!aktuell) throw new Meldung("An einer Stelle des Videos lassen sich keine Bilder lesen. Die Datei ist vermutlich beschädigt.");
        for (; n < bis; n++, k++) yield { k, n, bild: aktuell };
      } finally { aktuell?.close(); }
    }
  }

  /** Ton passend zu den Bereichen, höchstens zwei Kanäle; insgesamt tonLaenge(bereiche) Samples. */
  ton(bereiche: readonly Bereich[]): AsyncGenerator<Float32Array[], void, unknown> {
    const { rate, kanaele } = this.vorab.ton!;
    return tonBloecke(tonPlan(bereiche, this.raster, rate), rate, Math.min(2, kanaele), (ab, bis) => this.tonLesen(ab, bis));
  }
  /** Ton für frei gewählte Stücke (Samples der Datei), an den Kanten überblendet */
  tonStuecke(plan: readonly Tonstueck[]): AsyncGenerator<Float32Array[], void, unknown> {
    const { rate, kanaele } = this.vorab.ton!;
    return tonBloecke(plan, rate, Math.min(2, kanaele), (ab, bis) => this.tonLesen(ab, bis));
  }
  tonLaenge(bereiche: readonly Bereich[]): number {
    return tonPlan([[0, summe(bereiche)]], this.raster, this.vorab.ton!.rate)[0].laenge;
  }
  async *tonLesen(ab: number, bis: number): AsyncGenerator<Tonblock, void, unknown> {
    const { rate, kanaele } = this.vorab.ton!;
    // Etwas früher beginnen, damit der Dekoder eingeschwungen ist
    const vorlauf = Math.max(0.1, (await this.audio!.getPreRollDuration()) ?? 0);
    for await (const s of new AudioSampleSink(this.audio!).samples(ab / rate - vorlauf, bis / rate + 0.002)) {
      if (s.sampleRate !== rate || s.numberOfChannels !== kanaele) { s.close(); throw new Meldung("Der Ton wechselt mitten im Video sein Format. Speichern Sie das Video ohne Ton."); }
      const k = Array.from({ length: kanaele }, (_, i) => {
        const f = new Float32Array(s.numberOfFrames);
        s.copyTo(f, { planeIndex: i, format: "f32-planar" });
        return f;
      });
      const start = Math.round(s.timestamp * rate);
      s.close();
      yield { ab: start, kanaele: aufStereo(k) };
    }
  }
  /** Index in der Datei zu einem dekodierten Bild */
  index(s: VideoSample): number { return Math.max(0, letzterBis(this.vorab.ts, s.timestamp + 0.0005)); }
  zeit(n: number): number { return dateizeit(this.raster, n); }
}

async function bilderZaehlen(video: InputVideoTrack, groesse: number, fortschritt?: (a: number) => void) {
  const zeiten: number[] = [], keys: number[] = [];
  let bytes = 0, letzter = { timestamp: -Infinity, duration: 0 };
  for await (const p of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
    zeiten.push(p.timestamp);
    if (p.type === "key") keys.push(p.timestamp);
    bytes += p.byteLength;
    if (p.timestamp > letzter.timestamp) letzter = p;
    if (zeiten.length % 2000 === 0) fortschritt?.(Math.min(1, bytes / groesse));
  }
  const sortiert = Float64Array.from(zeiten).sort();
  // Bilder vor dem Nullpunkt gehören nicht zur Wiedergabe (Bearbeitungsliste der Datei)
  let ab = 0;
  while (ab < sortiert.length - 1 && sortiert[ab] < -0.0005) ab++;
  return { ts: sortiert.slice(ab), davor: sortiert.slice(0, ab), keys: Float64Array.from(keys).sort(), bytes, letzteDauer: letzter.duration };
}

/**
 * Manche Dateien kennzeichnen Bilder als Schlüsselbild, an denen kein Decoder sauber neu beginnen kann (offene
 * Bildgruppen in H.264). Stichprobe über die Datei; findet sich eines, werden alle geprüft und nur die echten behalten.
 */
async function echteSchluesselbilder(video: InputVideoTrack, keys: Float64Array, erstes: number): Promise<Float64Array> {
  const sink = new EncodedPacketSink(video);
  const echt = async (t: number) => { const p = await sink.getKeyPacket(t + 1e-6); return !!p && (await video.determinePacketType(p)) !== "delta"; };
  const probe = [...new Set(Array.from({ length: 12 }, (_, i) => (i < 6 ? i : Math.round(((i - 5) / 6) * (keys.length - 1)))))].filter((i) => i > 0 && i < keys.length);
  let aus = keys;
  for (const i of probe) if (!(await echt(keys[i]))) {
    const gut = [keys[0]];
    for (const t of keys.subarray(1)) if (await echt(t)) gut.push(t);
    aus = Float64Array.from(gut);
    break;
  }
  // Alles vor dem letzten Schlüsselbild, das das erste sichtbare Bild trägt, ist ohne Belang
  let ab = 0;
  while (ab + 1 < aus.length && aus[ab + 1] <= erstes + 1e-6) ab++;
  return aus.slice(ab);
}

/** Ausgabeformat ohne Neuberechnung: WebM bleibt WebM, alles andere wird MP4. */
async function schnellweg(input: Input, codec: VideoCodec, tonCodec: AudioCodec | null): Promise<Vorab["schnell"]> {
  const webmQuelle = (await input.getFormat()) instanceof WebMInputFormat, webm = new WebMOutputFormat(), mp4 = new Mp4OutputFormat();
  const behaelter = webmQuelle ? "webm" : "mp4", format = webmQuelle ? webm : mp4;
  if (!format.getSupportedVideoCodecs().includes(codec)) return { behaelter, ton: null, grund: `Das Bild (${codecName(codec)}) lässt sich nicht unverändert in eine ${behaelter === "webm" ? "WebM" : "MP4"}-Datei übernehmen.` };
  // Unkomprimierter Ton in MP4 läuft in vielen Programmen nicht: als AAC speichern
  const ton = tonCodec === null ? null : tonCodec.startsWith("pcm") ? (behaelter === "mp4" ? "aac" : null) : format.getSupportedAudioCodecs().includes(tonCodec) ? "kopie" : null;
  return { behaelter, ton, grund: "" };
}

/** Tatsächliche Abtastrate und Kanäle aus dem ersten dekodierten Stück (bei HE-AAC weichen die Angaben der Datei ab). */
async function tonPruefen(audio: InputAudioTrack): Promise<Vorab["ton"]> {
  try {
    if (!(await audio.getCodec()) || !(await audio.canDecode())) return null;
    for await (const s of new AudioSampleSink(audio).samples()) {
      const t = { rate: s.sampleRate, kanaele: s.numberOfChannels };
      s.close();
      return t;
    }
  } catch { /* nicht lesbar */ }
  return null;
}

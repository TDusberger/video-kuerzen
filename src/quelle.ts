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
  raster: Bildraster; 
  /** Verwendete Tonspur (Nummer in der Datei) mit dem Format nach dem Dekodieren */
  ton: { rate: number; kanaele: number; spur: number } | null;
}
/** Tonspur für die Anzeige */
export interface Tonspur { verwendet: boolean; lesbar: boolean; codec: string; profil: string; rate: number; ausgabe: number; kanaele: number; versatz: number; sprache: string }
export interface Info {
  raster: Bildraster; breite: number; hoehe: number;
  videoCodec: string; videoCodecId: string; videoBitrate: number;
  ton: { codec: string; rate: number; kanaele: number } | null;
  tonspuren: Tonspur[];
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
      let video: InputVideoTrack | null, audio: InputAudioTrack | null, spuren: InputAudioTrack[];
      try { video = await input.getPrimaryVideoTrack(); audio = await input.getPrimaryAudioTrack(); spuren = await input.getAudioTracks(); }
      catch { throw new Meldung("Die Datei ist beschädigt oder unvollständig und lässt sich nicht lesen."); }
      if (!video) throw new Meldung("Die Datei enthält kein Bild, nur Ton oder andere Daten.");
      if (vorab) return { quelle: new Quelle(datei.size, input, video, spuren.find((s) => s.id === vorab.ton?.spur) ?? null, vorab), info: null };
      const codec = await video.getCodec();
      if (codec === null || !(await video.canDecode())) throw new Meldung(nichtDekodierbar(codec, await video.getInternalCodecId()));

      const { ts, davor, keys, bytes, letzteDauer } = await bilderZaehlen(video, datei.size, fortschritt);
      if (!ts.length) throw new Meldung("Die Datei enthält keine Bilder. Vielleicht wurde die Aufnahme nicht zu Ende gespeichert.");
      const raster = rasterBestimmen(ts, letzteDauer);
      const hinweise: string[] = [];
      if (raster.variabel) hinweise.push(`Die Bildrate dieses Videos schwankt. Damit Schnitte genau sitzen, wird es mit festen ${(raster.num / raster.den).toLocaleString("de-DE", { maximumFractionDigits: 2 })} Bildern pro Sekunde bearbeitet und bei „Genaue Länge“ auch gespeichert.`);
      // Hauptspur zuerst; kann der Browser sie nicht lesen (z. B. räumlicher Ton neuer iPhones), die nächste lesbare
      const haupt = audio;
      let ton: Vorab["ton"] = null;
      for (const s of [...(haupt ? [haupt] : []), ...spuren.filter((x) => x !== haupt)]) if ((ton = await tonPruefen(s))) { audio = s; break; }
      const tonspuren = await Promise.all(spuren.map((s) => spurBeschreiben(s, ts[0], ton)));
      if (audio && !ton) hinweise.push(`Den Ton (${codecName(await audio.getCodec(), await audio.getInternalCodecId())}) kann dieser Browser nicht lesen. Vorschau und Ergebnis sind deshalb ohne Ton. Was hilft: den Ton vorher nach AAC umwandeln, zum Beispiel mit VLC oder HandBrake.`);
      if (spuren.length > 1 && ton) hinweise.push(audio === haupt ? "Das Video hat mehrere Tonspuren. Verwendet wird die Hauptspur." : `Die Haupttonspur (${codecName(await haupt!.getCodec(), await haupt!.getInternalCodecId())}) kann dieser Browser nicht lesen. Verwendet wird Spur ${spuren.indexOf(audio!) + 1}.`);
      const hdr = await video.hasHighDynamicRange();
      if (hdr) hinweise.push("Das Video hat erweiterten Farbumfang (HDR). Bei „Genaue Länge“ wird es mit normalem Farbumfang gespeichert, Farben und Helligkeit können leicht abweichen.");
      const quelle = new Quelle(datei.size, input, video, audio, { ts, davor, keys: await echteSchluesselbilder(video, keys, ts[0]), raster, ton, schnell: await schnellweg(input, codec, ton ? await audio!.getCodec() : null) });
      const dauer = (raster.anzahl * raster.den) / raster.num;
      return { quelle, info: {
        raster, breite: await video.getDisplayWidth(), hoehe: await video.getDisplayHeight(),
        videoCodec: codecName(codec), videoCodecId: codec, videoBitrate: (bytes * 8) / dauer,
        ton: ton && { codec: codecName(await audio!.getCodec()), ...ton }, tonspuren, hdr, hinweise,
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
      let n = von, aktuell: VideoSample | null = null, neu: VideoSample | null = null;
      const it = new VideoSampleSink(this.video).samples(ts[quellbild(ts, raster, von)], ts[quellbild(ts, raster, bis - 1)] + 0.0005);
      try {
        for await (const s of it) {
          neu = s;
          // Solange das neue Bild später beginnt als das gesuchte, gilt noch das vorige
          for (; aktuell && n < bis && ts[quellbild(ts, raster, n)] < s.timestamp - 0.0005; n++, k++) yield { k, n, bild: aktuell };
          aktuell?.close();
          aktuell = s;
          neu = null;
        }
        if (!aktuell) throw new Meldung("An einer Stelle des Videos lassen sich keine Bilder lesen. Die Datei ist vermutlich beschädigt.");
        for (; n < bis; n++, k++) yield { k, n, bild: aktuell };
      } finally { aktuell?.close(); neu?.close(); }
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
    let fremd = 0;
    for await (const s of new AudioSampleSink(this.audio!).samples(ab / rate - vorlauf, bis / rate + 0.002)) {
      if (s.sampleRate !== rate) {
        // Einzelne Stücke in anderer Rate (Einschwingen von HE-AAC) werden still, ein dauerhafter Wechsel gemeldet
        fremd += s.duration;
        s.close();
        if (fremd > 0.5) throw new Meldung("Der Ton wechselt mitten im Video seine Abtastrate. Ab dort kann er nicht verarbeitet werden. Speichern Sie das Video ohne Ton.");
        continue;
      }
      const k = Array.from({ length: s.numberOfChannels }, (_, i) => {
        const f = new Float32Array(s.numberOfFrames);
        s.copyTo(f, { planeIndex: i, format: "f32-planar" });
        return f;
      });
      const start = Math.round(s.timestamp * rate);
      s.close();
      const g = aufStereo(k), soll = Math.min(2, kanaele);
      yield { ab: start, kanaele: g.length === soll ? g : soll === 2 ? [g[0], g[0].slice()] : [g[0].map((x, i) => (x + g[1][i]) / 2)] };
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
    // Einige Stücke abwarten: HE-AAC meldet am Anfang manchmal noch die halbe Rate
    let t: Vorab["ton"] = null, n = 0;
    for await (const s of new AudioSampleSink(audio).samples()) {
      t = { rate: s.sampleRate, kanaele: s.numberOfChannels, spur: audio.id };
      s.close();
      if (++n >= 6) break;
    }
    return t;
  } catch { return null; /* nicht lesbar */ }
}

const AAC_PROFILE: Record<string, string> = { "mp4a.40.2": "AAC-LC", "mp4a.40.02": "AAC-LC", "mp4a.40.5": "HE-AAC", "mp4a.40.05": "HE-AAC", "mp4a.40.29": "HE-AAC v2", "mp4a.40.42": "xHE-AAC" };
async function spurBeschreiben(s: InputAudioTrack, bildstart: number, ton: Vorab["ton"]): Promise<Tonspur> {
  const verwendet = s.id === ton?.spur, codec = await s.getCodec(), profil = (await s.getCodecParameterString().catch(() => null)) ?? "";
  const rate = await s.getSampleRate().catch(() => 0);
  return {
    verwendet, lesbar: verwendet || (codec !== null && (await s.canDecode().catch(() => false))), codec: AAC_PROFILE[profil] ?? codecName(codec, await s.getInternalCodecId()), profil,
    rate, ausgabe: verwendet ? ton!.rate : rate, kanaele: verwendet ? ton!.kanaele : await s.getNumberOfChannels().catch(() => 0),
    versatz: (await s.getFirstTimestamp().catch(() => bildstart)) - bildstart, sprache: (await s.getLanguageCode().catch(() => "und")) ?? "und",
  };
}

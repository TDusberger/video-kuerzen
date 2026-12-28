// Ergebnis berechnen: Bilder und Ton der behaltenen Bereiche neu kodieren (H.264/AAC), als MP4 schreiben, danach prüfen.
import { BlobSource, canEncodeVideo, EncodedPacketSink, Input, MP4, Mp4OutputFormat, Output, Quality, VideoSampleSink, VideoSampleSource, WEBM } from "mediabunny";
import { AacSchreiber, aacRate, versatzMessen } from "./aac.ts";
import { Abgebrochen, codecName, Meldung } from "./meldungen.ts";
import { groesseSchaetzen } from "./optionen.ts";
import type { Quelle } from "./quelle.ts";
import { summe, type Bereich } from "./schnitt.ts";
import { Umrechner } from "./ton.ts";
import { ablageWaehlen, type Ablage } from "./ziel.ts";

export interface Auftrag { bereiche: Bereich[]; breite: number; hoehe: number; bitrate: number; ton: boolean; name: string }
export interface Pruefung {
  bilder: number; bilderSoll: number; dauer: number; dauerSoll: number; tonDauer: number | null;
  breite: number; hoehe: number; videoCodec: string; tonCodec: string | null; inOrdnung: boolean;
  /** Mitkopierte, nicht sichtbare Bezugsbilder (nur ohne Neuberechnung) */
  verdeckt: number;
  erstes: ImageBitmap; letztes: ImageBitmap;
}
export interface Ausgabe { datei: Blob; ablage: Ablage; pruefung: Pruefung; rechenzeit: number;
  /** Größter Versatz des Tons gegen das Bild in Sekunden */
  versatz: number;
}
export interface Erwartet {
  /** Pakete der Bildspur einschließlich verdeckter */
  bilder: number; verdeckt: number; dauer: number; ton: boolean;
  /** Hier muss ein Schlüsselbild liegen */
  anfaenge: number[];
  /** Neu berechnet: Ton genau so lang wie das Bild */
  genau: boolean;
}

export async function kannH264(breite: number, hoehe: number, bitrate: number, rate: number): Promise<boolean> {
  return typeof VideoEncoder !== "undefined" && canEncodeVideo("avc", { width: breite, height: hoehe, quality: new Quality({ bitrate }), frameRate: rate });
}

export async function ausgeben(q: Quelle, a: Auftrag, abbruch: { aktiv: boolean }, fortschritt: (fertig: number, gesamt: number) => void): Promise<Ausgabe> {
  const beginn = performance.now(), r = q.raster, rate = r.num / r.den, gesamt = summe(a.bereiche), dauer = gesamt / rate;
  if (!gesamt) throw new Meldung("Nach den Schnitten bleibt nichts übrig.");
  if (!(await kannH264(a.breite, a.hoehe, a.bitrate, rate))) {
    throw new Meldung(typeof VideoEncoder !== "undefined" && (await kannH264(1280, 720, 2_000_000, 30))
      ? `Dieser Browser kann H.264 nicht in ${a.breite} × ${a.hoehe} erzeugen. Wählen Sie eine kleinere Auflösung.`
      : "Dieser Browser kann kein H.264-Video erzeugen. Bitte verwenden Sie ein aktuelles Microsoft Edge oder Google Chrome.");
  }
  const tonQuelle = a.ton ? q.vorab.ton : null;
  const tonKanaele = tonQuelle ? Math.min(2, tonQuelle.kanaele) : 0;
  const tonRate = tonQuelle ? await aacRate(tonQuelle.rate, tonKanaele) : null;
  if (tonQuelle && !tonRate) throw new Meldung("Dieser Browser kann keinen AAC-Ton erzeugen. Speichern Sie ohne Ton oder verwenden Sie Microsoft Edge oder Google Chrome unter Windows oder macOS.");

  const ablage = await ablageWaehlen(groesseSchaetzen(dauer, a.bitrate, !!tonQuelle), a.name);
  let output: Output | null = null, aac: AacSchreiber | null = null;
  try {
    output = new Output({ format: new Mp4OutputFormat({ fastStart: ablage.art === "speicher" ? "in-memory" : "reserve" }), target: ablage.target });
    const passt = q.video.squarePixelWidth === a.breite && q.video.squarePixelHeight === a.hoehe && q.video.codedWidth === a.breite && q.video.codedHeight === a.hoehe;
    const umformen = !passt || (await q.video.getRotation()) !== 0 || (await q.video.getFlip()) || (await q.video.hasHighDynamicRange()) || (await q.video.canBeTransparent());
    const bildspur = new VideoSampleSource({
      codec: "avc", quality: new Quality({ bitrate: a.bitrate }), keyFrameInterval: 2, latencyMode: "quality",
      ...(umformen && { transform: { width: a.breite, height: a.hoehe, fit: "fill", alpha: "discard", force: true } }),
    });
    output.addVideoTrack(bildspur, { frameRate: rate, maximumPacketCount: gesamt + 1 });

    let tonstrom: AsyncGenerator<Float32Array[], void, unknown> | null = null, umrechner: Umrechner | null = null;
    // Nie länger als das Bild, damit die Datei genau so lang ist wie ihr Bild
    const tonGesamt = tonRate ? Math.floor(dauer * tonRate + 1e-6) : 0;
    if (tonQuelle && tonRate) {
      aac = new AacSchreiber(tonRate, tonKanaele, await versatzMessen(tonRate, tonKanaele), tonGesamt);
      output.addAudioTrack(aac.spur, { maximumPacketCount: Math.ceil((tonGesamt / 1024) * 1.34) + 16 });
      tonstrom = q.ton(a.bereiche);
      if (tonRate !== tonQuelle.rate) umrechner = new Umrechner(tonQuelle.rate, tonRate);
    }
    await output.start();

    let tonBis = 0;
    /** Ton bis zu diesem Zeitpunkt (Sekunden) kodieren – hält Bild und Ton in der Datei beieinander */
    const tonWeiter = async (bis: number): Promise<void> => {
      while (tonstrom && tonBis < bis) {
        if (abbruch.aktiv) throw new Abgebrochen();
        const { value, done } = await tonstrom.next();
        if (value) tonBis += value[0].length / tonQuelle!.rate;
        const k = umrechner ? umrechner.weiter(value ?? null, tonGesamt) : value;
        if (k) await aac!.dazu(k);
        if (done) { tonstrom = null; await aac!.fertig(); }
      }
    };
    let zuletzt = 0;
    for await (const { k, bild } of q.bilder(a.bereiche)) {
      if (abbruch.aktiv) throw new Abgebrochen();
      await tonWeiter(k / rate + 1);
      const b = bild.clone();
      b.setTimestamp(k / rate);
      b.setDuration(1 / rate);
      try { await bildspur.add(b); } finally { b.close(); }
      const jetzt = performance.now();
      if (jetzt - zuletzt > 150) { zuletzt = jetzt; fortschritt(k + 1, gesamt); }
    }
    bildspur.close();
    await tonWeiter(Infinity);
    if (abbruch.aktiv) throw new Abgebrochen();
    await output.finalize();
    fortschritt(gesamt, gesamt);
    const datei = await ablage.datei();
    const rechenzeit = (performance.now() - beginn) / 1000;
    return { datei, ablage, rechenzeit, versatz: 0, pruefung: await pruefen(datei, { bilder: gesamt, verdeckt: 0, dauer, ton: !!tonQuelle, anfaenge: [0], genau: true }) };
  } catch (e) {
    aac?.abbrechen();
    if (output && output.state !== "finalized") await output.cancel().catch(() => { /* wird ohnehin verworfen */ });
    await ablage.verwerfen();
    throw abbruch.aktiv ? new Abgebrochen() : e;
  }
}

/** Liest die fertige Datei neu ein: Bildanzahl, Länge, Spuren, Schlüsselbilder, erstes und letztes Bild. */
export async function pruefen(datei: Blob, soll: Erwartet): Promise<Pruefung> {
  const input = new Input({ source: new BlobSource(datei), formats: [MP4, WEBM] });
  try {
    const video = await input.getPrimaryVideoTrack(), ton = await input.getPrimaryAudioTrack();
    if (!video) throw new Error("Ergebnis ohne Bildspur");
    // WebM speichert Zeiten auf Millisekunden genau
    const spiel = soll.genau ? 0.0005 : 0.0011, zeiten: number[] = [], keys: number[] = [];
    let ende = 0;
    for await (const p of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
      zeiten.push(p.timestamp);
      if (p.type === "key") keys.push(p.timestamp);
    }
    zeiten.sort((a, b) => a - b);
    if (soll.genau) ende = await video.computeDuration();
    // Die Dauer einzelner Pakete sagt bei umgeordneten Bildern nichts über das Ende; maßgeblich ist die Angabe der Datei
    else ende = (await input.getDurationFromMetadata()) ?? (await input.computeDuration());
    const dauer = ende, bilder = zeiten.length - soll.verdeckt, tonDauer = ton && (await ton.computeDuration());
    const sink = new VideoSampleSink(video);
    const standbild = async (t: number) => {
      const s = await sink.getSample(t);
      if (!s) throw new Error("Ergebnis nicht lesbar");
      const h = 180, b = Math.max(1, Math.round((h * s.displayWidth) / s.displayHeight)), c = new OffscreenCanvas(b, h);
      s.draw(c.getContext("2d")!, 0, 0, b, h);
      s.close();
      return c.transferToImageBitmap();
    };
    let k = 0;
    const anfaengeDa = soll.anfaenge.every((t) => { while (k < keys.length && keys[k] < t - spiel) k++; return k < keys.length && Math.abs(keys[k] - t) <= spiel; });
    const tonGut = tonDauer === null || (soll.genau ? Math.abs(tonDauer - soll.dauer) < spiel : tonDauer <= soll.dauer + spiel);
    const inOrdnung = zeiten.length === soll.bilder && Math.abs(zeiten[0]) < 1e-6 && Math.abs(dauer - soll.dauer) < spiel && !!ton === soll.ton && tonGut && anfaengeDa;
    return {
      bilder, bilderSoll: soll.bilder - soll.verdeckt, verdeckt: soll.verdeckt, dauer, dauerSoll: soll.dauer, tonDauer, breite: await video.getDisplayWidth(), hoehe: await video.getDisplayHeight(),
      videoCodec: codecName(await video.getCodec()), tonCodec: ton && codecName(await ton.getCodec()), inOrdnung,
      erstes: await standbild(zeiten[0]), letztes: await standbild(zeiten[bilder - 1] + 1e-6),
    };
  } finally { input.dispose(); }
}

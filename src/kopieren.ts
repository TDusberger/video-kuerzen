// Speichern ohne Neuberechnung: kopiert die kodierten Pakete der Abschnitte in eine neue Datei. Das Bild wird weder
// dekodiert noch kodiert; der Ton auch nicht, außer bei unkomprimiertem Ton (PCM), der als AAC in die MP4 kommt.
import { EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource, Mp4OutputFormat, Output, WebMOutputFormat, type AudioCodec, type EncodedPacket, type VideoCodec } from "mediabunny";
import { AacSchreiber, aacRate, versatzMessen } from "./aac.ts";
import { pruefen, type Ausgabe } from "./ausgabe.ts";
import { Abgebrochen, Meldung } from "./meldungen.ts";
import type { Quelle } from "./quelle.ts";
import { quellbild } from "./raster.ts";
import type { Abschnitt } from "./schnell.ts";
import { Umrechner } from "./ton.ts";
import { ablageWaehlen } from "./ziel.ts";

export interface Kopierauftrag { abschnitte: Abschnitt[]; ton: boolean; name: string }
/** Kleinster Zeitschritt für verdeckte Bilder: ein Schritt der Zeitbasis, die Mediabunny ohne feste Bildrate schreibt */
const SCHRITT = 1 / 57600;

/** Abschnitt mit allen Angaben zum Kopieren. Zeiten in Sekunden. */
interface Teil {
  /** Schlüsselbild und letztes sichtbares Bild in der Quelle */
  quelleVon: number; quelleBis: number;
  /** Lage im Ergebnis */
  von: number; bis: number;
  /** Rasterstelle des ersten Bildes im Ergebnis minus Rasterstelle in der Quelle */
  verschiebung: number;
  bilder: number;
  /** Bilder nach dem Ende, die der Decoder für frühere Bilder braucht: Zeitstempel in der Quelle, aufsteigend */
  verdeckt: number[];
}

export async function kopieren(q: Quelle, a: Kopierauftrag, abbruch: { aktiv: boolean }, fortschritt: (fertig: number, gesamt: number) => void): Promise<Ausgabe> {
  const beginn = performance.now(), { raster: r, ts, keys, davor } = q.vorab, dauerBild = r.den / r.num;
  if (!a.abschnitte.length) throw new Meldung("Nach den Schnitten bleibt nichts übrig.");
  const sink = new EncodedPacketSink(q.video), teile: Teil[] = [];
  let lage = 0;
  for (const x of a.abschnitte) {
    const letztes = quellbild(ts, r, x.bis - 1), von = keys[x.key];
    const teil: Teil = {
      quelleVon: von, quelleBis: ts[letztes], von: lage * dauerBild, bis: (lage + x.bis - x.start) * dauerBild, verschiebung: lage - x.start,
      bilder: letztes + 1 + (von < ts[0] - 1e-6 ? davor.filter((t) => t >= von - 1e-6).length : -untere(ts, von)), verdeckt: [],
    };
    teil.verdeckt = await verdeckteBilder(sink, teil, keys[Math.max(0, untere(keys, ts[letztes] + 2e-6) - 1)]);
    teile.push(teil);
    lage += x.bis - x.start;
  }
  const dauer = lage * dauerBild, bilder = teile.reduce((s, t) => s + t.bilder, 0), verdeckt = teile.reduce((s, t) => s + t.verdeckt.length, 0);
  const webm = q.behaelter === "webm", tonweg = a.ton && q.vorab.ton ? q.tonweg : null;
  const anteil = Math.min(1, dauer / (r.anzahl * dauerBild));
  const ablage = await ablageWaehlen(Math.min(q.groesse * 1.02, q.groesse * anteil * 1.2) + 100_000, a.name, webm ? "video/webm" : "video/mp4");
  let output: Output | null = null, aac: AacSchreiber | null = null;
  try {
    output = new Output({ format: webm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: ablage.art === "speicher" ? "in-memory" : "reserve" }), target: ablage.target });
    const bildspur = new EncodedVideoPacketSource((await q.video.getCodec()) as VideoCodec), bildangaben = { decoderConfig: (await q.video.getDecoderConfig())! };
    output.addVideoTrack(bildspur, {
      rotation: await q.video.getRotation(), flip: await q.video.getFlip(), canBeTransparent: await q.video.canBeTransparent(), maximumPacketCount: bilder + verdeckt + 1,
      // Mit fester Bildrate werden die Zeiten exakt; verdeckte Bilder brauchen eine feinere Zeitbasis
      ...(!r.variabel && !verdeckt && { frameRate: r.num / r.den }),
    });

    let tonBis = 0, versatz = 0, tonWeiter = async (_bis: number): Promise<void> => { /* kein Ton */ };
    if (tonweg === "kopie") {
      const spur = new EncodedAudioPacketSource((await q.audio!.getCodec()) as AudioCodec), angaben = { decoderConfig: (await q.audio!.getDecoderConfig())! };
      output.addAudioTrack(spur, { maximumPacketCount: Math.ceil((await q.audio!.computePacketStats(200)).averagePacketRate * dauer * 1.5) + 200 });
      const strom = tonpakete(q, teile, webm, (v) => (versatz = Math.max(versatz, v)));
      let offen = true;
      tonWeiter = async (bis) => {
        while (offen && tonBis < bis) {
          if (abbruch.aktiv) throw new Abgebrochen();
          const { value, done } = await strom.next();
          if (done) { offen = false; spur.close(); break; }
          tonBis = value.timestamp + value.duration;
          await spur.add(value, angaben);
        }
      };
    } else if (tonweg === "aac") {
      const { rate, kanaele } = q.vorab.ton!, k = Math.min(2, kanaele), zielRate = await aacRate(rate, k);
      if (!zielRate) throw new Meldung("Dieser Browser kann den unkomprimierten Ton nicht als AAC speichern. Speichern Sie ohne Ton oder verwenden Sie Microsoft Edge oder Google Chrome.");
      const gesamt = Math.floor(dauer * zielRate + 1e-6), umrechner = zielRate === rate ? null : new Umrechner(rate, zielRate);
      const schreiber = (aac = new AacSchreiber(zielRate, k, await versatzMessen(zielRate, k), gesamt));
      output.addAudioTrack(schreiber.spur, { maximumPacketCount: Math.ceil((gesamt / 1024) * 1.34) + 16 });
      let bisher = 0;
      const strom = q.tonStuecke(teile.map((t, i) => {
        const nachher = Math.floor(t.bis * rate + 1e-6), laenge = nachher - bisher;
        bisher = nachher;
        return { start: Math.round(t.quelleVon * rate), laenge, einblenden: i > 0 || a.abschnitte[0].start > 0, ausblenden: i < teile.length - 1 || a.abschnitte[i].bis < r.anzahl };
      }));
      let offen = true;
      tonWeiter = async (bis) => {
        while (offen && tonBis < bis) {
          if (abbruch.aktiv) throw new Abgebrochen();
          const { value, done } = await strom.next();
          if (value) tonBis += value[0].length / rate;
          const s = umrechner ? umrechner.weiter(value ?? null, gesamt) : value;
          if (s) await schreiber.dazu(s);
          if (done) { offen = false; await schreiber.fertig(); }
        }
      };
    }
    await output.start();

    // Es zählt die geprüfte Liste: Manche Dateien kennzeichnen zu viele Bilder als Schlüsselbild
    const istKey = (t: number) => { const i = untere(keys, t); return i < keys.length && Math.abs(keys[i] - t) < 1e-6; };
    let fertig = 0, zuletzt = 0;
    for (const t of teile) {
      let offen = t.bilder + t.verdeckt.length;
      const erstes = await sink.getKeyPacket(t.quelleVon + 1e-6);
      if (!erstes || Math.abs(erstes.timestamp - t.quelleVon) > 1e-6 || (await q.video.determinePacketType(erstes)) === "delta")
        throw new Meldung("An einer Schnittstelle ist kein sauberes Schlüsselbild. Speichern Sie dieses Video mit „Genaue Länge“.");
      for await (const p of sink.packets(erstes)) {
        if (abbruch.aktiv) throw new Abgebrochen();
        // Bilder, die nach dem Schlüsselbild kommen, aber davor gezeigt würden, beziehen sich auf den weggelassenen Teil
        if (p.timestamp < t.quelleVon - 1e-6) continue;
        const spaet = p.timestamp > t.quelleBis + 1e-6;
        let zeit: number, laenge: number;
        if (spaet) {
          const i = t.verdeckt.findIndex((v) => Math.abs(v - p.timestamp) < 1e-6);
          zeit = t.bis - (t.verdeckt.length - i) * SCHRITT;
          laenge = SCHRITT;
        } else {
          zeit = r.variabel ? t.von + p.timestamp - t.quelleVon : (Math.round(((p.timestamp - r.t0) * r.num) / r.den) + t.verschiebung) * dauerBild;
          laenge = p.timestamp > t.quelleBis - 1e-6 ? t.bis - t.verdeckt.length * SCHRITT - zeit : r.variabel ? p.duration : dauerBild;
        }
        // In der Datei zählt am Ende die Dauer des zuletzt gelesenen Pakets; mit verdeckten Bildern liegt es ganz am Schluss
        if (offen === 1 && t.verdeckt.length) laenge = SCHRITT;
        await tonWeiter(zeit + 0.5);
        await bildspur.add(p.clone({ timestamp: zeit, duration: laenge, type: istKey(p.timestamp) ? "key" : "delta" }), bildangaben);
        fertig++;
        const jetzt = performance.now();
        if (jetzt - zuletzt > 150) { zuletzt = jetzt; fortschritt(fertig, bilder + verdeckt); }
        if (--offen === 0) break;
      }
      if (offen) throw new Meldung("Ein Teil des Videos lässt sich nicht lesen. Die Datei ist vermutlich beschädigt.");
    }
    bildspur.close();
    await tonWeiter(Infinity);
    if (abbruch.aktiv) throw new Abgebrochen();
    await output.finalize();
    const datei = await ablage.datei(), rechenzeit = (performance.now() - beginn) / 1000;
    const pruefung = await pruefen(datei, { bilder: bilder + verdeckt, verdeckt, dauer, ton: !!tonweg, anfaenge: teile.map((t) => t.von), genau: false });
    return { datei, ablage, rechenzeit, pruefung, versatz };
  } catch (e) {
    aac?.abbrechen();
    if (output && output.state !== "finalized") await output.cancel().catch(() => { /* wird ohnehin verworfen */ });
    await ablage.verwerfen();
    throw abbruch.aktiv ? new Abgebrochen() : e;
  }
}
/** Erster Index mit ts[i] ≥ t */
function untere(ts: Float64Array, t: number): number {
  let a = 0, b = ts.length;
  while (a < b) { const m = (a + b) >> 1; if (ts[m] < t - 1e-6) a = m + 1; else b = m; }
  return a;
}

/** Sucht in der letzten Bildgruppe des Teils Bilder, die später gezeigt, aber für frühere gebraucht werden (B-Bilder). */
async function verdeckteBilder(sink: EncodedPacketSink, t: Teil, letzterKey: number): Promise<number[]> {
  const start = await sink.getKeyPacket(letzterKey + 1e-6, { metadataOnly: true });
  if (!start) return [];
  const aus: number[] = [];
  let kandidaten: number[] = [];
  let nach = 0;
  for await (const p of sink.packets(start, undefined, { metadataOnly: true })) {
    if (p.timestamp > t.quelleBis + 1e-6) kandidaten.push(p.timestamp);
    // Nur was vor einem sichtbaren Bild steht, wird gebraucht
    else { aus.push(...kandidaten); kandidaten = []; nach = 0; }
    // Verfahren ordnen höchstens 16 Bilder um; dazu kommen Bilder eines offenen Bildgruppenanfangs
    if (++nach > 40) break;
  }
  return aus.sort((x, y) => x - y);
}

/**
 * Tonpakete aller Teile mit den Zeiten im Ergebnis. Tonpakete dauern rund 20 ms und lassen sich nicht teilen: An jeder
 * Nahtstelle geht es mit dem Paket weiter, das am besten passt. Der Ton bleibt lückenlos, der Versatz unter einem halben
 * Paket, und er summiert sich nicht auf.
 */
async function* tonpakete(q: Quelle, teile: Teil[], webm: boolean, versatz: (sekunden: number) => void): AsyncGenerator<EncodedPacket, void, unknown> {
  const sink = new EncodedPacketSink(q.audio!), vorlauf = (await q.audio!.getPreRollDuration()) ?? 0;
  let ende = 0, vorn: number | null = null;
  for (const [i, t] of teile.entries()) {
    const soll = t.von - t.quelleVon, letzter = i === teile.length - 1;
    let p: EncodedPacket | null, verschiebung = soll;
    if (i === 0) {
      // MP4 kann Ton vor dem Nullpunkt mitführen: So ist der Decoder beim ersten Bild schon eingeschwungen
      p = (await sink.getPacket(t.quelleVon - (webm ? 0 : vorlauf))) ?? (await sink.getFirstPacket());
      if (webm && p && t.quelleVon > q.vorab.ts[0] + 1e-6 && p.timestamp < t.quelleVon - 1e-6) p = await sink.getNextPacket(p);
      else if (webm && t.quelleVon <= q.vorab.ts[0] + 1e-6) p = await sink.getFirstPacket();
    } else {
      const gesucht = ende - soll;
      p = (await sink.getPacket(gesucht)) ?? (await sink.getFirstPacket());
      if (p && p.timestamp <= gesucht) {
        const n = await sink.getNextPacket(p);
        if (n && Math.abs(n.timestamp - gesucht) < Math.abs(p.timestamp - gesucht)) p = n;
      }
      // Fehlt an der Stelle Ton in der Quelle, bleibt die Lücke, wo sie ist
      if (p && Math.abs(p.timestamp - gesucht) <= p.duration) verschiebung = ende - p.timestamp;
      else while (p && p.timestamp + soll < ende - 1e-6) p = await sink.getNextPacket(p);
      if (p) versatz(Math.abs(verschiebung - soll));
    }
    if (!p) continue;
    for await (const x of sink.packets(p)) {
      const zeit = x.timestamp + verschiebung;
      if (zeit + (letzter ? 1e-6 : x.duration / 2) >= t.bis) break;
      vorn ??= Math.max(0, -zeit);
      // WebM rechnet die volle Dauer des letzten Pakets (samt Vorlauf des Encoders) zur Länge der Datei: Es darf nicht
      // über das Bild hinausragen, der Ton endet dann bis zu 30 ms früher
      if (webm && letzter && zeit + x.duration + vorn > t.bis + 1e-6) break;
      const dauer = letzter ? Math.min(x.duration, t.bis - zeit) : x.duration;
      ende = zeit + dauer;
      yield x.clone({ timestamp: zeit, duration: dauer });
    }
    if (ende < t.bis - 0.1) ende = t.bis; // der Ton hörte vor dem Bild auf
  }
}

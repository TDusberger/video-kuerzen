// Geschwindigkeit und große Ergebnisse: 60 s in 1080p mit bewegtem Inhalt, über die Zwischendatei (OPFS).
import { readFileSync, rmSync, statSync } from "node:fs";
import * as M from "mediabunny";
import { feld, oeffnen, schnellWaehlen, schnitt, speichern, umgebung } from "./browser.mjs";
import { gruppe } from "./hilfen.mjs";
import { laborStarten } from "./labor.mjs";
import { datei } from "./testvideos.mjs";

/** Vervielfacht hd-60s.mp4 auf Paketebene zu einer Datei von gut 1 GB (Zähler beginnt jede Minute neu). */
async function grosseDatei(ziel, minuten) {
  const ein = new M.Input({ formats: M.ALL_FORMATS, source: new M.BufferSource(readFileSync(datei("hd-60s.mp4"))) }), v = await ein.getPrimaryVideoTrack(), a = await ein.getPrimaryAudioTrack();
  const bild = [], ton = [];
  for await (const p of new M.EncodedPacketSink(v).packets()) bild.push(p);
  for await (const p of new M.EncodedPacketSink(a).packets()) if (p.timestamp >= 0 && p.timestamp < 60) ton.push(p);
  const aus = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: false }), target: new M.FilePathTarget(ziel) }), qv = new M.EncodedVideoPacketSource("avc"), qa = new M.EncodedAudioPacketSource("aac");
  aus.addVideoTrack(qv, { frameRate: 30 }); aus.addAudioTrack(qa);
  await aus.start();
  const mv = { decoderConfig: await v.getDecoderConfig() }, ma = { decoderConfig: await a.getDecoderConfig() };
  for (let i = 0; i < minuten; i++) {
    let k = 0;
    for (const p of bild) {
      for (; k < ton.length && ton[k].timestamp <= p.timestamp; k++) await qa.add(ton[k].clone({ timestamp: ton[k].timestamp + i * 60 }), ma);
      await qv.add(p.clone({ timestamp: p.timestamp + i * 60 }), mv);
    }
  }
  await aus.finalize();
}

export async function ausfuehren() {
  const g = gruppe("Geschwindigkeit (1080p, 60 s, headless)");
  const [u, labor] = await Promise.all([umgebung(), laborStarten()]);
  try {
    const p = await u.seite();
    const t = Date.now();
    await oeffnen(p, "hd-60s.mp4");
    g.pruefe("Öffnen bis zum ersten Bild", Date.now() - t < 5000, `${((Date.now() - t) / 1000).toFixed(1)} s`);
    await p.selectOption("#qualitaet", "1.5");
    const e = await speichern(p, "hd.mp4");
    g.pruefe("Rechenzeit je Minute Video, 1080p → 1080p mit Ton", e.gut && e.rechenzeit < 120, `${e.rechenzeit?.toFixed(1)} s ${e.fehler}`);
    g.gleich("Großes Ergebnis läuft über eine Zwischendatei", e.art, "datei");
    const a = await labor.analysieren(e.pfad);
    g.pruefe("Zwischendatei vollständig: 1800 Bilder in der richtigen Folge, 60 s", a.bilder.length === 1800 && a.bilder.every((b, i) => b[0] === i) && a.dauer === 60 && Math.abs(a.videoElement - 60) < 0.0005 && a.ton.piep.length === 60, `${a.bilder.length} Bilder, ${a.dauer} s, ${(a.bitrate / 1e6).toFixed(1)} Mbit/s`);
    await p.selectOption("#qualitaet", "1");
    await p.selectOption("#aufloesung", { index: 1 });
    const k = await speichern(p, "hd-720.mp4");
    g.pruefe("Rechenzeit je Minute Video, 1080p → 720p mit Ton", k.gut && k.rechenzeit < 120, `${k.rechenzeit?.toFixed(1)} s ${k.fehler}`);
    g.gleich("Vorige Zwischendatei gelöscht", await p.evaluate(async () => { const n = []; for await (const x of (await navigator.storage.getDirectory()).keys()) n.push(x); return n.length; }), 0);
    // Ohne Neuberechnung: gut 1 GB, ein Schnitt in der Mitte
    const gross = datei("gross.mp4");
    try {
      await grosseDatei(gross, 13);
      await oeffnen(p, "gross.mp4");
      await feld(p, "anfangFeld", "5"); await schnitt(p, 9000, 9100);
      const angezeigt = await schnellWaehlen(p), s = await speichern(p, "gross.mp4"), gb = s.pfad ? statSync(s.pfad).size / 1e9 : 0;
      g.pruefe("Ohne Neuberechnung: Sekunden pro GB", s.gut && s.art === "datei" && gb > 1 && s.rechenzeit / gb < 30, `${(s.rechenzeit / gb).toFixed(1)} s pro GB (${gb.toFixed(2)} GB in ${s.rechenzeit?.toFixed(1)} s, ${angezeigt}) ${s.fehler}`);
      if (s.pfad) {
        const ein = new M.Input({ formats: M.ALL_FORMATS, source: new M.FilePathSource(s.pfad) }), v = await ein.getPrimaryVideoTrack();
        g.pruefe("Großes Ergebnis: Paketzahl und Länge", (await v.computePacketStats()).packetCount === 13 * 1800 - 120 - 100 + 40 && Math.abs((await v.computeDuration()) - (13 * 1800 - 180) / 30) < 1e-4, `${(await v.computePacketStats()).packetCount} Bilder, ${await v.computeDuration()} s`);
        ein.dispose();
        rmSync(s.pfad);
      }
    } finally { rmSync(gross, { force: true }); }
    g.gleich("Keine fremden Anfragen, CSP-Verstöße oder Skriptfehler", [...new Set(u.probleme)], []);
  } finally { await Promise.all([u.schliessen(), labor.schliessen()]); }
  return g;
}

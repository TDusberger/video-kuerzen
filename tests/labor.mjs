// Labor im Browser: erzeugt synthetische Testvideos und liest Ergebnisse unabhängig vom Werkzeug wieder ein.
// Jedes Bild trägt seine Nummer als Strichcode (20 Bit, oben) und als Text; der Ton hat zu jeder vollen Sekunde einen
// Piepton, dessen Tonhöhe die Sekunde verrät.
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { browserStarten, PROJEKT } from "./hilfen.mjs";

export async function laborStarten() {
  const bibliothek = readFileSync(join(PROJEKT, "node_modules/mediabunny/dist/bundles/mediabunny.min.mjs"));
  const server = createServer((req, res) => {
    const js = req.url === "/mb.mjs";
    res.writeHead(200, { "Content-Type": js ? "text/javascript" : "text/html" });
    res.end(js ? bibliothek : '<!doctype html><input type="file" id="f">');
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await browserStarten(), ctx = await browser.newContext({ acceptDownloads: true }), p = await ctx.newPage();
  await p.goto(`http://127.0.0.1:${server.address().port}/`);
  await p.evaluate(imBrowser);
  return {
    async erzeugen(ziel, angaben) {
      mkdirSync(dirname(ziel), { recursive: true });
      const [d] = await Promise.all([p.waitForEvent("download", { timeout: 600_000 }), p.evaluate((a) => window.erzeugen(a), angaben)]);
      await d.saveAs(ziel);
    },
    /** gedreht: Strichcode am rechten statt am oberen Rand lesen */
    async analysieren(pfad, gedreht = false) {
      await p.setInputFiles("#f", pfad);
      return p.evaluate((k) => window.analysieren(document.getElementById("f").files[0], k), gedreht);
    },
    /** Spielt die Datei in einem gewöhnlichen <video>-Element und misst den Ton am Ausgang. */
    async abspielen(pfad, sekunden = 2.6) {
      await p.setInputFiles("#f", pfad);
      await p.mouse.click(300, 300);
      return p.evaluate(async (s) => {
        const v = document.createElement("video"), c = new AudioContext(), m = c.createAnalyser(), f = new Float32Array(2048);
        v.src = URL.createObjectURL(document.getElementById("f").files[0]);
        c.createMediaElementSource(v).connect(m).connect(c.destination);
        await c.resume();
        await v.play();
        let max = 0, erster = null;
        for (const t0 = performance.now(); performance.now() - t0 < s * 1000 && !v.ended;) {
          m.getFloatTimeDomainData(f);
          for (const x of f) if (Math.abs(x) > max) max = Math.abs(x);
          if (erster === null && max > 0.4) erster = v.currentTime;
          await new Promise((r) => setTimeout(r, 10));
        }
        v.pause(); URL.revokeObjectURL(v.src); await c.close();
        return { max, erster };
      }, sekunden);
    },
    async schliessen() { await browser.close(); server.closeAllConnections(); server.close(); },
  };
}

/** Läuft im Browser und legt dort erzeugen() und analysieren() an. */
async function imBrowser() {
  const M = await import("/mb.mjs");
  const BITS = 20;
  const tonhoehe = (k) => 1000 + (k % 40) * 50;

  window.erzeugen = async (a) => {
    const { breite = 640, hoehe = 360, num, den = 1, anzahl, container = "mp4", video = "avc", ton = null, bitrate = 1_200_000, gop = 2, drehung = 0, zeiten = null, reich = false, tonAb = 0, vorspur = false, name = "test" } = a;
    const rate = num / den, dauer = zeiten ? zeiten[anzahl] : anzahl / rate;
    const format = container === "webm" ? new M.WebMOutputFormat() : container === "mov" ? new M.MovOutputFormat({ fastStart: "in-memory" }) : new M.Mp4OutputFormat({ fastStart: "in-memory" });
    const output = new M.Output({ format, target: new M.BufferTarget() });
    const c = new OffscreenCanvas(breite, hoehe), g = c.getContext("2d", { alpha: false });
    const bild = new M.VideoSampleSource({ codec: video, bitrate, keyFrameInterval: gop });
    output.addVideoTrack(bild, { ...(zeiten ? {} : { frameRate: rate }), rotation: drehung });
    let klang = null;
    if (ton) { klang = new M.AudioSampleSource({ codec: ton.codec, ...(ton.codec.startsWith("pcm") ? {} : { bitrate: 160_000 }) }); } // die Spur kommt nach einer eventuellen Vorspur
    // Zweite Tonspur davor: Dauerton ohne Pieptöne
    const davor = vorspur ? new M.AudioSampleSource({ codec: "aac", bitrate: 192_000 }) : null;
    if (davor) output.addAudioTrack(davor);
    if (klang) output.addAudioTrack(klang);
    await output.start();
    const flecken = Array.from({ length: 60 }, (_, i) => [Math.sin(i * 7.1) * 0.5 + 0.5, Math.cos(i * 3.7) * 0.5 + 0.5, (i * 47) % 360]);
    let tonBis = tonAb;
    const tonWeiter = async (bis) => {
      while (ton && tonBis < Math.min(bis, dauer)) {
        const { rate: sr, kanaele } = ton, ab = Math.round(tonBis * sr), n = Math.min(sr, Math.round(dauer * sr) - ab), d = new Float32Array(n * kanaele);
        if (n <= 0) break;
        for (let i = 0; i < n; i++) {
          const s = ab + i, k = Math.floor(s / sr), u = (s - k * sr) / sr;
          d[i] = 0.06 * Math.sin((2 * Math.PI * 300 * s) / sr) + (u < 0.08 ? 0.6 * Math.cos(2 * Math.PI * tonhoehe(k) * u) : 0);
        }
        for (let k = 1; k < kanaele; k++) d.copyWithin(k * n, 0, n);
        const as = new M.AudioSample({ format: "f32-planar", sampleRate: sr, numberOfChannels: kanaele, timestamp: ab / sr, data: d });
        await klang.add(as);
        if (davor) {
          const v = new M.AudioSample({ format: "f32-planar", sampleRate: sr, numberOfChannels: 1, timestamp: ab / sr, data: Float32Array.from({ length: n }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 500 * (ab + i)) / sr)) });
          await davor.add(v);
          v.close();
        }
        as.close();
        tonBis = (ab + n) / sr;
      }
    };
    for (let n = 0; n < anzahl; n++) {
      const t = zeiten ? zeiten[n] : n / rate;
      await tonWeiter(t + 1);
      g.fillStyle = `hsl(${(n * 3) % 360} 40% 70%)`;
      g.fillRect(0, 0, breite, hoehe);
      if (reich) for (const [x, y, f] of flecken) { // bewegter, detailreicher Inhalt für die Geschwindigkeitsmessung
        g.fillStyle = `hsl(${(f + n) % 360} 70% 50%)`;
        g.beginPath(); g.arc((x * breite + n * (3 + f / 60)) % breite, y * hoehe, 20 + f / 6, 0, 7); g.fill();
        g.fillStyle = "#222"; g.font = "28px sans-serif"; g.fillText(`Probe ${f} ${n}`, (x * breite + n * 2) % breite, y * hoehe);
      }
      const b = breite / BITS, h = Math.round(hoehe / 6);
      for (let i = 0; i < BITS; i++) { g.fillStyle = (n >> i) & 1 ? "#fff" : "#000"; g.fillRect(Math.round(i * b), 0, Math.ceil(b), h); }
      g.fillStyle = "#111"; g.font = `bold ${Math.round(hoehe / 5)}px sans-serif`; g.fillText(String(n), breite * 0.05, hoehe * 0.55);
      g.font = `${Math.round(hoehe / 12)}px sans-serif`; g.fillText(`${t.toFixed(3)} s`, breite * 0.05, hoehe * 0.75);
      g.fillStyle = "#1f3a5f"; g.fillRect((n * 7) % breite, hoehe * 0.85, breite / 12, hoehe / 10);
      const s = new M.VideoSample(c, { timestamp: t, duration: zeiten ? zeiten[n + 1] - t : den / num });
      await bild.add(s);
      s.close();
    }
    await tonWeiter(Infinity);
    await output.finalize();
    const l = document.createElement("a");
    l.href = URL.createObjectURL(new Blob([output.target.buffer]));
    l.download = name;
    l.click();
  };

  window.analysieren = async (datei, gedreht) => {
    const input = new M.Input({ source: new M.BlobSource(datei), formats: M.ALL_FORMATS });
    const v = await input.getPrimaryVideoTrack(), a = await input.getPrimaryAudioTrack();
    const c = new OffscreenCanvas(200, 24), g = c.getContext("2d", { willReadFrequently: true });
    const nummer = (s) => {
      if (gedreht) { g.save(); g.rotate(-Math.PI / 2); g.drawImage(s.toCanvasImageSource(), s.codedWidth * 0.88, 0, s.codedWidth * 0.12, s.codedHeight, -24, 0, 24, 200); g.restore(); }
      else g.drawImage(s.toCanvasImageSource(), 0, 0, s.codedWidth, s.codedHeight * 0.12, 0, 0, 200, 24);
      const d = g.getImageData(0, 12, 200, 1).data;
      let n = 0;
      for (let i = 0; i < BITS; i++) if (d[(i * 10 + 5) * 4 + 1] > 127) n |= 1 << i;
      return n;
    };
    const bilder = [];
    for await (const s of new M.VideoSampleSink(v).samples()) { bilder.push([nummer(s), s.timestamp, s.duration]); s.close(); }
    const schluessel = [], paketzeiten = [];
    for await (const p of new M.EncodedPacketSink(v).packets(undefined, undefined, { metadataOnly: true })) paketzeiten.push(p.timestamp);
    for await (const p of new M.EncodedPacketSink(v).packets()) if (p.type === "key") schluessel.push([p.timestamp, (await v.determinePacketType(p)) !== "delta"]);
    const aus = {
      paketzeiten: paketzeiten.sort((x, y) => x - y),
      schluessel: schluessel.sort((x, y) => x[0] - y[0]), behaelter: (await input.getFormat()).name, dateidauer: await input.getDurationFromMetadata(),
      codec: await v.getCodec(), breite: await v.getDisplayWidth(), hoehe: await v.getDisplayHeight(), dauer: await v.computeDuration(), bilder,
      pakete: (await v.computePacketStats()).packetCount, bitrate: (await v.computePacketStats()).averageBitrate, ton: null,
    };
    if (a) {
      const rate = await a.getSampleRate(), stuecke = [];
      for await (const s of new M.AudioSampleSink(a).samples()) { const f = new Float32Array(s.numberOfFrames); s.copyTo(f, { planeIndex: 0, format: "f32-planar" }); stuecke.push([Math.round(s.timestamp * s.sampleRate), f]); s.close(); }
      const ende = Math.max(...stuecke.map(([o, f]) => o + f.length)), pcm = new Float32Array(ende);
      for (const [o, f] of stuecke) for (let i = 0; i < f.length; i++) if (o + i >= 0) pcm[o + i] = f[i];
      const piep = [];
      for (let i = 0, letzter = -Infinity; i < ende; i++) {
        if (Math.abs(pcm[i]) < 0.3) continue;
        if (i - letzter > 0.02 * rate) {
          let nulldurchgaenge = 0, w = Math.round(0.05 * rate);
          for (let j = i + 1; j < i + w; j++) if (pcm[j] >= 0 !== pcm[j - 1] >= 0) nulldurchgaenge++;
          piep.push([i / rate, Math.round((nulldurchgaenge / 2 / 0.05 - 1000) / 50)]);
        }
        letzter = i;
      }
      aus.ton = { codec: await a.getCodec(), rate, kanaele: await a.getNumberOfChannels(), start: await a.getFirstTimestamp(), dauer: await a.computeDuration(), piep };
    }
    // Unabhängig davon: was das <video>-Element des Browsers sagt
    const el = document.createElement("video"), url = URL.createObjectURL(datei);
    el.src = url;
    await new Promise((r) => { el.onloadedmetadata = r; el.onerror = r; });
    aus.videoElement = el.duration;
    URL.revokeObjectURL(url);
    input.dispose();
    return aus;
  };
}

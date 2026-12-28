// Erzeugt alle Testvideos synthetisch nach tests/.tmp/fixtures (Aufruf: npm run testvideos). Vorhandene bleiben, solange
// sich dieses Skript und labor.mjs nicht ändern.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as M from "mediabunny";
import { TMP } from "./hilfen.mjs";
import { laborStarten } from "./labor.mjs";

export const FIXTURES = join(TMP, "fixtures");
const VLC = "C:/Program Files/VideoLAN/VLC/vlc.exe";
export const datei = (n) => join(FIXTURES, n);
const AAC48 = { codec: "aac", rate: 48000, kanaele: 2 }, AAC44 = { codec: "aac", rate: 44100, kanaele: 2 }, OPUS = { codec: "opus", rate: 48000, kanaele: 2 };

// Schwankende Bildrate: im Mittel 30 Bilder/s, jedes Bild kommt bis zu 12 ms zu früh oder zu spät, dazu eine Standpause
export const wechselnd = Array.from({ length: 241 }, (_, i) => i / 30 + (i ? 0.012 * Math.sin(i * 2.3) : 0) + (i > 120 ? 1.01 : 0));
export const VIDEOS = {
  "mp4-30.mp4": { num: 30, anzahl: 2100, ton: AAC48, gop: 4 },
  "mp4-2997.mp4": { num: 30000, den: 1001, anzahl: 2100, ton: AAC44 },
  "mp4-25-stumm.mp4": { num: 25, anzahl: 500 },
  "webm-2997.webm": { num: 30000, den: 1001, anzahl: 600, container: "webm", video: "vp9", ton: OPUS },
  "webm-30-stumm.webm": { num: 30, anzahl: 300, container: "webm", video: "vp8" },
  "mov-25-pcm.mov": { num: 25, anzahl: 300, container: "mov", ton: { codec: "pcm-s16", rate: 48000, kanaele: 1 } },
  "mov-25-32k.mov": { num: 25, anzahl: 250, container: "mov", ton: { codec: "pcm-s16", rate: 32000, kanaele: 1 } },
  // Schlüsselbild-Abstände 1, 2 und 5 s für das Speichern ohne Neuberechnung (2 s auch oben)
  "key1-25.mp4": { num: 25, anzahl: 500, ton: AAC48, gop: 1 },
  "key5-30.mp4": { num: 30, anzahl: 900, ton: AAC44, gop: 5 },
  "key1-2997-stumm.mp4": { num: 30000, den: 1001, anzahl: 600, gop: 1 },
  "key1-30.webm": { num: 30, anzahl: 600, container: "webm", video: "vp9", ton: OPUS, gop: 1 },
  "key2-25-stumm.webm": { num: 25, anzahl: 500, container: "webm", video: "vp8", gop: 2 },
  "key5-2997.webm": { num: 30000, den: 1001, anzahl: 900, container: "webm", video: "vp9", ton: OPUS, gop: 5 },
  // Näher an echten Aufnahmen: Handy (Rotation, 48 kHz mono, Ton beginnt später), Ton mit Vorlauf, zwei Tonspuren
  "handy.mp4": { num: 30, anzahl: 300, drehung: 90, ton: { codec: "aac", rate: 48000, kanaele: 1 }, tonAb: 0.35 },
  "ton-spaet.mp4": { num: 30000, den: 1001, anzahl: 300, ton: AAC44, tonAb: 1.6 },
  "ton-frueh.mp4": { num: 25, anzahl: 250, ton: AAC48, tonAb: -0.5 },
  "zwei-spuren.mov": { num: 30, anzahl: 300, container: "mov", ton: AAC48, vorspur: true },
  "schwankend.mp4": { num: 30, anzahl: 240, zeiten: wechselnd, ton: AAC48 },
  "hochkant.mp4": { num: 30, anzahl: 150, drehung: 90, ton: AAC48 },
  "hd-60s.mp4": { num: 30, anzahl: 1800, breite: 1920, hoehe: 1080, bitrate: 12_000_000, ton: AAC48, reich: true },
};

/** Dateien, die ein Browser nicht direkt erzeugt: fremdes Tonverfahren, beschädigter Ton, HE-AAC. */
async function tonSonderfaelle() {
  // Wie bei neuen iPhones: Die erste Tonspur ist räumlicher Ton („apac“), den Browser nicht lesen
  const fremd = (name, ziel) => { const b = readFileSync(datei(name)), i = b.indexOf("mp4a", b.indexOf("stsd", b.indexOf("smhd"))); b.write("apac", i, "latin1"); b.write("dapa", b.indexOf("esds", i), "latin1"); writeFileSync(datei(ziel), b); };
  fremd("zwei-spuren.mov", "zwei-spuren-iphone.mov");
  fremd("key1-25.mp4", "ton-fremd.mp4");
  /** Packt eine Datei neu und ändert dabei die Tonpakete */
  const umpacken = async (name, ziel, angaben, paket) => {
    const ein = new M.Input({ formats: M.ALL_FORMATS, source: new M.BufferSource(readFileSync(datei(name))) }), v = await ein.getPrimaryVideoTrack(), a = await ein.getPrimaryAudioTrack();
    const aus = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: "in-memory" }), target: new M.BufferTarget() }), qv = new M.EncodedVideoPacketSource("avc"), qa = new M.EncodedAudioPacketSource("aac");
    aus.addVideoTrack(qv); aus.addAudioTrack(qa);
    await aus.start();
    const mv = { decoderConfig: await v.getDecoderConfig() }, ma = { decoderConfig: { ...(await a.getDecoderConfig()), ...angaben } };
    await Promise.all([
      (async () => { for await (const p of new M.EncodedPacketSink(v).packets()) await qv.add(p, mv); qv.close(); })(),
      (async () => { for await (const p of new M.EncodedPacketSink(a).packets()) await qa.add(paket(p), ma); qa.close(); })(),
    ]);
    await aus.finalize();
    writeFileSync(datei(ziel), Buffer.from(aus.target.buffer));
  };
  await umpacken("key1-25.mp4", "ton-kaputt.mp4", {}, (p) => (p.timestamp > 3 ? p.clone({ data: new Uint8Array(p.data.length).fill(0xff) }) : p));
  // HE-AAC erzeugt hier kein Encoder. VLC liefert AAC mit 24 kHz; die Kennung „SBR, Ausgabe 48 kHz“ macht daraus einen
  // HE-AAC-Strom ohne Höhenanteil: Der Decoder nimmt den HE-AAC-Weg (halbe Kernrate, 2048 Samples je Paket).
  if (existsSync(VLC)) {
    spawnSync(VLC, ["-I", "dummy", datei("key5-30.mp4"), "--sout", "#transcode{acodec=mp4a,samplerate=24000,ab=96}:std{access=file,mux=mp4,dst=kern24.mp4}", "vlc://quit"], { cwd: FIXTURES, stdio: "ignore", timeout: 60_000 });
    await umpacken("kern24.mp4", "he-aac.mp4", { codec: "mp4a.40.5", description: Uint8Array.of(0x2b, 0x11, 0x88, 0x00) }, (p) => p);
    rmSync(datei("kern24.mp4"));
  }
}

export async function alleErzeugen() {
  mkdirSync(FIXTURES, { recursive: true });
  const stand = createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).update(readFileSync(new URL("./labor.mjs", import.meta.url)).toString().split("window.analysieren =")[0]).digest("hex");
  const merker = datei("stand.txt");
  if (!existsSync(merker) || readFileSync(merker, "utf8") !== stand) { rmSync(FIXTURES, { recursive: true, force: true }); mkdirSync(FIXTURES); }
  const fehlt = Object.keys(VIDEOS).filter((n) => !existsSync(datei(n)));
  if (fehlt.length) {
    const labor = await laborStarten();
    try { for (const n of fehlt) { const t = Date.now(); await labor.erzeugen(datei(n), { ...VIDEOS[n], name: n }); console.log(`✓ ${n} (${((Date.now() - t) / 1000).toFixed(1)} s)`); } }
    finally { await labor.schliessen(); }
  }
  // B-Bilder kann kein Browser erzeugen; ist VLC da (x264), kommen zwei Dateien damit dazu
  if (existsSync(VLC)) for (const [n, zusatz] of [["b-bilder.mp4", ""], ["b-bilder-offen.mp4", ",opengop"]]) {
    if (existsSync(datei(n))) continue;
    spawnSync(VLC, ["-I", "dummy", datei("mp4-30.mp4"), "--sout", `#transcode{vcodec=h264,venc=x264{keyint=60,min-keyint=60,scenecut=0,bframes=3,b-adapt=0,ref=3${zusatz}},vb=800,threads=4}:std{access=file,mux=mp4,dst=${n}}`, "vlc://quit"], { cwd: FIXTURES, stdio: "ignore", timeout: 60_000 });
    console.log(`✓ ${n} (VLC)`);
  }
  await tonSonderfaelle();
  // Fehlerformate
  const mp4 = readFileSync(datei("mp4-25-stumm.mp4"));
  writeFileSync(datei("kein-video.mp4"), "Das ist nur Text.\n".repeat(200));
  writeFileSync(datei("leer.mp4"), "");
  writeFileSync(datei("abgeschnitten.mp4"), mp4.subarray(0, 3000));
  const fremd = Buffer.from(mp4); // unbekanntes Bildverfahren
  for (let i = fremd.indexOf("avc1", 32); i > 0; i = fremd.indexOf("avc1", i + 4)) fremd.write("mp4v", i, "latin1");
  writeFileSync(datei("fremdes-verfahren.mp4"), fremd);
  const halb = Buffer.from(mp4); // Bilddaten ab der Mitte zerstört
  halb.fill(0x5a, Math.floor(halb.length * 0.5), Math.floor(halb.length * 0.9));
  writeFileSync(datei("beschaedigt.mp4"), halb);
  writeFileSync(merker, stand);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await alleErzeugen();

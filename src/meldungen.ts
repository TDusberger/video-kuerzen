// Fehler, deren Text direkt für die Nutzerin oder den Nutzer bestimmt ist (im Unterschied zu unerwarteten Fehlern).
export class Meldung extends Error {}
export class Abgebrochen extends Error {}

export const CODEC_NAMEN: Record<string, string> = {
  avc: "H.264", hevc: "H.265 (HEVC)", vp8: "VP8", vp9: "VP9", av1: "AV1", prores: "ProRes",
  aac: "AAC", opus: "Opus", mp3: "MP3", vorbis: "Vorbis", flac: "FLAC", ac3: "AC-3", eac3: "E-AC-3", dts: "DTS", truehd: "TrueHD",
};
export const codecName = (c: string | null, intern?: unknown): string =>
  c === null ? (typeof intern === "string" && /^[\w./-]{2,24}$/.test(intern) ? `„${intern}“` : "ein unbekanntes Verfahren") : c.startsWith("pcm") ? "PCM" : (CODEC_NAMEN[c] ?? c);

export function nichtDekodierbar(codec: string | null, intern: unknown): string {
  const name = codecName(codec, intern);
  const start = `Dieser Browser kann das Bild in dieser Datei nicht lesen: Es ist mit ${name} gespeichert. `;
  if (codec === "hevc")
    return start + "Das ist bei vielen iPhone- und neueren Android-Videos so. Was hilft: unter Windows Microsoft Edge oder Google Chrome verwenden und die „HEVC-Videoerweiterungen“ aus dem Microsoft Store installieren. Oder das Video vorher nach H.264 umwandeln, zum Beispiel mit VLC oder HandBrake. Neue iPhone-Aufnahmen entstehen in H.264, wenn unter Einstellungen → Kamera → Formate „Maximale Kompatibilität“ gewählt ist.";
  if (codec === "av1" || codec === "vp9" || codec === "vp8") return start + "Was hilft: die Datei in einem aktuellen Microsoft Edge oder Google Chrome öffnen.";
  return start + "Was hilft: das Video vorher nach H.264 (MP4) umwandeln, zum Beispiel mit VLC oder HandBrake.";
}

// Wohin das Ergebnis geschrieben wird: kleine Dateien in den Arbeitsspeicher, große in eine Zwischendatei im privaten
// Speicher des Browsers (OPFS). Die Zwischendatei wird wieder gelöscht, spätestens beim nächsten Öffnen der Seite.
import { BufferTarget, StreamTarget, type StreamTargetChunk, type Target } from "mediabunny";
import { Meldung } from "./meldungen.ts";

const MB = 2 ** 20;
/** Bis zu dieser geschätzten Größe bleibt das Ergebnis im Arbeitsspeicher. */
const IM_SPEICHER = 100 * MB;
/** Ohne Zwischendatei (z. B. privates Fenster) ist hier Schluss. */
const HOECHSTENS_IM_SPEICHER = 1000 * MB;
export const VORSILBE = "video-kuerzen-";

/** Nicht in der DOM-Typbibliothek, nur in der für Worker */
interface SyncZugriff { write(d: Uint8Array, o: { at: number }): number; flush(): void; close(): void }

export interface Ablage { target: Target; art: "speicher" | "datei"; datei(): Promise<Blob>; schliessen(): void; verwerfen(): Promise<void> }

const text = (bytes: number) => (bytes >= 1000 * MB ? `${(bytes / 2 ** 30).toLocaleString("de-DE", { maximumFractionDigits: 1 })} GB` : `${Math.ceil(bytes / MB)} MB`);

export async function ablageWaehlen(geschaetzt: number, name: string, typ = "video/mp4"): Promise<Ablage> {
  if (geschaetzt <= IM_SPEICHER) return imSpeicher(typ);
  let wurzel: FileSystemDirectoryHandle, griff: FileSystemFileHandle, zugriff: SyncZugriff;
  try {
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    if (quota && geschaetzt * 1.15 > quota - usage) throw new Meldung(`Das Ergebnis wird etwa ${text(geschaetzt)} groß, der Browser hat dafür nur ${text(Math.max(0, quota - usage))} frei. Schaffen Sie Platz auf dem Laufwerk oder wählen Sie eine kleinere Auflösung oder Qualität.`);
    wurzel = await navigator.storage.getDirectory();
    griff = await wurzel.getFileHandle(name, { create: true });
    zugriff = await (griff as unknown as { createSyncAccessHandle(): Promise<SyncZugriff> }).createSyncAccessHandle();
  } catch (e) {
    if (e instanceof Meldung) throw e;
    if (geschaetzt > HOECHSTENS_IM_SPEICHER) throw new Meldung(`Das Ergebnis wird etwa ${text(geschaetzt)} groß. Dieser Browser erlaubt hier keine Zwischendatei (zum Beispiel im privaten Fenster), und für den Arbeitsspeicher ist das zu viel. Öffnen Sie die Seite in einem normalen Fenster oder wählen Sie eine kleinere Auflösung oder Qualität.`);
    return imSpeicher(typ);
  }
  let offen = true;
  const schliessen = () => { if (offen) { offen = false; zugriff.close(); } };
  const strom = new WritableStream<StreamTargetChunk>({
    write(c) {
      let geschrieben = -1, grund: unknown;
      try { geschrieben = zugriff.write(c.data, { at: c.position }); } catch (e) { grund = e; }
      // Die Angabe von oben ist nur ungefähr: Browser bewilligen manchmal weniger, im privaten Fenster deutlich weniger
      if (geschrieben !== c.data.byteLength) throw grund && !/space|quota/i.test(String(grund)) ? grund : new Meldung(`Der Browser hat nicht genug Speicherplatz für das Ergebnis bewilligt (etwa ${text(geschaetzt)} nötig). Was hilft: die Seite in einem normalen statt privaten Fenster öffnen, Platz auf dem Laufwerk schaffen oder das Ergebnis in mehreren Teilen speichern.`);
    },
  });
  return {
    target: new StreamTarget(strom, { chunked: true, chunkSize: 8 * MB }), art: "datei", schliessen,
    async datei() { if (offen) zugriff.flush(); schliessen(); return griff.getFile(); },
    async verwerfen() { schliessen(); await wurzel.removeEntry(name).catch(() => { /* schon weg */ }); },
  };
}
function imSpeicher(typ: string): Ablage {
  const target = new BufferTarget();
  return {
    target, art: "speicher", schliessen() { /* nichts offen */ },
    async datei() { return new Blob([target.buffer!], { type: typ }); },
    async verwerfen() { /* gibt der Browser selbst frei */ },
  };
}

/** Löscht Zwischendateien, die kein offenes Fenster mehr benutzt (jedes Fenster hält eine Sperre mit seinem Namen). */
export async function aufraeumen(): Promise<void> {
  try {
    const wurzel = await navigator.storage.getDirectory();
    const gehalten = new Set((await navigator.locks.query()).held?.map((l) => l.name));
    for await (const name of (wurzel as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (!name.startsWith(VORSILBE)) continue;
      const fenster = name.slice(0, name.lastIndexOf("."));
      if (!gehalten.has(fenster)) await wurzel.removeEntry(name).catch(() => { /* wird gerade benutzt */ });
    }
  } catch { /* kein privater Speicher: nichts zu tun */ }
}

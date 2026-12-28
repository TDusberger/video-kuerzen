// Verbindung zu einem Worker: Aufrufe mit Antwort, dazu Ereignisse ohne Anfrage.
import type { Aufgaben } from "./arbeiter.ts";

export class Fehler extends Error {
  readonly art: "meldung" | "abgebrochen" | "unerwartet";
  constructor(art: Fehler["art"], text: string) { super(text); this.art = art; }
}
export type Ereignis = { ereignis: string } & Record<string, unknown>;

export class Helfer {
  private readonly worker: Worker;
  private readonly offen = new Map<number, { gut: (w: never) => void; schlecht: (e: Error) => void }>();
  private nr = 0;
  constructor(ereignis: (e: Ereignis) => void) {
    this.worker = new Worker(new URL("./arbeiter.ts", import.meta.url), { type: "module" });
    this.worker.addEventListener("message", (ev: MessageEvent) => {
      const d = ev.data;
      if (d.ereignis) return ereignis(d);
      const p = this.offen.get(d.id);
      this.offen.delete(d.id);
      if (d.fehler) p?.schlecht(new Fehler(d.fehler.art, d.fehler.text));
      else p?.gut(d.wert as never);
    });
    this.worker.addEventListener("error", (ev) => this.alleAblehnen(new Fehler("unerwartet", ev.message || "Der Rechenteil der Seite ist ausgefallen.")));
  }
  ruf<K extends keyof Aufgaben>(art: K, ...daten: Parameters<Aufgaben[K]>): Promise<Awaited<ReturnType<Aufgaben[K]>>> {
    const id = ++this.nr;
    return new Promise((gut, schlecht) => {
      this.offen.set(id, { gut: gut as never, schlecht });
      this.worker.postMessage({ id, art, daten: daten[0] });
    });
  }
  /** Beendet den Worker sofort; offene Aufrufe gelten als abgebrochen. */
  beenden(): void { this.worker.terminate(); this.alleAblehnen(new Fehler("abgebrochen", "")); }
  private alleAblehnen(e: Error): void { for (const p of this.offen.values()) p.schlecht(e); this.offen.clear(); }
}

// Wiedergabe auf der Seite: spielt den vom Worker gelieferten Ton und gibt mit der Tonuhr den Takt für die Bilder vor.
import type { Ereignis, Helfer } from "./helfer.ts";
import type { Bereich } from "./schnitt.ts";

const GERAET = "Der Browser gibt keinen Ton aus, die Vorschau läuft stumm. Bitte prüfen Sie, ob unter Windows ein Tonausgabegerät gewählt ist, und klicken Sie noch einmal auf „Abspielen“.";

export class Abspieler {
  private readonly helfer: Helfer;
  private readonly rate: number | null;
  private readonly beendet: () => void;
  /** Meldet, wenn kein Ton ausgegeben werden kann; leer = alles in Ordnung */
  private readonly tonproblem: (text: string) => void;
  private ctx: AudioContext | null = null;
  private quellen = new Set<AudioBufferSourceNode>();
  private wartend: Ereignis[] = [];
  private start: number | null = null;
  private takt = 0;
  nr = 0;
  laeuft = false;

  constructor(helfer: Helfer, tonrate: number | null, beendet: () => void, tonproblem: (text: string) => void) { this.helfer = helfer; this.rate = tonrate; this.beendet = beendet; this.tonproblem = tonproblem; }
  /** Zustand der Tonausgabe für die Diagnose; null = noch nicht benutzt */
  get ausgabe(): string | null { return this.ctx && (this.ctx.state === "running" ? `aktiv, ${(this.ctx.sampleRate / 1000).toLocaleString("de-DE")} kHz` : `nicht aktiv (${this.ctx.state})`); }

  async spielen(bereiche: Bereich[]): Promise<void> {
    this.anhalten();
    this.laeuft = true;
    const nr = ++this.nr;
    if (this.rate) {
      // Tonausgabe mit der Rate des Videos: dann wird zwischen den Stücken nichts umgerechnet und nichts knackt
      // Muss im Klick selbst angelegt und fortgesetzt werden, sonst hält der Browser die Ausgabe an
      try { this.ctx ??= this.anlegen(this.rate); } catch { /* unten gemeldet */ }
      // Tongeräte (Bluetooth, USB) brauchen zum Aufwachen manchmal länger
      if (this.ctx && this.ctx.state !== "running") await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 4000))]).catch(() => { /* unten gemeldet */ });
      if (nr !== this.nr || !this.laeuft) return;
      this.tonproblem(this.hoerbar() ? "" : GERAET);
    }
    void this.helfer.ruf("abspielen", { bereiche, nr });
  }
  private hoerbar(): boolean { return this.ctx?.state === "running"; }
  private anlegen(rate: number): AudioContext {
    const c = new AudioContext({ sampleRate: rate, latencyHint: "playback" });
    // Gerät abgezogen oder vom System angehalten
    c.addEventListener("statechange", () => {
      if (!this.laeuft || c !== this.ctx || c.state === "running") return;
      void c.resume().catch(() => { /* unten gemeldet */ });
      setTimeout(() => { if (this.laeuft && c === this.ctx && c.state !== "running") this.tonproblem(GERAET); }, 1000);
    });
    c.addEventListener("error", () => this.tonproblem(GERAET));
    return c;
  }
  anhalten(): void {
    if (this.laeuft) void this.helfer.ruf("anhalten");
    this.laeuft = false;
    this.start = null;
    this.wartend = [];
    clearInterval(this.takt);
    for (const q of this.quellen) q.stop();
    this.quellen.clear();
  }
  /** Ereignisse des Workers; gibt false zurück, wenn sie zu einer früheren Wiedergabe gehören. */
  ereignis(e: Ereignis): boolean {
    if (e.nr !== this.nr || !this.laeuft) return false;
    if (e.ereignis === "ton") { if (this.start === null) this.wartend.push(e); else this.planen(e); }
    if (e.ereignis === "bereit") {
      const ctx = this.ctx?.state === "running" ? this.ctx : null;
      this.start = ctx ? ctx.currentTime + 0.08 : performance.now() / 1000 + 0.02;
      this.wartend.forEach((t) => this.planen(t));
      this.wartend = [];
      const melden = () => {
        const bisStart = ctx ? this.start! - ctx.currentTime + (ctx.outputLatency || 0) : this.start! - performance.now() / 1000;
        void this.helfer.ruf("uhr", { start: performance.timeOrigin + performance.now() + bisStart * 1000 });
      };
      melden();
      // Tonuhr und Systemuhr laufen nicht ganz gleich: regelmäßig nachstellen
      if (ctx) this.takt = window.setInterval(melden, 2000);
    }
    if (e.ereignis === "tonfehler") this.tonproblem(`Ab hier läuft die Vorschau ohne Ton. ${e.text as string}`);
    if (e.ereignis === "ende") { this.anhalten(); this.beendet(); }
    return true;
  }
  private planen(e: Ereignis): void {
    const ctx = this.ctx, kanaele = e.kanaele as Float32Array<ArrayBuffer>[];
    if (!ctx || ctx.state !== "running") return;
    const puffer = ctx.createBuffer(kanaele.length, kanaele[0].length, e.rate as number);
    kanaele.forEach((k, i) => puffer.copyToChannel(k, i));
    const q = ctx.createBufferSource(), wann = this.start! + (e.ab as number), spaet = Math.max(0, ctx.currentTime - wann);
    if (spaet >= puffer.duration) return;
    q.buffer = puffer;
    q.connect(ctx.destination);
    q.addEventListener("ended", () => { q.disconnect(); this.quellen.delete(q); });
    this.quellen.add(q);
    q.start(Math.max(wann, ctx.currentTime), spaet);
  }
  schliessen(): void { this.anhalten(); void this.ctx?.close(); this.ctx = null; }
}

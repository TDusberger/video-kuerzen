// Zeitleiste: Lineal, Vorschaubilder, Hüllkurve, weggeschnittene Teile und Griffe. Gezeichnet wird nur der sichtbare
// Ausschnitt; die Griffe sind Regler (role="slider") und mit den Pfeiltasten bedienbar.
import { $, el } from "./dom.ts";
import { behalten, bildJeSekunde, sekunden, zeitText, type Raster, type Stand } from "./schnitt.ts";
import { alsBereiche, type Schnellplan } from "./schnell.ts";
import { HUELLE_JE_S } from "./ton.ts";

export type Griff = { art: "anfang" | "ende" | "kopf" } | { art: "von" | "bis"; id: number };
export interface Rueckruf {
  /** neu = Beginn einer Bewegung (eigener Schritt für „Rückgängig“) */
  bewegt(g: Griff, n: number, neu: boolean): void;
  minis(nummern: number[], schritt: number, hoehe: number): void;
}

const RAND = 18, LINEAL = 22, BILDER = 54, WELLE = 46, LUECKE = 4, PX_JE_BILD = 14, HOECHSTBREITE = 8_000_000;
export const MINI_HOEHE = 96;

export class Zeitleiste {
  private readonly rahmen = $("zlRahmen");
  private readonly inhalt = $("zlInhalt");
  private readonly flaeche = $<HTMLCanvasElement>("zlBild");
  private readonly regler = $<HTMLInputElement>("zlZoom");
  private readonly rueckruf: Rueckruf;
  private raster!: Raster;
  private seitenverhaeltnis = 16 / 9;
  private stand!: Stand;
  private kopf = 0;
  private marke: number | null = null;
  /** Lage der Schlüsselbilder im Raster */
  private keys = new Float64Array(0);
  private plan: Schnellplan | null = null;
  private zoom = 1;
  private minis = new Map<number, ImageBitmap>();
  /** Bestellte, noch nicht gelieferte Vorschaubilder */
  private unterwegs = new Set<number>();
  private huelle = new Uint8Array(0);
  private mitTon = false;
  private griffe = new Map<string, HTMLElement>();
  private wegfelder: HTMLElement[] = [];
  private zeichnetGleich = false;
  private miniUhr = 0;

  constructor(rueckruf: Rueckruf) {
    this.rueckruf = rueckruf;
    this.rahmen.addEventListener("scroll", () => this.zeichnen());
    new ResizeObserver(() => { if (this.raster) this.anordnen(); }).observe(this.rahmen);
    this.regler.addEventListener("input", () => this.zoomen(this.maxZoom() ** (Number(this.regler.value) / 100)));
    $("zlKleiner").addEventListener("click", () => this.zoomen(this.zoom / 1.6));
    $("zlGroesser").addEventListener("click", () => this.zoomen(this.zoom * 1.6));
    $("zlAlles").addEventListener("click", () => this.zoomen(1));
    this.rahmen.addEventListener("wheel", (ev) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      this.zoomen(this.zoom * Math.exp(-ev.deltaY / 300), ev.clientX - this.rahmen.getBoundingClientRect().left);
    }, { passive: false });
    // Maus und Stift ziehen den Abspielkopf; mit dem Finger wird gescrollt, Tippen setzt ihn
    this.inhalt.addEventListener("pointerdown", (ev) => {
      if (ev.target !== this.flaeche && !(ev.target as Element).classList.contains("zl-weg") || ev.button !== 0 || ev.pointerType === "touch") return;
      ev.preventDefault();
      this.griffe.get("kopf")!.focus({ preventScroll: true });
      this.ziehen({ art: "kopf" }, this.inhalt, ev);
      this.rueckruf.bewegt({ art: "kopf" }, this.bildBei(ev.clientX), true);
    });
    this.inhalt.addEventListener("click", (ev) => {
      if ((ev as PointerEvent).pointerType === "touch" && !(ev.target as Element).closest(".zl-griff")) this.rueckruf.bewegt({ art: "kopf" }, this.bildBei(ev.clientX), true);
    });
  }

  laden(raster: Raster, breite: number, hoehe: number, mitTon: boolean, keys: Float64Array): void {
    this.raster = raster; this.keys = Float64Array.from(keys); this.plan = null;
    this.seitenverhaeltnis = Math.min(4, Math.max(0.3, breite / hoehe));
    this.zoom = 1; this.kopf = 0; this.marke = null; this.unterwegs.clear(); clearTimeout(this.miniUhr); this.mitTon = mitTon;
    for (const b of this.minis.values()) b.close();
    this.minis.clear();
    this.huelle = new Uint8Array(mitTon ? Math.ceil(sekunden(raster, raster.anzahl) * HUELLE_JE_S) : 0);
    this.griffe.forEach((g) => g.remove());
    this.griffe.clear();
    this.wegfelder.forEach((w) => w.remove());
    this.wegfelder = [];
    this.rahmen.scrollLeft = 0;
  }
  /** plan = Speichern ohne Neuberechnung ist gewählt: zeigt, was dabei tatsächlich im Ergebnis landet */
  zeigen(stand: Stand, kopf: number, marke: number | null, plan: Schnellplan | null): void {
    this.plan = plan; this.stand = stand; this.kopf = kopf; this.marke = marke;
    this.anordnen();
  }
  miniDa(n: number, b: ImageBitmap): void {
    this.minis.get(n)?.close();
    this.minis.delete(n);
    this.minis.set(n, b);
    this.unterwegs.delete(n);
    if (this.minis.size > 500) { const [alt, bild] = this.minis.entries().next().value!; bild.close(); this.minis.delete(alt); }
    this.zeichnen();
  }
  huelleDa(ab: number, werte: Uint8Array): void { this.huelle.set(werte.subarray(0, Math.max(0, this.huelle.length - ab)), ab); this.zeichnen(); }

  // ---------- Maße ----------
  private get sicht(): number { return this.rahmen.clientWidth; }
  private maxZoom(): number {
    const eins = Math.max(1, this.sicht - 2 * RAND);
    return Math.max(1, Math.min(HOECHSTBREITE, this.raster.anzahl * PX_JE_BILD) / eins);
  }
  /** Breite aller Bilder in px */
  private get spur(): number { return Math.max(1, this.sicht - 2 * RAND) * this.zoom; }
  private x(n: number): number { return RAND + (n / this.raster.anzahl) * this.spur; }
  private grenzeBei(clientX: number): number { return ((clientX - this.inhalt.getBoundingClientRect().left - RAND) / this.spur) * this.raster.anzahl; }
  private bildBei(clientX: number): number { return Math.min(this.raster.anzahl - 1, Math.max(0, Math.floor(this.grenzeBei(clientX)))); }

  zoomen(z: number, bezug?: number): void {
    const vorher = this.rahmen.scrollLeft, kopfX = this.x(this.kopf) - vorher;
    const fest = bezug ?? (kopfX >= 0 && kopfX <= this.sicht ? kopfX : this.sicht / 2);
    const anteil = (vorher + fest - RAND) / this.spur;
    this.zoom = Math.min(this.maxZoom(), Math.max(1, z));
    this.anordnen();
    this.rahmen.scrollLeft = anteil * this.spur + RAND - fest;
  }
  /** Hält den Abspielkopf im Blick (Wiedergabe, Sprünge). */
  kopfInSicht(): void {
    const x = this.x(this.kopf) - this.rahmen.scrollLeft;
    if (x < 8 || x > this.sicht - 8) this.rahmen.scrollLeft += x - (x < 8 ? this.sicht * 0.8 : this.sicht * 0.15);
  }

  private anordnen(): void {
    if (!this.stand || !this.sicht) return;
    const r = this.raster, st = this.stand;
    this.zoom = Math.min(this.zoom, this.maxZoom());
    this.inhalt.style.width = `${this.spur + 2 * RAND}px`;
    this.regler.value = String(this.maxZoom() > 1 ? Math.round((100 * Math.log(this.zoom)) / Math.log(this.maxZoom())) : 0);
    this.regler.setAttribute("aria-valuetext", `${this.zoom.toLocaleString("de-DE", { maximumFractionDigits: 1 })}-fach`);

    // Weggeschnittene Teile
    const weg: [number, number, string][] = [];
    let pos = 0;
    for (const [von, bis] of [...(this.plan ? alsBereiche(this.plan) : behalten(st)), [r.anzahl, r.anzahl] as const]) { if (von > pos) weg.push([pos, von, ""]); pos = bis; }
    for (const a of this.plan?.abschnitte ?? []) if (a.wunsch > a.start) weg.push([Math.max(0, a.start), a.wunsch, " zl-weg--dazu"]);
    if (this.marke !== null) weg.push([Math.min(this.marke, this.kopf), Math.max(this.marke, this.kopf) + 1, " zl-weg--marke"]);
    while (this.wegfelder.length < weg.length) { const w = el("div", { class: "zl-weg" }); this.wegfelder.push(w); this.flaeche.after(w); }
    this.wegfelder.forEach((w, i) => {
      w.hidden = i >= weg.length;
      if (w.hidden) return;
      w.className = "zl-weg" + weg[i][2];
      w.style.left = `${this.x(weg[i][0])}px`;
      w.style.width = `${this.x(weg[i][1]) - this.x(weg[i][0])}px`;
    });

    // Griffe
    const soll = new Set<string>(["anfang", "ende", "kopf"]);
    this.griff("anfang", { art: "anfang" }, "Anfang", st.anfang, 0, r.anzahl - 1);
    st.schnitte.forEach((s, i) => {
      for (const art of ["von", "bis"] as const) {
        soll.add(art + s.id);
        this.griff(art + s.id, { art, id: s.id }, `Schnitt ${i + 1}, ${art}`, s[art], 0, r.anzahl);
      }
    });
    this.griff("ende", { art: "ende" }, "Ende", st.ende, 1, r.anzahl);
    this.griff("kopf", { art: "kopf" }, "Abspielposition", this.kopf, 0, r.anzahl - 1);
    for (const [k, g] of this.griffe) if (!soll.has(k)) { g.remove(); this.griffe.delete(k); }
    this.zeichnen();
  }

  private griff(schluessel: string, g: Griff, name: string, n: number, min: number, max: number): void {
    let e = this.griffe.get(schluessel);
    if (!e) {
      e = el("div", { class: `zl-griff zl-griff--${g.art}`, role: "slider", tabindex: 0, "data-griff": schluessel });
      const griff = e;
      griff.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        griff.focus({ preventScroll: true });
        this.ziehen(g, griff, ev);
      });
      griff.addEventListener("keydown", (ev) => {
        const s = bildJeSekunde(this.raster), jetzt = Number(griff.getAttribute("aria-valuenow"));
        const ziel: Record<string, number> = {
          ArrowLeft: jetzt - (ev.shiftKey ? s : 1), ArrowDown: jetzt - (ev.shiftKey ? s : 1), ArrowRight: jetzt + (ev.shiftKey ? s : 1), ArrowUp: jetzt + (ev.shiftKey ? s : 1),
          PageDown: jetzt - 10 * s, PageUp: jetzt + 10 * s, Home: Number(griff.getAttribute("aria-valuemin")), End: Number(griff.getAttribute("aria-valuemax")),
        };
        if (!(ev.key in ziel) || ev.ctrlKey || ev.altKey || ev.metaKey) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.rueckruf.bewegt(g, Math.min(Number(griff.getAttribute("aria-valuemax")), Math.max(Number(griff.getAttribute("aria-valuemin")), ziel[ev.key])), !ev.repeat);
      });
      this.griffe.set(schluessel, e);
    }
    // Reihenfolge im Dokument = Reihenfolge für die Tabulatortaste
    if (!e.isConnected) { const kopf = this.griffe.get("kopf"), ende = this.griffe.get("ende"); this.inhalt.insertBefore(e, g.art === "von" || g.art === "bis" ? (ende ?? null) : g.art === "ende" ? (kopf ?? null) : null); }
    e.style.left = `${g.art === "kopf" ? this.x(n + 0.5) : this.x(n)}px`;
    const werte = { "aria-label": name, "aria-valuemin": min, "aria-valuemax": max, "aria-valuenow": n, "aria-valuetext": zeitText(sekunden(this.raster, n)) };
    for (const [k, w] of Object.entries(werte)) if (e.getAttribute(k) !== String(w)) e.setAttribute(k, String(w));
  }

  private ziehen(g: Griff, an: HTMLElement, start: PointerEvent): void {
    let neu = true, x = start.clientX;
    an.setPointerCapture(start.pointerId);
    this.inhalt.classList.add("zieht");
    const setzen = () => { this.rueckruf.bewegt(g, g.art === "kopf" ? this.bildBei(x) : Math.round(this.grenzeBei(x)), neu); neu = false; };
    const zug = (ev: PointerEvent) => { if (ev.pointerId === start.pointerId && ev.clientX !== x) { x = ev.clientX; setzen(); } };
    // Am Rand weiterscrollen
    const uhr = window.setInterval(() => {
      const f = this.rahmen.getBoundingClientRect(), d = x < f.left + 24 ? x - f.left - 24 : x > f.right - 24 ? x - f.right + 24 : 0;
      if (!d || this.zoom === 1) return;
      const vorher = this.rahmen.scrollLeft;
      this.rahmen.scrollLeft += Math.max(-40, Math.min(40, d));
      if (this.rahmen.scrollLeft !== vorher) setzen();
    }, 30);
    const ende = (ev: PointerEvent) => {
      if (ev.pointerId !== start.pointerId) return;
      clearInterval(uhr);
      this.inhalt.classList.remove("zieht");
      an.removeEventListener("pointermove", zug);
      an.removeEventListener("pointerup", ende);
      an.removeEventListener("pointercancel", ende);
    };
    an.addEventListener("pointermove", zug);
    an.addEventListener("pointerup", ende);
    an.addEventListener("pointercancel", ende);
  }

  // ---------- Zeichnen ----------
  private zeichnen(): void {
    if (this.zeichnetGleich) return;
    this.zeichnetGleich = true;
    requestAnimationFrame(() => { this.zeichnetGleich = false; this.malen(); });
  }
  private malen(): void {
    const b = this.sicht, h = LINEAL + BILDER + LUECKE + WELLE, dpr = Math.min(2, devicePixelRatio || 1), c = this.flaeche, g = c.getContext("2d")!;
    if (!b || !this.stand) return;
    if (c.width !== Math.round(b * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(b * dpr); c.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, b, h);
    const links = this.rahmen.scrollLeft, r = this.raster, dauer = sekunden(r, r.anzahl), pxJeS = this.spur / dauer;
    const von = Math.max(0, RAND - links), bis = Math.min(b, RAND + this.spur - links);

    // Lineal
    const schritte = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600], schritt = schritte.find((s) => s * pxJeS >= 76) ?? 7200;
    g.font = '500 11px "Inter", sans-serif';
    g.fillStyle = "#394150";
    g.strokeStyle = "#9aa8bb";
    g.lineWidth = 1;
    g.beginPath();
    for (let i = Math.max(0, Math.floor((links - RAND) / pxJeS / schritt)); ; i++) {
      const x = RAND + i * schritt * pxJeS - links;
      if (x > bis + 1 || i * schritt > dauer) break;
      g.moveTo(Math.round(x) + 0.5, LINEAL - 6);
      g.lineTo(Math.round(x) + 0.5, LINEAL);
      const text = schritt < 1 ? zeitText(i * schritt).slice(0, -2) : zeitText(i * schritt).slice(0, -4), tb = g.measureText(text).width;
      if (x - tb / 2 >= 0 && x + tb / 2 < b && x + tb / 2 < bis + RAND) g.fillText(text, x - tb / 2, 12);
    }
    g.stroke();

    // Schlüsselbilder: kleine Dreiecke am unteren Rand des Lineals; liegen sie zu dicht, nur so viele, wie erkennbar sind
    g.fillStyle = "#8a5300";
    let frei = -Infinity;
    const jeBild = this.spur / r.anzahl;
    for (const k of this.keys) {
      const x = RAND + Math.max(0, k) * jeBild - links;
      if (x < von - 5 || x < frei) continue;
      if (x > bis + 5) break;
      frei = x + 7;
      g.beginPath();
      g.moveTo(x - 3.5, LINEAL - 5); g.lineTo(x + 3.5, LINEAL - 5); g.lineTo(x, LINEAL);
      g.fill();
    }

    // Vorschaubilder
    g.save();
    g.beginPath();
    g.rect(von, LINEAL, bis - von, h - LINEAL);
    g.clip();
    g.fillStyle = "#d5deea";
    g.fillRect(von, LINEAL, bis - von, BILDER);
    const kachel = BILDER * this.seitenverhaeltnis, nummer = (j: number) => Math.min(r.anzahl - 1, Math.floor(((j * kachel) / this.spur) * r.anzahl));
    const erste = Math.max(0, Math.floor((links - RAND) / kachel)), letzte = Math.min(Math.ceil(this.spur / kachel) - 1, Math.floor((links + b - RAND) / kachel));
    const fehlt: number[] = [], bekannt = [...this.minis.keys()];
    for (let j = erste; j <= letzte; j++) {
      const n = nummer(j);
      let bild = this.minis.get(n);
      if (!bild) {
        fehlt.push(n);
        const nah = bekannt.reduce((a, k) => (Math.abs(k - n) < Math.abs(a - n) ? k : a), Infinity);
        if (Number.isFinite(nah)) bild = this.minis.get(nah);
      }
      if (bild) g.drawImage(bild, RAND + j * kachel - links, LINEAL, kachel, BILDER);
    }
    this.minisAnfordern([...new Set(fehlt)], (kachel / this.spur) * dauer);

    // Hüllkurve
    const oben = LINEAL + BILDER + LUECKE, mitte = oben + WELLE / 2;
    g.fillStyle = "#e8edf3";
    g.fillRect(von, oben, bis - von, WELLE);
    if (this.mitTon) {
      g.fillStyle = "#2a4b77";
      const jePx = HUELLE_JE_S / pxJeS;
      for (let x = Math.floor(von); x < bis; x++) {
        const a = Math.max(0, Math.floor((x + links - RAND) * jePx)), e = Math.min(this.huelle.length, Math.max(a + 1, Math.floor((x + 1 + links - RAND) * jePx)));
        let w = 0;
        for (let i = a; i < e; i++) if (this.huelle[i] > w) w = this.huelle[i];
        const hoehe = Math.max(1, (w / 255) * (WELLE - 4));
        g.fillRect(x, mitte - hoehe / 2, 1, hoehe);
      }
    } else {
      g.fillStyle = "#394150";
      g.fillText("Ohne Ton", Math.max(von, 0) + 10, mitte + 4);
    }
    g.restore();
  }
  private minisAnfordern(nummern: number[], schritt: number): void {
    if (nummern.every((n) => this.unterwegs.has(n))) return;
    clearTimeout(this.miniUhr);
    this.miniUhr = window.setTimeout(() => { this.unterwegs = new Set(nummern); this.rueckruf.minis(nummern, schritt, MINI_HOEHE); }, 120);
  }
}

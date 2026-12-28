// Ablauf der Seite: öffnen, schneiden, Ziellänge, speichern. Gerechnet wird in Workern (arbeiter.ts), die Schnittlogik
// steht in schnitt.ts.
import { Abspieler } from "./abspieler.ts";
import type { Info, Tonspur, Vorab } from "./quelle.ts";
import { $, el } from "./dom.ts";
import { kopfStarten } from "./gemeinsam/kopf/kopf-verhalten.ts";
import { Fehler, Helfer, type Ereignis } from "./helfer.ts";
import * as S from "./schnitt.ts";
import { ausgabemasse, bitrateSchaetzen, dateiname, groesseSchaetzen, groesseText } from "./optionen.ts";
import { alsBereiche, keyLagen, schnellPlan, type Schnellplan } from "./schnell.ts";
import { Zeitleiste, type Griff } from "./zeitleiste.ts";

// ---------- Zustand ----------
interface Offen { datei: File; info: Info; vorab: Vorab; vorschau: Helfer; leiste: Helfer; abspieler: Abspieler; keys: Float64Array }
let offen: Offen | null = null;
let ladend: Helfer[] = [];
let ladeNr = 0;
let stand: S.Stand = S.neuerStand(1);
let kopf = 0;
let marke: number | null = null;
let verlauf: S.Stand[] = [], zukunft: S.Stand[] = [];
let gesichert: S.Stand | null = null;
let kannSpeichern = { h264: true, h264Klein: true, aac: true };

/** Kennung dieses Fensters; die Sperre zeigt anderen Fenstern, dass seine Zwischendatei noch gebraucht wird. */
const FENSTER = `video-kuerzen-${crypto.randomUUID()}`;
void navigator.locks?.request(FENSTER, () => new Promise(() => { /* bis das Fenster schließt */ }));

const zeit = (n: number): string => S.zeitText(S.sekunden(offen!.info.raster, n));
const geaendert = (): boolean => !!offen && (stand.anfang > 0 || stand.ende < offen.info.raster.anzahl || stand.schnitte.length > 0) && !gleich(stand, gesichert);
const gleich = (a: S.Stand, b: S.Stand | null): boolean => !!b && JSON.stringify(S.behalten(a)) === JSON.stringify(S.behalten(b));
const fehlertext = (e: unknown): string => (e instanceof Fehler && e.art === "meldung" ? e.message : `Das hat leider nicht geklappt. Technische Angabe: ${e instanceof Error ? e.message : String(e)}`);

function melden(text: string): void { const m = $("meldung"); m.textContent = text; m.hidden = !text; }
function ansagen(text: string): void { $("ansage").textContent = text; }

// ---------- Zeitleiste ----------
const leiste = new Zeitleiste({
  bewegt(g: Griff, n: number, neu: boolean) {
    if (!offen) return;
    const r = offen.info.raster;
    if (g.art === "kopf") return springen(n);
    if (g.art === "anfang") { uebernehmen(S.anfangSetzen(r, stand, n), neu); springen(stand.anfang); }
    else if (g.art === "ende") { uebernehmen(S.endeSetzen(r, stand, n), neu); springen(stand.ende - 1); }
    else if ("id" in g) {
      uebernehmen(S.schnittAendern(r, stand, g.id, g.art, n), neu);
      const s = stand.schnitte.find((x) => x.id === g.id);
      // Gezeigt wird das Bild, das direkt neben der Schnittkante stehen bleibt
      if (s) springen(g.art === "von" ? Math.max(0, s.von - 1) : Math.min(r.anzahl - 1, s.bis));
    }
  },
  minis(nummern, schritt, hoehe) { void offen?.leiste.ruf("minis", { nummern, schritt, hoehe }).catch(() => { /* Zeitleiste bleibt ohne diese Bilder */ }); },
});

// ---------- Öffnen ----------
async function oeffnen(datei: File): Promise<void> {
  if (geaendert() && !(await fragen("Ihre Schnitte sind noch nicht gespeichert. Trotzdem ein anderes Video öffnen?", "Anderes Video öffnen", "Abbrechen"))) return;
  const nr = ++ladeNr;
  schliessen();
  melden("");
  const laden = $("laden");
  laden.hidden = false;
  laden.textContent = `„${datei.name}“ wird gelesen…`;
  let vorschauEreignis: (e: Ereignis) => void = () => { /* noch nicht bereit */ };
  const vorschau = new Helfer((e) => {
    if (e.ereignis === "zaehlen") { if (nr === ladeNr) laden.textContent = `„${datei.name}“ wird gelesen… ${Math.round((e.anteil as number) * 100)} %`; } else vorschauEreignis(e);
  });
  const zeitleiste = new Helfer((e) => {
    if (nr !== ladeNr) return;
    if (e.ereignis === "mini") leiste.miniDa(e.n as number, e.bild as ImageBitmap);
    if (e.ereignis === "huelle") leiste.huelleDa(e.ab as number, e.werte as Uint8Array);
  });
  ladend = [vorschau, zeitleiste];
  try {
    const { info, vorab } = await vorschau.ruf("oeffnen", { datei });
    if (nr !== ladeNr || !info || !vorab) return;
    const f = Math.min(1, 1280 / Math.max(info.breite, info.hoehe)), flaeche = $<HTMLCanvasElement>("vorschau");
    [flaeche.width, flaeche.height] = [Math.max(2, Math.round(info.breite * f)), Math.max(2, Math.round(info.hoehe * f))];
    await vorschau.ruf("vorschau", { breite: flaeche.width, hoehe: flaeche.height });
    await zeitleiste.ruf("oeffnen", { datei, vorab });
    kannSpeichern = await vorschau.ruf("faehigkeiten", { breite: info.breite & ~1, hoehe: info.hoehe & ~1, rate: info.raster.num / info.raster.den, ton: vorab.ton });
    if (nr !== ladeNr) return;
    const abspieler = new Abspieler(vorschau, vorab.ton?.rate ?? null, () => abspielstand(), (text) => { $("tonproblem").textContent = text; $("tonproblem").hidden = !text; tonausgabeZeigen(); });
    offen = { datei, info, vorab, vorschau, leiste: zeitleiste, abspieler, keys: keyLagen(vorab.keys, info.raster) };
    vorschauEreignis = (e) => {
      if (e.ereignis === "bild") {
        if (e.nr !== undefined && (e.nr !== abspieler.nr || !abspieler.laeuft)) return (e.bild as ImageBitmap).close();
        flaeche.getContext("2d")!.drawImage(e.bild as ImageBitmap, 0, 0);
        flaeche.dataset.bild = String(e.n);
        (e.bild as ImageBitmap).close();
        if (e.nr !== undefined) { kopf = e.n as number; stelleZeigen(); leiste.kopfInSicht(); }
      } else if (e.ereignis === "bildfehler") {
        abspieler.anhalten(); abspielstand();
        melden("An dieser Stelle lässt sich kein Bild lesen. Die Datei ist dort vermutlich beschädigt.");
      } else abspieler.ereignis(e);
    };
    stand = S.neuerStand(info.raster.anzahl);
    gesichert = null;
    zielFeld.value = "";
    kopf = 0; marke = null; verlauf = []; zukunft = [];
    leiste.laden(info.raster, info.breite, info.hoehe, !!vorab.ton, offen.keys);
    document.body.classList.add("offen");
    $("schneiden").hidden = false;
    dateiinfoZeigen(datei, info);
    optionenFuellen(info);
    ansagen("");
    zeigen();
    springen(0);
    const geladenHier = offen;
    void (vorab.ton ? zeitleiste.ruf("huelle").catch(() => { /* Zeitleiste bleibt ohne Hüllkurve */ }) : Promise.resolve()).then(() => { if (offen === geladenHier) { huelleFertig = true; void tempoMessen(); } });
  } catch (e) {
    if (nr !== ladeNr) return;
    schliessen();
    melden(fehlertext(e));
  } finally {
    if (nr === ladeNr) laden.hidden = true;
  }
}

function schliessen(): void {
  offen?.abspieler.schliessen();
  offen = null;
  for (const h of ladend) h.beenden();
  ladend = [];
  messung?.beenden();
  messung = null;
  tempo.clear();
  huelleFertig = false;
  void zwischendateiWeg();
  document.body.classList.remove("offen");
  $("schneiden").hidden = true;
  $("dateiinfo").textContent = "MP4, MOV, M4V oder WebM";
  $("hinweise").replaceChildren();
  $("dateiangaben").hidden = true;
  $("tonproblem").hidden = true;
}

const kanalText = (n: number): string => (n === 1 ? "mono" : n === 2 ? "stereo" : `${n} Kanäle`);
/** Eine Zeile je Tonspur, damit man sie bei einem Fehler weitergeben kann */
function spurText(s: Tonspur, i: number): string {
  const khz = (r: number) => `${(r / 1000).toLocaleString("de-DE")} kHz`, ms = Math.round(s.versatz * 1000);
  return [
    `Spur ${i + 1}${s.verwendet ? " (verwendet)" : ""}: ${s.codec}${s.profil ? ` (${s.profil})` : ""}`, s.rate ? khz(s.rate) + (s.ausgabe !== s.rate ? ` (dekodiert ${khz(s.ausgabe)})` : "") : "", s.kanaele ? kanalText(s.kanaele) : "",
    ms === 0 ? "beginnt mit dem Bild" : `beginnt ${Math.abs(ms).toLocaleString("de-DE")} ms ${ms > 0 ? "nach" : "vor"} dem Bild`, s.sprache && s.sprache !== "und" ? `Sprache ${s.sprache}` : "", s.lesbar ? "" : "in diesem Browser nicht lesbar",
  ].filter(Boolean).join(", ");
}
function tonausgabeZeigen(): void {
  const o = offen?.abspieler.ausgabe;
  $("tonausgabe").textContent = !offen?.info.ton ? "" : `Tonausgabe des Browsers: ${o ?? "noch nicht benutzt"}`;
}

function dateiinfoZeigen(datei: File, info: Info): void {
  const r = info.raster, bild = `${info.videoCodec}, ${info.breite} × ${info.hoehe}`;
  const rate = `${(r.num / r.den).toLocaleString("de-DE", { maximumFractionDigits: 2 })} Bilder/s${r.variabel ? " (umgerechnet)" : ""}`;
  const ton = info.ton ? `Ton ${info.ton.codec}, ${(info.ton.rate / 1000).toLocaleString("de-DE")} kHz, ${kanalText(info.ton.kanaele)}` : "ohne Ton";
  $("dateiinfo").replaceChildren(el("b", {}, datei.name), el("span", { id: "technik" }, [zeit(r.anzahl), bild, rate, ton, groesseText(datei.size)].join(" · ")));
  $("dateiangaben").hidden = false;
  $("tonspuren").replaceChildren(...(info.tonspuren.length ? info.tonspuren.map((s, i) => el("li", {}, spurText(s, i))) : [el("li", {}, "Keine Tonspur in der Datei.")]));
  tonausgabeZeigen();
  $("hinweise").replaceChildren(...info.hinweise.map((h) => el("p", { class: "meldung achtung" }, h)));
}

// ---------- Schneiden ----------
/** Übernimmt eine Änderung; schritt = eigener Eintrag für „Rückgängig“. */
function uebernehmen(e: S.Ergebnis, schritt = true): void {
  if (JSON.stringify(e.stand) !== JSON.stringify(stand)) {
    if (schritt) { verlauf.push(stand); if (verlauf.length > 200) verlauf.shift(); }
    zukunft = [];
    stand = e.stand;
    if (offen?.abspieler.laeuft) { offen.abspieler.anhalten(); abspielstand(); }
  }
  ansagen(e.meldung);
  zeigen();
}
function zurueck(von: S.Stand[], nach: S.Stand[]): void {
  const s = von.pop();
  if (!s) return;
  nach.push(stand);
  stand = s;
  ansagen("");
  zeigen();
}

function springen(n: number): void {
  if (!offen) return;
  if (offen.abspieler.laeuft) { offen.abspieler.anhalten(); abspielstand(); }
  kopf = Math.min(offen.info.raster.anzahl - 1, Math.max(0, n));
  void offen.vorschau.ruf("zeigen", { n: kopf });
  stelleZeigen();
}

function stelleZeigen(): void {
  $("stelleZeit").textContent = zeit(kopf);
  $("stelleBild").textContent = `Bild ${(kopf + 1).toLocaleString("de-DE")} von ${offen!.info.raster.anzahl.toLocaleString("de-DE")}`;
  leiste.zeigen(stand, kopf, marke, weg() === "schnell" ? plan() : null);
}

const feldSetzen = (id: string, wert: string): void => { const f = $<HTMLInputElement>(id); if (document.activeElement !== f || f.dataset.fertig) f.value = wert; f.removeAttribute("aria-invalid"); };

function zeigen(): void {
  if (!offen) return;
  const r = offen.info.raster, l = S.laenge(stand);
  stelleZeigen();
  $("laengeWert").textContent = zeit(l);
  feldSetzen("anfangFeld", zeit(stand.anfang));
  feldSetzen("endeFeld", zeit(stand.ende));
  feldSetzen("zielFeld", stand.zielMs === null ? "" : S.zeitText(stand.zielMs / 1000));
  for (const id of ["rueckgaengig", "wiederholen"]) $(id).setAttribute("aria-disabled", String(!(id === "rueckgaengig" ? verlauf : zukunft).length));
  $("ausschneiden").textContent = marke === null ? "Herausschneiden ab hier" : "Bis hier herausschneiden";
  $("ausschneiden").title = marke === null ? "Das angezeigte Bild ist das erste, das wegfällt" : "Das angezeigte Bild ist das letzte, das wegfällt";
  $("ausschneiden").classList.toggle("aktiv", marke !== null);
  $("ausschneidenAbbrechen").hidden = marke === null;
  zielZeigen(r, l);
  schnitteZeigen();
  speichernZeigen();
}

function zielZeigen(r: S.Raster, l: number): void {
  const status = $("zielStatus"), erkl = $("zielErklaerung"), ab = S.abweichung(r, stand), hat = ab !== null && S.zielBilder(r, stand)! > 0;
  status.hidden = erkl.hidden = !hat;
  $("kopplung").hidden = !hat;
  if (!hat) return;
  const sek = Math.abs(S.sekunden(r, ab)), wert = `${sek.toLocaleString("de-DE", { minimumFractionDigits: sek < 1 ? 3 : 2, maximumFractionDigits: sek < 1 ? 3 : 2 })} s`;
  const ziel = stand.zielMs! / 1000, erreicht = S.sekunden(r, S.zielBilder(r, stand)!), genau = Math.abs(ziel - erreicht) < 0.0005;
  status.className = `zielstatus ${ab === 0 ? "erreicht" : "offen"}`;
  status.textContent = ab === 0 ? (genau ? "✓ Ziellänge exakt erreicht" : "✓ Ziellänge bestmöglich erreicht") : ab > 0 ? `noch ${wert} zu viel` : `${wert} zu kurz`;
  const rate = (r.num / r.den).toLocaleString("de-DE", { maximumFractionDigits: 2 }), n = S.zielBilder(r, stand)!.toLocaleString("de-DE");
  erkl.textContent = genau
    ? `Das sind genau ${n} Bilder bei ${rate} Bildern pro Sekunde.`
    : `Möglich sind ${S.zeitText(erreicht)} (${n} Bilder). Ein Video besteht aus ganzen Bildern; bei ${rate} Bildern pro Sekunde dauert eines ${((r.den / r.num) * 1000).toLocaleString("de-DE", { maximumFractionDigits: 3 })} ms.`;
  for (const f of document.querySelectorAll<HTMLInputElement>('input[name="folgt"]')) f.checked = f.value === stand.folgt;
  const anteil = l === 0 ? null : S.anteilVorn(r, stand), t = $<HTMLInputElement>("teiler");
  $("teilerZeile").hidden = anteil === null || stand.folgt === "aus";
  if (anteil !== null) {
    const p = Math.round(anteil);
    if (Math.round(Number(t.value)) !== p) t.value = String(p);
    t.setAttribute("aria-valuetext", `${p} % vorn, ${100 - p} % hinten`);
    $("teilerVorn").textContent = `vorn ${p} %`;
    $("teilerHinten").textContent = `hinten ${100 - p} %`;
  }
}

function schnitteZeigen(): void {
  const liste = $("schnittliste");
  $("keineSchnitte").hidden = stand.schnitte.length > 0;
  // Bestehende Zeilen behalten, damit der Fokus beim Tippen nicht verloren geht
  const alt = new Map([...liste.children].map((e) => [(e as HTMLElement).dataset.id, e as HTMLElement]));
  stand.schnitte.forEach((s, i) => {
    let z = alt.get(String(s.id));
    alt.delete(String(s.id));
    if (!z) {
      const feld = (rand: "von" | "bis") => {
        const f = el("input", { type: "text", class: "textfeld", id: `${rand}${s.id}`, autocomplete: "off", spellcheck: "false", "aria-describedby": "zeitHilfe" });
        zeitfeld(f, (n) => S.schnittAendern(offen!.info.raster, stand, s.id, rand, n));
        return el("label", {}, `${rand} `, f);
      };
      z = el("li", { "data-id": s.id }, el("span", { class: "schnittname" }), feld("von"), feld("bis"),
        el("button", { type: "button", class: "werkzeug schnittansehen", onclick: () => springen(Math.max(0, stand.schnitte.find((x) => x.id === s.id)!.von)) }, "Ansehen"),
        el("button", { type: "button", class: "werkzeug schnittweg", onclick: () => { uebernehmen(S.schnittWeg(offen!.info.raster, stand, s.id)); ($("schnittliste").querySelector<HTMLElement>(".schnittweg") ?? $("ausschneiden")).focus(); } }, "Zurücknehmen"));
    }
    const name = `Schnitt ${i + 1}`, wirkt = s.bis > stand.anfang && s.von < stand.ende;
    z.querySelector(".schnittname")!.replaceChildren(el("b", {}, name), ` ${zeit(s.bis - s.von)}${wirkt ? "" : " (liegt außerhalb)"}`);
    z.querySelector(".schnittansehen")!.setAttribute("aria-label", `${name} ansehen`);
    z.querySelector(".schnittweg")!.setAttribute("aria-label", `${name} zurücknehmen`);
    if (liste.children[i] !== z) liste.insertBefore(z, liste.children[i] ?? null);
    feldSetzen(`von${s.id}`, zeit(s.von));
    feldSetzen(`bis${s.id}`, zeit(s.bis));
    for (const rand of ["von", "bis"]) $(`${rand}${s.id}`).setAttribute("aria-label", `${name} ${rand}`);
  });
  for (const e of alt.values()) e.remove();
}

/** Zeitfeld: übernimmt mit Eingabetaste oder beim Verlassen; Unlesbares wird gemeldet und bleibt stehen. */
function zeitfeld(f: HTMLInputElement, aendern: (n: number) => S.Ergebnis): void {
  const fertig = () => {
    if (!offen) return;
    const ms = S.zeitLesen(f.value);
    if (ms === null) { f.setAttribute("aria-invalid", "true"); ansagen(`„${f.value}“ ist keine Zeit. Beispiel: 1:05,250`); return; }
    f.dataset.fertig = "1";
    // Steht noch derselbe Wert da (auf 1 ms gerundet), ändert sich nichts
    uebernehmen(aendern(S.bilder(offen.info.raster, ms / 1000)));
    delete f.dataset.fertig;
  };
  f.addEventListener("change", fertig);
  f.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { f.value = f.defaultValue; f.blur(); zeigen(); } });
}
zeitfeld($("anfangFeld"), (n) => S.anfangSetzen(offen!.info.raster, stand, n));
zeitfeld($("endeFeld"), (n) => S.endeSetzen(offen!.info.raster, stand, n));

const zielFeld = $<HTMLInputElement>("zielFeld");
zielFeld.addEventListener("change", () => {
  if (!offen) return;
  const leer = !zielFeld.value.trim(), ms = leer ? null : S.zeitLesen(zielFeld.value);
  if (!leer && ms === null) { zielFeld.setAttribute("aria-invalid", "true"); ansagen(`„${zielFeld.value}“ ist keine Zeit. Beispiel: 1:00 oder 1:00,000`); return; }
  zielFeld.removeAttribute("aria-invalid");
  zielFeld.dataset.fertig = "1";
  uebernehmen(S.zielSetzen(offen.info.raster, stand, ms));
  delete zielFeld.dataset.fertig;
});
for (const f of document.querySelectorAll<HTMLInputElement>('input[name="folgt"]')) f.addEventListener("change", () => { if (offen && f.checked) uebernehmen(S.folgtSetzen(offen.info.raster, stand, f.value as S.Folgt)); });
const teiler = $<HTMLInputElement>("teiler");
let teilerZieht = false;
teiler.addEventListener("input", () => {
  if (!offen) return;
  uebernehmen(S.aufteilen(offen.info.raster, stand, Number(teiler.value)), !teilerZieht);
  teilerZieht = true;
  springen(stand.anfang);
});
teiler.addEventListener("change", () => { teilerZieht = false; });

$("anfangHier").addEventListener("click", () => { if (offen) uebernehmen(S.anfangSetzen(offen.info.raster, stand, kopf)); });
$("endeHier").addEventListener("click", () => { if (offen) uebernehmen(S.endeSetzen(offen.info.raster, stand, kopf + 1)); });
$("ausschneiden").addEventListener("click", () => {
  if (!offen) return;
  if (marke === null) { marke = kopf; ansagen(`Ab ${zeit(kopf)} wird herausgeschnitten. Gehen Sie jetzt zum letzten Bild, das wegfallen soll.`); return zeigen(); }
  const [von, bis] = [Math.min(marke, kopf), Math.max(marke, kopf) + 1];
  marke = null;
  uebernehmen(S.schnittDazu(offen.info.raster, stand, von, bis));
});
$("ausschneidenAbbrechen").addEventListener("click", () => { marke = null; ansagen(""); zeigen(); $("ausschneiden").focus(); });
$("rueckgaengig").addEventListener("click", () => zurueck(verlauf, zukunft));
$("wiederholen").addEventListener("click", () => zurueck(zukunft, verlauf));

// ---------- Wiedergabe ----------
function abspielstand(): void {
  const l = !!offen?.abspieler.laeuft;
  $("schneiden").classList.toggle("laeuft", l);
  $("abspielenText").textContent = l ? "Anhalten" : "Abspielen";
  if (offen && !l && !tempo.has(aufloesung.value)) setTimeout(() => void tempoMessen(), 1000);
}
function spielen(nurBehalten: boolean): void {
  if (!offen) return;
  if (offen.abspieler.laeuft) { offen.abspieler.anhalten(); return abspielstand(); }
  const alles: S.Bereich[] = nurBehalten ? (weg() === "schnell" ? alsBereiche(plan()) : S.behalten(stand)) : [[0, offen.info.raster.anzahl]];
  const ab = (n: number) => alles.filter(([, bis]) => bis > n).map(([von, bis]): S.Bereich => [Math.max(von, n), bis]);
  // Am Ende beginnt die Wiedergabe von vorn
  let rest = ab(kopf);
  if (S.summe(rest) <= 1) rest = ab(0);
  if (!rest.length) return;
  // Die Probemessung würde die Wiedergabe stören; sie läuft danach noch einmal an
  messung?.beenden();
  messung = null;
  void offen.abspieler.spielen(rest).then(abspielstand);
  abspielstand();
}
$("abspielen").addEventListener("click", () => spielen(false));
$("fassung").addEventListener("click", () => { spielen(true); });
$("bildZurueck").addEventListener("click", () => springen(kopf - 1));
$("bildVor").addEventListener("click", () => springen(kopf + 1));

addEventListener("keydown", (ev) => {
  if (!offen || ev.altKey || document.querySelector("dialog[open]") || document.documentElement.classList.contains("dk-menue-offen")) return;
  const ziel = ev.target as HTMLElement, eingabe = !!ziel.closest('input, select, textarea, [role="slider"], pre, .dk-kopf');
  if (ev.ctrlKey || ev.metaKey) {
    if (ziel.closest('input[type="text"]')) return;
    const t = ev.key.toLowerCase();
    if (t === "z" && !ev.shiftKey) { ev.preventDefault(); zurueck(verlauf, zukunft); }
    if (t === "y" || (t === "z" && ev.shiftKey)) { ev.preventDefault(); zurueck(zukunft, verlauf); }
    return;
  }
  if (ev.key === " " && (ziel.matches('[role="slider"]') || (!eingabe && !ziel.closest("button, a, summary")))) { ev.preventDefault(); return spielen(false); }
  if (eingabe) return;
  if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
    ev.preventDefault();
    springen(kopf + (ev.key === "ArrowLeft" ? -1 : 1) * (ev.shiftKey ? S.bildJeSekunde(offen.info.raster) : 1));
    leiste.kopfInSicht();
  }
});

// ---------- Speichern ----------
const aufloesung = $<HTMLSelectElement>("aufloesung"), qualitaet = $<HTMLSelectElement>("qualitaet"), mitTon = $<HTMLInputElement>("mitTon");
const wege = document.querySelectorAll<HTMLInputElement>('input[name="weg"]');
type Weg = "genau" | "schnell";
function weg(): Weg { return wege[1].checked ? "schnell" : "genau"; }
let planVon: S.Stand | null = null, planWert: Schnellplan | null = null;
function plan(): Schnellplan {
  if (planVon !== stand || !planWert) { planVon = stand; planWert = schnellPlan(offen!.info.raster, stand, offen!.keys); }
  return planWert;
}

function optionenFuellen(info: Info): void {
  const masse = ausgabemasse(info.breite, info.hoehe);
  aufloesung.replaceChildren(...masse.map((m) => el("option", { value: `${m.breite}x${m.hoehe}` }, `${m.name} (${m.breite} × ${m.hoehe})`)));
  if (!kannSpeichern.h264 && masse.length > 1) aufloesung.selectedIndex = 1;
  mitTon.checked = !!info.ton;
  wege[0].checked = true;
  wege[1].disabled = !!offen!.vorab.schnell.grund;
}
/** Kann der gewählte Weg den Ton behalten? */
const tonMoeglich = (w: Weg): boolean => {
  const t = offen!.vorab.schnell.ton;
  return !!offen!.info.ton && (w === "genau" ? kannSpeichern.aac : t === "kopie" || (t === "aac" && kannSpeichern.aac));
};
function auftrag(): { breite: number; hoehe: number; bitrate: number; ton: boolean } {
  const [breite, hoehe] = aufloesung.value.split("x").map(Number), i = offen!.info;
  return { breite, hoehe, ton: mitTon.checked && tonMoeglich("genau"), bitrate: bitrateSchaetzen({ codec: i.videoCodecId, bitrate: i.videoBitrate, breite: i.breite, hoehe: i.hoehe, rate: i.raster.num / i.raster.den }, breite, hoehe, Number(qualitaet.value)) };
}

// Rechenzeit: nach dem Öffnen kurz auf diesem Gerät gemessen, nach jedem Speichern mit dem echten Wert verbessert
const tempo = new Map<string, { jeBild: number; fest: number } | null>();
let messung: Helfer | null = null;
let huelleFertig = false;
/** Kopieren ohne Neuberechnung: Bytes je Sekunde */
let kopiertempo = 250e6;
async function tempoMessen(): Promise<void> {
  const o = offen, wert = aufloesung.value;
  if (!o || messung || rechnet || !huelleFertig || o.abspieler.laeuft || tempo.has(wert) || !(kannSpeichern.h264 || aufloesung.selectedIndex > 0)) return;
  const h = (messung = new Helfer(() => { /* ohne Anzeige */ }));
  try {
    await h.ruf("oeffnen", { datei: o.datei, vorab: o.vorab });
    const t = await h.ruf("messen", { ...auftrag(), bereiche: [], name: `${FENSTER}.m${++nummer}` });
    if (messung === h) tempo.set(wert, t);
  } catch { if (messung === h) tempo.set(wert, null); }
  if (messung !== h) return;
  h.beenden();
  messung = null;
  if (offen !== o) return;
  speichernZeigen();
  if (aufloesung.value !== wert) void tempoMessen();
}
function dauerText(s: number): string {
  if (s < 90) return `ca. ${Math.max(1, Math.round(s))} s`;
  return s < 5400 ? `ca. ${Math.round(s / 60)} min` : `ca. ${(s / 3600).toLocaleString("de-DE", { maximumFractionDigits: 1 })} h`;
}

function speichernZeigen(): void {
  const o = offen!, r = o.info.raster, a = auftrag(), l = S.laenge(stand), p = plan(), w = weg(), sek = (n: number) => S.sekunden(r, n), { schnell } = o.vorab;
  // Beide Wege mit Länge und Dauer
  const t = tempo.get(aufloesung.value);
  $("wegGenau").textContent = `Ergebnis ${zeit(l)} · ${t ? `${dauerText(t.fest + l * t.jeBild)} Rechenzeit` : t === null || !(kannSpeichern.h264 || kannSpeichern.h264Klein) ? "Rechenzeit unbekannt" : "Rechenzeit wird geschätzt…"}`;
  const kopierzeit = (o.datei.size * Math.min(1, p.laenge / r.anzahl)) / kopiertempo + 0.3;
  $("wegSchnell").textContent = schnell.grund || `Ergebnis ${zeit(p.laenge)} · ${kopierzeit < 5 ? "in wenigen Sekunden" : dauerText(kopierzeit)} · keine Qualitätsverluste`;
  const hinweis = $("schnellHinweis");
  // Schon vor der Wahl erklären, warum die Längen auseinanderliegen
  hinweis.hidden = w !== "schnell" && (!!schnell.grund || Math.abs(p.laenge - l) < 0.01);
  if (w === "genau") hinweis.textContent = "Die Längen weichen ab, weil ein Abschnitt ohne Neuberechnung nur an einem Schlüsselbild beginnen kann.";
  if (w === "schnell") {
    const verschoben = p.abschnitte.filter((x) => x.wunsch > x.start), teile: string[] = [];
    if (!verschoben.length && !p.entfallen) teile.push("Alle Anfänge liegen genau auf einem Schlüsselbild.");
    else teile.push("Ohne Neuberechnung kann ein Abschnitt nur an einem Schlüsselbild beginnen.");
    if (verschoben.length) teile.push(`Deshalb kommt vor ${verschoben.length === 1 ? "einem Abschnitt" : `${verschoben.length} Abschnitten`} etwas dazu: zusammen ${S.zeitText(sek(verschoben.reduce((s, x) => s + x.wunsch - x.start, 0)))}, in der Zeitleiste orange.`);
    if (p.entfallen) teile.push(`${p.entfallen === 1 ? "Ein Schnitt entfällt" : `${p.entfallen} Schnitte entfallen`}, weil in dem Teil kein Schlüsselbild liegt.`);
    const ziel = S.zielBilder(r, stand);
    if (ziel !== null && ziel > 0) {
      const ab = p.laenge - ziel;
      teile.push(Math.abs(ab) < 0.01 ? "Das Ende ist so gesetzt, dass die Ziellänge trotzdem erreicht wird." : `Zur Ziellänge ${ab > 0 ? "sind es" : "fehlen"} ${S.zeitText(Math.abs(sek(ab)))}${ab > 0 ? " zu viel" : ""}.`);
    }
    hinweis.textContent = teile.join(" ");
  }
  $("optionenHinweis").hidden = w !== "schnell";
  aufloesung.disabled = qualitaet.disabled = w === "schnell";
  mitTon.disabled = !tonMoeglich(w);

  const texte: string[] = [];
  if (!o.info.ton) texte.push("Das Video hat keinen lesbaren Ton.");
  if (w === "schnell") {
    if (o.info.ton && !tonMoeglich(w)) texte.push("Der Ton lässt sich ohne Neuberechnung nicht übernehmen, das Ergebnis bleibt stumm.");
    else if (schnell.ton === "aac" && mitTon.checked) texte.push("Der unkomprimierte Ton wird als AAC gespeichert.");
    texte.push(`${schnell.behaelter === "webm" ? "WebM" : "MP4"} mit ${o.info.videoCodec}, etwa ${groesseText(o.datei.size * Math.min(1, p.laenge / r.anzahl))}.`);
  } else if (!kannSpeichern.h264 && !kannSpeichern.h264Klein) texte.push("Dieser Browser kann keine H.264-Videos erzeugen. Verwenden Sie dafür ein aktuelles Microsoft Edge oder Google Chrome, oder speichern Sie ohne Neuberechnung.");
  else {
    if (!kannSpeichern.h264 && aufloesung.selectedIndex === 0) texte.push("In dieser Auflösung kann der Browser nicht speichern. Bitte eine kleinere wählen.");
    if (o.info.ton && !kannSpeichern.aac) texte.push("Dieser Browser kann keinen AAC-Ton erzeugen, das Ergebnis bleibt stumm. Mit Ton geht es in Microsoft Edge oder Google Chrome.");
    texte.push(`MP4 mit H.264, etwa ${groesseText(groesseSchaetzen(sek(l), a.bitrate, a.ton))}.`);
  }
  $("speicherHinweis").textContent = texte.join(" ");
  $<HTMLButtonElement>("speichern").disabled = l === 0 || (w === "genau" && !(kannSpeichern.h264 || (kannSpeichern.h264Klein && aufloesung.selectedIndex > 0)));
}
for (const f of [aufloesung, qualitaet, mitTon]) f.addEventListener("change", () => { if (offen) speichernZeigen(); });
aufloesung.addEventListener("change", () => void tempoMessen());
for (const f of wege) f.addEventListener("change", () => { if (offen) { if (offen.abspieler.laeuft) { offen.abspieler.anhalten(); abspielstand(); } zeigen(); } });

const ausgabe = $<HTMLDialogElement>("ausgabe"), ladeLink = $<HTMLAnchorElement>("herunterladen");
let rechner: Helfer | null = null;
let rechnet = false, geladen = false, dateiArt = "", nummer = 0;

/** Gibt das letzte Ergebnis frei und löscht eine eventuelle Zwischendatei. */
async function zwischendateiWeg(): Promise<void> {
  if (ladeLink.href) { URL.revokeObjectURL(ladeLink.href); ladeLink.removeAttribute("href"); }
  const r = rechner;
  rechner = null;
  if (!r) return;
  await r.ruf("verwerfen").catch(() => { /* beendet */ });
  r.beenden();
}
const teil = (id: string, sichtbar: boolean): void => { $(id).hidden = !sichtbar; };

async function speichern(): Promise<void> {
  if (!offen || rechnet) return;
  const o = offen, zuSichern = stand;
  o.abspieler.anhalten();
  abspielstand();
  rechnet = true;
  geladen = false;
  // Eine laufende Probemessung würde das Ergebnis nur bremsen
  messung?.beenden();
  messung = null;
  const w = weg(), p0 = plan(), a = auftrag(), aufl = aufloesung.value;
  $("ausgabeTitel").textContent = "Video wird erstellt";
  teil("ausgabeLaeuft", true); teil("ausgabeFertig", false); teil("ausgabeFehler", false); ladeLink.hidden = true;
  $("ausgabeZu").textContent = "Abbrechen";
  const balken = $<HTMLProgressElement>("balken");
  balken.value = 0;
  $("balkenText").textContent = "Wird vorbereitet…";
  ausgabe.showModal();
  await zwischendateiWeg();
  let beginn = 0, erstes = 0;
  const r = (rechner = new Helfer((e) => {
    if (e.ereignis !== "fortschritt") return;
    const fertig = e.fertig as number, gesamt = e.gesamt as number, jetzt = performance.now();
    if (!beginn) { beginn = jetzt; erstes = fertig; }
    balken.value = fertig / gesamt;
    const vergangen = (jetzt - beginn) / 1000, rest = vergangen > 1 && fertig > erstes ? ((gesamt - fertig) * vergangen) / (fertig - erstes) : null;
    $("balkenText").textContent = `${Math.floor((fertig / gesamt) * 100)} %${rest === null ? "" : ` · noch ${restText(rest)}`}`;
  }));
  try {
    await r.ruf("oeffnen", { datei: o.datei, vorab: o.vorab });
    const name = `${FENSTER}.${++nummer}`;
    const e = w === "schnell"
      ? await r.ruf("kopieren", { abschnitte: p0.abschnitte, ton: mitTon.checked && tonMoeglich(w), name })
      : await r.ruf("ausgeben", { ...a, bereiche: S.behalten(zuSichern), name });
    if (w === "schnell") { if (e.datei.size > 50e6) kopiertempo = e.datei.size / e.rechenzeit; }
    else if (S.laenge(zuSichern) >= 300) tempo.set(aufl, { jeBild: Math.max(0.0002, (e.rechenzeit - 0.1) / S.laenge(zuSichern)), fest: 0.1 });
    dateiArt = e.art;
    ladeLink.href = URL.createObjectURL(e.datei);
    ladeLink.download = dateiname(o.datei.name, w === "schnell" ? o.vorab.schnell.behaelter : "mp4");
    ladeLink.hidden = false;
    ladeLink.onclick = () => { geladen = true; gesichert = zuSichern; $("ausgabeZu").textContent = "Schließen"; };
    const p = e.pruefung;
    $("ausgabeTitel").textContent = "Video ist fertig";
    const text = $("pruefText");
    text.className = `meldung ${p.inOrdnung ? "gut" : "achtung"}`;
    text.textContent = p.inOrdnung ? `Geprüft: Das Ergebnis ist genau ${S.zeitText(p.dauer)} lang.${w === "schnell" ? " Das Bild ist unverändert übernommen." : ""}` : `Achtung: Das Ergebnis ist ${S.zeitText(p.dauer)} lang (${p.bilder} Bilder), erwartet waren ${S.zeitText(p.dauerSoll)} (${p.bilderSoll} Bilder). Bitte prüfen Sie die Datei vor der Weitergabe.`;
    for (const [id, bild] of [["erstesBild", p.erstes], ["letztesBild", p.letztes]] as const) {
      const c = $<HTMLCanvasElement>(id);
      [c.width, c.height] = [bild.width, bild.height];
      c.getContext("2d")!.drawImage(bild, 0, 0);
      bild.close();
    }
    const zeilen: [string, string][] = [
      ["Datei", `${ladeLink.download}, ${groesseText(e.datei.size)}`], ["Länge", `${S.zeitText(p.dauer)} (${p.bilder.toLocaleString("de-DE")} Bilder)`],
      ["Bild", `${p.videoCodec}, ${p.breite} × ${p.hoehe}`], ["Ton", p.tonCodec ? `${p.tonCodec}, ${S.zeitText(p.tonDauer!)}` : "keiner"],
    ];
    $("pruefliste").replaceChildren(...zeilen.flatMap(([a, b]) => [el("dt", {}, a), el("dd", {}, b)]));
    ausgabe.dataset.rechenzeit = String(e.rechenzeit);
    ausgabe.dataset.art = e.art;
    ausgabe.dataset.versatz = String(e.versatz);
    teil("ausgabeLaeuft", false); teil("ausgabeFertig", true);
    $("ausgabeZu").textContent = "Verwerfen";
    ladeLink.focus();
  } catch (e) {
    if (rechner === r) rechner = null;
    r.beenden();
    if (e instanceof Fehler && e.art === "abgebrochen") { ausgabe.close(); ansagen("Das Erstellen wurde abgebrochen. Ihre Schnitte sind noch da."); }
    else {
      $("ausgabeTitel").textContent = "Video konnte nicht erstellt werden";
      $("ausgabeFehler").textContent = fehlertext(e);
      teil("ausgabeLaeuft", false); teil("ausgabeFehler", true);
      $("ausgabeZu").textContent = "Schließen";
      $("ausgabeZu").focus();
    }
  } finally { rechnet = false; if (offen === o) { speichernZeigen(); void tempoMessen(); } }
}
function restText(s: number): string {
  if (s < 5) return "wenige Sekunden";
  if (s < 90) return `etwa ${Math.ceil(s / 5) * 5} Sekunden`;
  return s < 5400 ? `etwa ${Math.round(s / 60)} Minuten` : `etwa ${(s / 3600).toLocaleString("de-DE", { maximumFractionDigits: 1 })} Stunden`;
}
function ausgabeSchliessen(): void {
  if (rechnet) {
    const r = rechner;
    $("balkenText").textContent = "Wird abgebrochen…";
    void r?.ruf("abbrechen").catch(() => { /* schon beendet */ });
    // Reagiert der Rechenteil nicht, wird er beendet
    setTimeout(() => { if (rechner === r && rechnet) r?.beenden(); }, 4000);
    return;
  }
  ausgabe.close();
  // Eine heruntergeladene Zwischendatei wird vielleicht noch kopiert: erst beim nächsten Speichern oder Öffnen löschen
  if (!(geladen && dateiArt === "datei")) setTimeout(() => { if (!ausgabe.open) void zwischendateiWeg(); }, geladen ? 60_000 : 0);
}
$("speichern").addEventListener("click", () => void speichern());
$("ausgabeZu").addEventListener("click", ausgabeSchliessen);
ausgabe.addEventListener("cancel", (ev) => { ev.preventDefault(); ausgabeSchliessen(); });

// ---------- Rückfrage und Verlassen ----------
function fragen(text: string, ja: string, nein: string): Promise<boolean> {
  const d = $<HTMLDialogElement>("frage");
  $("frageText").textContent = text;
  $("frageJa").textContent = ja;
  $("frageNein").textContent = nein;
  d.showModal();
  return new Promise((fertig) => {
    const zu = (w: boolean) => { d.close(); fertig(w); };
    $("frageJa").onclick = () => zu(true);
    $("frageNein").onclick = () => zu(false);
    d.oncancel = () => fertig(false);
  });
}
addEventListener("beforeunload", (ev) => { if (rechnet || geaendert()) ev.preventDefault(); });

// ---------- Datei wählen und ziehen ----------
const wahl = $<HTMLInputElement>("dateiwahl");
$("dateiknopf").addEventListener("click", () => wahl.click());
wahl.addEventListener("change", () => {
  const f = wahl.files?.[0];
  if (f) void oeffnen(f);
  wahl.value = "";
});
let tiefe = 0;
const mitDatei = (ev: DragEvent) => ev.dataTransfer?.types.includes("Files");
const ablage = $("ablage");
// Klick irgendwo ins Feld öffnet die Dateiauswahl wie bei pdf-zu-bild (der Knopf ist der Tastatur-Weg)
ablage.addEventListener("click", (ev) => { if (!(ev.target as Element).closest("button, input") && !document.body.classList.contains("offen")) wahl.click(); });
addEventListener("dragenter", (ev) => { if (mitDatei(ev)) { ev.preventDefault(); tiefe++; ablage.classList.add("ziehen"); } });
addEventListener("dragleave", (ev) => { if (mitDatei(ev) && --tiefe <= 0) { tiefe = 0; ablage.classList.remove("ziehen"); } });
addEventListener("dragover", (ev) => { if (mitDatei(ev)) ev.preventDefault(); });
addEventListener("drop", (ev) => {
  if (!mitDatei(ev)) return;
  ev.preventDefault();
  tiefe = 0;
  ablage.classList.remove("ziehen");
  const f = ev.dataTransfer!.files[0];
  if (f && !document.querySelector("dialog[open]")) void oeffnen(f);
});

kopfStarten();
if (typeof VideoDecoder === "undefined" || typeof VideoEncoder === "undefined" || typeof OffscreenCanvas === "undefined")
  melden("Dieser Browser kann Videos nicht bildgenau verarbeiten (WebCodecs fehlt). Bitte verwenden Sie ein aktuelles Microsoft Edge oder Google Chrome.");
else { const h = new Helfer(() => { /* keine Ereignisse */ }); void h.ruf("aufraeumen").finally(() => h.beenden()); }
if ("serviceWorker" in navigator && window.isSecureContext && import.meta.env.PROD)
  addEventListener("load", () => navigator.serviceWorker.register(import.meta.env.BASE_URL + "sw.js").catch(() => { /* dann ohne Offline-Betrieb */ }));

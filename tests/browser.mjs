// Browser-Hilfen: Seite über den Testserver (Header aus vercel.json), alle Anfragen und CSP-Verstöße mitgeschrieben.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { browserStarten, TMP } from "./hilfen.mjs";
import { datei } from "./testvideos.mjs";
import { serverStarten } from "./vercel-server.mjs";

export async function umgebung() {
  const server = await serverStarten(), browser = await browserStarten();
  const probleme = []; // fremde Anfragen, CSP-Verstöße, Skriptfehler
  return {
    server, browser, probleme,
    async seite({ breite = 1280, hoehe = 900, sw = "block", handy = false, vorher } = {}) {
      const ctx = await browser.newContext({ viewport: { width: breite, height: hoehe }, hasTouch: handy, isMobile: handy, deviceScaleFactor: handy ? 2 : 1, serviceWorkers: sw, acceptDownloads: true });
      await ctx.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP-Verstoß: ${e.violatedDirective} ${e.blockedURI}`)));
      if (vorher) await ctx.addInitScript(vorher);
      ctx.on("request", (r) => { if (/^https?:|^wss?:/.test(r.url()) && !r.url().startsWith(server.url)) probleme.push(`fremde Anfrage ${r.url()}`); else if (r.method() !== "GET") probleme.push(`${r.method()} ${r.url()}`); });
      const p = await ctx.newPage();
      p.on("console", (m) => { if (/content.security.policy|refused to|CSP-Verstoß/i.test(m.text())) probleme.push(m.text()); });
      p.on("pageerror", (e) => probleme.push(`Skriptfehler: ${e.message}`));
      await p.goto(server.url);
      return p;
    },
    async schliessen() { await browser.close(); await server.schliessen(); },
  };
}

export async function oeffnen(p, name) {
  await p.setInputFiles("#dateiwahl", datei(name));
  await p.waitForSelector("#schneiden:not([hidden])", { timeout: 60_000 });
  await bildDa(p, 0);
}
/** Wartet, bis die Vorschau Bild n zeigt. */
export const bildDa = (p, n) => p.waitForFunction((x) => document.getElementById("vorschau").dataset.bild === String(x), n, { timeout: 20_000 });

/** Liest die eingebrannte Bildnummer aus einem Canvas (Strichcode oben). */
export const zaehler = (p, id = "vorschau") => p.evaluate((i) => {
  const c = document.getElementById(i), d = c.getContext("2d").getImageData(0, Math.round(c.height * 0.06), c.width, 1).data;
  let n = 0;
  for (let b = 0; b < 20; b++) if (d[Math.round(((b + 0.5) * c.width) / 20) * 4 + 1] > 127) n |= 1 << b;
  return n;
}, id);

/** Zeitfeld ausfüllen und mit der Eingabetaste übernehmen. */
export async function feld(p, id, wert) { await p.fill(`#${id}`, wert); await p.press(`#${id}`, "Enter"); }
/** Schnitt über die Knöpfe: erstes und letztes wegfallendes Bild. */
export async function schnitt(p, von, bis) {
  await kopfAuf(p, von); await p.click("#ausschneiden"); await kopfAuf(p, bis); await p.click("#ausschneiden");
}
/** Abspielposition genau auf Bild n: nahe Stelle anklicken, dann mit den Pfeiltasten. */
export async function kopfAuf(p, n) {
  const g = p.locator(".zl-griff--kopf"), jetzt = Number(await g.getAttribute("aria-valuenow"));
  await g.focus();
  if (Math.abs(n - jetzt) > 40) {
    const l = await p.evaluate((x) => { const e = document.querySelector(".zl-griff--kopf"), r = document.getElementById("zlInhalt").getBoundingClientRect(), max = Number(e.getAttribute("aria-valuemax")) + 1; return [r.left + 18 + ((x + 0.5) / max) * (r.width - 36), r.top + 60]; }, n);
    await p.locator("#zlInhalt").scrollIntoViewIfNeeded();
    const o = await p.evaluate(() => document.getElementById("zlInhalt").getBoundingClientRect().top + 60);
    await p.mouse.click(l[0], o);
    await g.focus(); // der Klick kann einen Griff daneben getroffen haben
  }
  let d = n - Number(await g.getAttribute("aria-valuenow"));
  for (; d; d -= Math.sign(d)) await p.keyboard.press(d > 0 ? "ArrowRight" : "ArrowLeft");
}
export const werte = (p) => p.evaluate(() => ({
  anfang: document.getElementById("anfangFeld").value, ende: document.getElementById("endeFeld").value, laenge: document.getElementById("laengeWert").textContent,
  status: document.getElementById("zielStatus").hidden ? "" : document.getElementById("zielStatus").textContent, ansage: document.getElementById("ansage").textContent,
  folgt: document.querySelector('input[name="folgt"]:checked').value, a: Number(document.querySelector(".zl-griff--anfang").getAttribute("aria-valuenow")), e: Number(document.querySelector(".zl-griff--ende").getAttribute("aria-valuenow")),
}));

/** Wählt „Ungefähre Länge“ und liefert die angezeigte Länge. */
export async function schnellWaehlen(p) { await p.check('input[name="weg"][value="schnell"]'); return /Ergebnis ([\d:,]+)/.exec(await p.textContent("#wegSchnell"))?.[1]; }

/** Erstellt das Video, wartet auf die Prüfung und lädt es herunter. */
export async function speichern(p, ziel) {
  await p.click("#speichern");
  await p.waitForFunction(() => !document.getElementById("ausgabeFertig").hidden || !document.getElementById("ausgabeFehler").hidden, null, { timeout: 300_000 });
  const e = await p.evaluate(() => ({ fehler: document.getElementById("ausgabeFehler").hidden ? "" : document.getElementById("ausgabeFehler").textContent, text: document.getElementById("pruefText").textContent, gut: document.getElementById("pruefText").classList.contains("gut"), liste: document.getElementById("pruefliste").innerText, rechenzeit: Number(document.getElementById("ausgabe").dataset.rechenzeit), art: document.getElementById("ausgabe").dataset.art, versatz: Number(document.getElementById("ausgabe").dataset.versatz) }));
  if (e.fehler) return e;
  const [d] = await Promise.all([p.waitForEvent("download", { timeout: 60_000 }), p.click("#herunterladen")]);
  const pfad = join(TMP, "ergebnisse", ziel);
  mkdirSync(join(TMP, "ergebnisse"), { recursive: true });
  await d.saveAs(pfad);
  await p.click("#ausgabeZu");
  return { ...e, name: d.suggestedFilename(), pfad };
}

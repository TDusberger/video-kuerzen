// Ton: misst den Pegel am Ausgang (AnalyserNode vor dem Lautsprecher), nicht nur, ob etwas geschickt wurde. Dazu die
// gespeicherten Dateien in einem gewöhnlichen <video>-Element und die Meldungen, wenn Ton nicht abspielbar ist.
import { existsSync } from "node:fs";
import { bildDa, feld, kopfAuf, oeffnen, schnellWaehlen, schnitt, speichern, umgebung } from "./browser.mjs";
import { gruppe } from "./hilfen.mjs";
import { laborStarten } from "./labor.mjs";
import { datei } from "./testvideos.mjs";

/** Läuft vor der Seite: hängt ein Messgerät vor jeden Lautsprecher-Anschluss und merkt sich je Piepton das gezeigte Bild. */
function messgeraet() {
  const verbinden = AudioNode.prototype.connect, m = (window.mess = { max: 0, piep: [], neu() { this.max = 0; this.piep = []; } });
  AudioNode.prototype.connect = function (ziel, ...rest) {
    if (!(ziel instanceof AudioDestinationNode)) return verbinden.call(this, ziel, ...rest);
    const c = this.context;
    if (!c.messpunkt) {
      const a = (c.messpunkt = c.createAnalyser()), f = new Float32Array((a.fftSize = 512));
      verbinden.call(a, ziel);
      let letzter = -Infinity;
      setInterval(() => {
        a.getFloatTimeDomainData(f);
        const p = f.reduce((x, y) => Math.max(x, Math.abs(y)), 0), jetzt = performance.now();
        m.max = Math.max(m.max, p);
        if (p < 0.4) return;
        if (jetzt - letzter > 300) m.piep.push(Number(document.getElementById("vorschau").dataset.bild));
        letzter = jetzt;
      }, 5);
    }
    return verbinden.call(this, c.messpunkt, ...rest);
  };
}

const DATEIEN = [
  { d: "mp4-30.mp4", name: "MP4, AAC 48 kHz stereo", rate: 30 },
  { d: "mp4-2997.mp4", name: "MP4 29,97, AAC 44,1 kHz", rate: 30000 / 1001 },
  { d: "key1-30.webm", name: "WebM, Opus", rate: 30 },
  { d: "mov-25-pcm.mov", name: "MOV, PCM mono", rate: 25 },
  { d: "handy.mp4", name: "Handy: gedreht, 48 kHz mono, Ton beginnt 0,35 s später", rate: 30, spuren: /Spur 1 \(verwendet\): AAC-LC \(mp4a\.40\.2\), 48 kHz, mono, beginnt 350 ms nach dem Bild/ },
  { d: "ton-spaet.mp4", name: "Ton beginnt 1,6 s später", rate: 30000 / 1001, spuren: /1\.600 ms nach dem Bild/ },
  { d: "ton-frueh.mp4", name: "Ton mit 0,5 s Vorlauf (Bearbeitungsliste)", rate: 25, spuren: /500 ms vor dem Bild/ },
  { d: "zwei-spuren-iphone.mov", name: "Zwei Tonspuren, erste nicht lesbar", rate: 30, spuren: /Spur 1: „apac“.*nicht lesbar[\s\S]*Spur 2 \(verwendet\): AAC-LC/, hinweis: /Haupttonspur|Spur 2/ },
  { d: "he-aac.mp4", name: "HE-AAC", rate: 30, vlc: true, spuren: /HE-AAC \(mp4a\.40\.5\), 48 kHz, stereo/, versatz: 0.05 },
];

export async function ausfuehren() {
  const g = gruppe("Ton am Ausgang");
  const [u, labor] = await Promise.all([umgebung(), laborStarten()]);
  const hier = async (name, f) => { try { await f(); } catch (e) { g.pruefe(`${name}: läuft durch`, false, e.message.split("\n").slice(0, 3).join(" ")); } };
  const horchen = async (p, knopf, ms) => { await p.evaluate(() => window.mess.neu()); await p.click(knopf); await p.waitForTimeout(ms); const m = await p.evaluate(() => ({ max: window.mess.max, piep: window.mess.piep })); if (await p.locator(".schneiden.laeuft").count()) await p.click("#abspielen"); return m; };
  /** Pegel stimmt (Piepton 0,66, nicht übersteuert), und jeder Piepton kommt zum Bild einer vollen Sekunde */
  const gut = (m, rate, mind) => m.max > 0.55 && m.max < 0.75 && m.piep.length >= mind && m.piep.every((n) => { const s = n / rate, ab = s - Math.round(s); return ab > -0.12 && ab < 0.12; });
  const text = (m, rate) => `Pegel ${m.max.toFixed(2)}, Pieptöne bei ${m.piep.map((n) => (n / rate).toFixed(2)).join(", ")} s`;
  try {
    // Nacheinander: gemessen wird in Echtzeit
    for (const f of DATEIEN) await hier(f.name, async () => {
      if (f.vlc && !existsSync(datei(f.d))) { console.log(`  – ${f.name}: übersprungen, VLC ist nicht installiert`); return; }
      const p = await u.seite({ vorher: messgeraet });
      await oeffnen(p, f.d);
      let m = await horchen(p, "#abspielen", 3000);
      g.pruefe(`${f.name}: normale Wiedergabe`, gut(m, f.rate, f.d === "ton-spaet.mp4" ? 1 : 2), text(m, f.rate));
      // Geschnitten: ab 2,5 s, die Sekunden 4 bis 6 fehlen
      await feld(p, "anfangFeld", "2,5"); await schnitt(p, Math.ceil(4 * f.rate), Math.ceil(6 * f.rate) - 5);
      await kopfAuf(p, 0); await bildDa(p, 0);
      m = await horchen(p, "#fassung", 3200);
      g.pruefe(`${f.name}: geschnittene Fassung`, gut(m, f.rate, 2) && m.piep.every((n) => n < 4.05 * f.rate || n > 5.7 * f.rate) && m.piep.some((n) => n > 5.7 * f.rate), text(m, f.rate));
      if (f.d === "mp4-30.mp4") {
        m = await horchen(p, "#abspielen", 2600);
        g.pruefe("Nach dem Wechsel zurück zur normalen Wiedergabe weiter mit Ton", gut(m, f.rate, 1), text(m, f.rate));
        await kopfAuf(p, 1000); await bildDa(p, 1000);
        await p.evaluate(() => window.mess.neu()); await p.waitForTimeout(300);
        g.gleich("Beim Springen und bei Einzelbildern bleibt es still", await p.evaluate(() => window.mess.max), 0);
        m = await horchen(p, "#abspielen", 2600);
        g.pruefe("Wiedergabe nach einem Sprung", gut(m, f.rate, 2) && m.piep[0] > 1000, text(m, f.rate));
      }
      if (f.spuren) { const t = await p.evaluate(() => document.getElementById("tonspuren").innerText || document.getElementById("tonspuren").textContent); g.pruefe(`${f.name}: Dateiinfo`, f.spuren.test(t), t); }
      if (f.hinweis) g.pruefe(`${f.name}: Hinweis`, f.hinweis.test(await p.innerText("#hinweise")), await p.innerText("#hinweise"));
      g.pruefe(`${f.name}: kein Fehlalarm`, !(await p.locator("#tonproblem").isVisible()) && /aktiv/.test(await p.textContent("#tonausgabe")), await p.textContent("#tonausgabe"));

      // Gespeicherte Datei, beide Wege
      if (["handy.mp4", "ton-spaet.mp4", "zwei-spuren-iphone.mov", "he-aac.mp4", "key1-30.webm"].includes(f.d)) for (const weg of ["genau", "schnell"]) {
        if (weg === "schnell") await schnellWaehlen(p);
        const start = weg === "genau" ? 2.5 : f.d === "he-aac.mp4" ? 0 : f.d === "key1-30.webm" ? 2 : 2, e = await speichern(p, `ton-${weg}-${f.d.replace("mov", "mp4")}`);
        if (e.fehler) { g.pruefe(`${f.name}: gespeichert (${weg})`, false, e.fehler); continue; }
        const [a, v] = [await labor.analysieren(e.pfad), await labor.abspielen(e.pfad)], ziel = Math.ceil(start + 0.001) - start || 1;
        const soll = weg === "schnell" && start === 0 ? 1 : weg === "schnell" ? 1 : ziel, nah = Math.min(...a.ton.piep.map(([t]) => Math.abs(t - soll)));
        g.pruefe(`${f.name}: gespeicherte Datei (${weg}) hat Ton an der richtigen Stelle`, nah < (f.versatz ?? 0.014), `Piepton ${(nah * 1000).toFixed(1)} ms neben ${soll.toFixed(2)} s`);
        g.pruefe(`${f.name}: gespeicherte Datei (${weg}) klingt im <video>-Player`, v.max > 0.5 && v.max < 0.8, `Pegel ${v.max.toFixed(2)}`);
      }
      await p.context().close();
    });

    // Ton nicht abspielbar: Meldung statt Stille
    await hier("Fremdes Tonverfahren", async () => {
      const p = await u.seite({ vorher: messgeraet });
      await oeffnen(p, "ton-fremd.mp4");
      g.pruefe("Fremdes Tonverfahren: Meldung mit Ausweg", /„apac“.*kann dieser Browser nicht lesen.*AAC/.test(await p.innerText("#hinweise")), await p.innerText("#hinweise"));
      await p.context().close();
    });
    await hier("Beschädigter Ton", async () => {
      const p = await u.seite({ vorher: messgeraet });
      await oeffnen(p, "ton-kaputt.mp4");
      await p.click("#abspielen");
      await p.waitForSelector("#tonproblem:not([hidden])", { timeout: 8000 });
      await p.waitForTimeout(500);
      g.pruefe("Beschädigter Ton: Meldung, Bild läuft weiter", /ohne Ton/.test(await p.innerText("#tonproblem")) && (await p.locator(".schneiden.laeuft").count()) === 1, await p.innerText("#tonproblem"));
      await p.context().close();
    });
    await hier("Tonausgabe angehalten", async () => {
      // Der Browser gibt die Ausgabe nicht frei (Autoplay-Regel, kein Tongerät)
      const p = await u.seite({ vorher: () => { AudioContext.prototype.resume = () => new Promise(() => {}); Object.defineProperty(BaseAudioContext.prototype, "state", { get: () => "suspended" }); } });
      await oeffnen(p, "mp4-30.mp4");
      await p.click("#abspielen");
      await p.waitForSelector("#tonproblem:not([hidden])", { timeout: 8000 });
      await p.waitForFunction(() => Number(document.getElementById("vorschau").dataset.bild) > 5, null, { timeout: 8000 });
      g.pruefe("Tonausgabe angehalten: Meldung, Bild läuft trotzdem", /keinen Ton aus/.test(await p.innerText("#tonproblem")) && /suspended/.test(await p.textContent("#tonausgabe")), await p.innerText("#tonproblem"));
      await p.context().close();
    });
    await hier("Langsames Tongerät", async () => {
      // Bluetooth-Geräte brauchen zum Aufwachen auch einmal länger als eine Sekunde
      const p = await u.seite({ vorher: () => {
        const weiter = AudioContext.prototype.resume, zustand = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "state").get; let wach = 0;
        AudioContext.prototype.resume = function () { wach ||= performance.now() + 2000; return new Promise((r) => setTimeout(() => r(weiter.call(this)), 2000)); };
        Object.defineProperty(BaseAudioContext.prototype, "state", { get() { return wach && performance.now() >= wach ? zustand.call(this) : "suspended"; } });
      } });
      await p.evaluate(messgeraet);
      await oeffnen(p, "mp4-30.mp4");
      const m = await horchen(p, "#abspielen", 5000);
      g.pruefe("Langsames Tongerät (2 s): trotzdem mit Ton", m.max > 0.55 && m.piep.length >= 2, text(m, 30));
      await p.context().close();
    });
    g.gleich("Keine fremden Anfragen, CSP-Verstöße oder Skriptfehler", [...new Set(u.probleme)], []);
  } finally { await Promise.all([u.schliessen(), labor.schliessen()]); }
  return g;
}

// Gemeinsame Hilfen der Tests. Edge läuft immer headless; temporäre Dateien nur unter tests/.tmp.
import { chromium } from "playwright-core";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJEKT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const TMP = join(PROJEKT, "tests", ".tmp");
/** Edge; mit BROWSER_KANAL=chrome das installierte Chrome */
export const browserStarten = () => chromium.launch({ channel: process.env.BROWSER_KANAL || "msedge", headless: true });

/** Testgruppe mit Zähler. */
export function gruppe(titel) {
  const g = {
    titel, ok: 0, nok: 0, fehlschlaege: [],
    pruefe(text, bedingung, info = "") {
      if (bedingung) g.ok++;
      else { g.nok++; g.fehlschlaege.push(text + (info ? ` – ${info}` : "")); }
      console.log(`  ${bedingung ? "✓" : "✗"} ${text}${info !== "" ? "  – " + info : ""}`);
    },
    gleich(text, ist, soll) { const a = JSON.stringify(ist), b = JSON.stringify(soll); g.pruefe(text, a === b, a === b ? "" : `ist ${a}, soll ${b}`); },
    abschnitt(text) { console.log(`  == ${text}`); },
  };
  console.log(`\n### ${titel}`);
  return g;
}

import { defineConfig, type Plugin } from "vite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { APP_ID, HTML } from "./src/texte.ts";
// Gemeinsame Kopfleiste und Fußzeile (Kopie aus ../dusberger-com, nicht von Hand ändern) – für {{kopfleiste}} und {{fuss}}
import { fussHtml, kopfHtml } from "./src/gemeinsam/kopf/kopf.ts";

const WURZEL = import.meta.dirname;

// npm run build → dist-web/ (öffentlich unter https://video.dusberger.com/, Hosting auf Vercel)
export default defineConfig({
  base: "/",
  publicDir: "web/public",
  plugins: [texteEinsetzen(), serviceWorkerErzeugen()],
  worker: { format: "es" },
  build: {
    target: "esnext",
    outDir: "dist-web",
    emptyOutDir: true,
    assetsInlineLimit: 0, // nichts als data:-URL einbetten (CSP, Worker als eigene Datei)
    modulePreload: false,
    chunkSizeWarningLimit: 1000,
  },
});

function htmlMaskieren(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
}

/** Ersetzt {{name}} in index.html. Unbekannte Platzhalter = Build-Fehler. */
function texteEinsetzen(): Plugin {
  const lizenz = (pfad: string) => htmlMaskieren(readFileSync(resolve(WURZEL, pfad), "utf8").trim());
  const zusatz: Record<string, string> = {
    mediabunnyVersion: JSON.parse(readFileSync(resolve(WURZEL, "node_modules/mediabunny/package.json"), "utf8")).version,
    lizenzMediabunny: lizenz("node_modules/mediabunny/LICENSE"),
    lizenzInter: lizenz("src/fonts/OFL-Inter.txt"),
    lizenzOutfit: lizenz("src/fonts/OFL-Outfit.txt"),
    kopfleiste: kopfHtml({ sprache: "de", aktuell: APP_ID }),
  };
  const ersetzen = (s: string): string =>
    s.replace(/\{\{(\w+)\}\}/g, (m, k: string) => {
      if (k === "fuss") {
        return fussHtml({
          aktuell: APP_ID,
          lizenzen: ersetzen(HTML.lizenzen),
          klapp: { id: "datenschutzKurz", titel: "Datenschutz-Hinweis", html: ersetzen(HTML.datenschutzKurz) },
        });
      }
      if (k in HTML) return ersetzen(HTML[k]);
      if (k in zusatz) return zusatz[k];
      throw new Error(`Unbekannter Platzhalter ${m} in index.html`);
    });
  return { name: "seitentexte", transformIndexHtml: { order: "pre", handler: ersetzen } };
}

/**
 * Erzeugt dist-web/sw.js aus web/sw.js: Liste aller eigenen Dateien und eine Versionskennung aus deren Inhalt.
 * Neue Version = neuer Cache-Name → Update beim nächsten Öffnen.
 */
function serviceWorkerErzeugen(): Plugin {
  let outDir = "";
  return {
    name: "service-worker",
    apply: "build",
    configResolved(c) { outDir = resolve(c.root, c.build.outDir); },
    closeBundle() {
      const dateien = (readdirSync(outDir, { recursive: true, withFileTypes: true }))
        .filter((e) => e.isFile() && e.name !== "sw.js" && !e.name.startsWith("."))
        .map((e) => relative(outDir, join(e.parentPath, e.name)).replaceAll("\\", "/")).sort();
      const hash = createHash("sha256");
      for (const d of dateien) hash.update(d).update(readFileSync(join(outDir, d)));
      const sw = readFileSync(resolve(WURZEL, "web/sw.js"), "utf8")
        .replace("self.__VERSION__", JSON.stringify(hash.digest("hex").slice(0, 12)))
        .replace("self.__DATEIEN__", JSON.stringify(dateien));
      if (/self\.__\w+__/.test(sw)) throw new Error("web/sw.js: Platzhalter nicht ersetzt");
      writeFileSync(join(outDir, "sw.js"), sw);
    },
  };
}

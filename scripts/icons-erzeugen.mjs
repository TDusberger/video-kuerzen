// VORLÄUFIG: zeichnet das Familien-Icon „Schlüsselloch“ (wie www.dusberger.com) nach web/public. Sobald dieses Werkzeug
// in dusberger-com (scripts/werkzeug-icons.mjs) aufgenommen ist, werden die dort erzeugten Dateien übernommen, siehe
// pdf-ausfuellen/scripts/icons-erzeugen.mjs. Aufruf: npm run icons (Edge headless, kein Netzabruf).
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ziel = resolve(import.meta.dirname, "../web/public"), r = (n) => +n.toFixed(3);
/** rund = Eckenradius, inhalt = Anteil der Kante für das Motiv (maskable: Schutzzone) */
function svg(kante, rund, inhalt = 1) {
  const s = (kante * inhalt) / 44, x = (kante - 20 * s) / 2, y = (kante - 24 * s) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${kante} ${kante}" width="${kante}" height="${kante}"><rect width="${kante}" height="${kante}" rx="${r(kante * rund)}" fill="#1f3a5f"/>` +
    `<g data-zeichen="schluesselloch" transform="translate(${r(x)} ${r(y)}) scale(${r(s)})"><circle cx="10" cy="8" r="6" fill="#ffffff"/><path d="M6.5 11 L13.5 11 L15 22 L5 22 Z" fill="#ffffff"/></g></svg>\n`;
}
function ico(bilder) {
  const kopf = Buffer.alloc(6 + 16 * bilder.length);
  kopf.writeUInt16LE(1, 2);
  kopf.writeUInt16LE(bilder.length, 4);
  let versatz = kopf.length;
  bilder.forEach(([kante, png], i) => {
    const e = 6 + 16 * i;
    kopf.writeUInt8(kante, e); kopf.writeUInt8(kante, e + 1);
    kopf.writeUInt16LE(1, e + 4); kopf.writeUInt16LE(32, e + 6);
    kopf.writeUInt32LE(png.length, e + 8); kopf.writeUInt32LE(versatz, e + 12);
    versatz += png.length;
  });
  return Buffer.concat([kopf, ...bilder.map(([, png]) => png)]);
}
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const p = await browser.newPage();
  await p.route("**/*", (x) => x.abort());
  const png = async (inhalt, kante) => {
    await p.setViewportSize({ width: kante, height: kante });
    await p.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block}</style>${inhalt}`);
    return p.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: kante, height: kante } });
  };
  const RUND = 96 / 512, FAV = 7 / 32;
  const dateien = {
    "icon.svg": svg(512, RUND), "favicon.svg": svg(32, FAV),
    "icon-512.png": await png(svg(512, RUND), 512), "icon-192.png": await png(svg(192, RUND), 192),
    "icon-maskable-512.png": await png(svg(512, 0, 0.8), 512), "apple-touch-icon.png": await png(svg(180, 0), 180),
    "favicon.ico": ico([[16, await png(svg(16, FAV), 16)], [32, await png(svg(32, FAV), 32)]]),
  };
  for (const [name, inhalt] of Object.entries(dateien)) { writeFileSync(resolve(ziel, name), inhalt); console.log(`✓ ${name}`); }
} finally { await browser.close(); }

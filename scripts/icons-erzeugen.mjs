// Übernimmt das eigene Icon dieses Werkzeugs aus ../dusberger-com/docs/icons/video-kuerzen nach web/public.
// Die Icons aller Werkzeuge werden zentral in dusberger-com erzeugt (dort: npm run werkzeug-icons), damit sie
// erkennbar zur selben Familie gehören. Zeichen: offene Schere an einem kurzen Filmstreifen, Favicon nur die
// Schere. Aufruf: npm run icons.
import { copyFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const quelle = resolve(import.meta.dirname, "../../dusberger-com/docs/icons/video-kuerzen");
const ziel = resolve(import.meta.dirname, "../web/public");
if (!existsSync(quelle)) throw new Error(`Quelle fehlt: ${quelle} – erst in ../dusberger-com „npm run werkzeug-icons“ ausführen`);
for (const d of ["icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.svg", "favicon.ico"]) {
  copyFileSync(resolve(quelle, d), resolve(ziel, d));
  console.log(`✓ ${d}`);
}

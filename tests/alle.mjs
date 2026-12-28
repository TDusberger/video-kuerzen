// Führt alle Tests aus: `npm test` (baut vorher dist-web/ über `pretest`). Die Gruppen laufen nebeneinander in eigenen
// Prozessen, die Geschwindigkeitsmessung danach allein. Eine Gruppe allein: node tests/alle.mjs kern
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROJEKT } from "./hilfen.mjs";
import { alleErzeugen } from "./testvideos.mjs";

const NEBENEINANDER = ["kern", "ausgabe:a", "ausgabe:b", "ausgabe:c", "schnell:a", "schnell:b", "schnell:c", "bedienung", "ansicht", "web"], DANACH = ["bedienung:wiedergabe", "ton", "tempo"];
const GRUPPEN = [...NEBENEINANDER, ...DANACH];
const ERGEBNIS = "@@ERGEBNIS@@";
const [einzeln, kind] = process.argv.slice(2);

if (!existsSync(join(PROJEKT, "dist-web", "index.html"))) {
  console.error("✗ dist-web fehlt – bitte zuerst „npm run build“ ausführen.");
  process.exit(1);
}
if (!kind) await alleErzeugen();

if (einzeln) {
  if (!GRUPPEN.includes(einzeln)) throw new Error(`Unbekannte Gruppe „${einzeln}“ (vorhanden: ${GRUPPEN.join(", ")})`);
  const [datei, teil] = einzeln.split(":");
  const { titel, ok, nok, fehlschlaege } = await (await import(`./${datei}.test.mjs`)).ausfuehren(teil);
  if (kind) console.log(ERGEBNIS + JSON.stringify({ titel, ok, nok, fehlschlaege }));
  else console.log(`${nok ? "✗" : "✓"} ${titel}: ${ok} bestanden, ${nok} fehlgeschlagen${fehlschlaege.map((f) => `\n     – ${f}`).join("")}`);
  process.stdout.write("", () => process.exit(nok ? 1 : 0));
} else {
  const start = Date.now();
  const lauf = (name) => new Promise((fertig) => {
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), name, "kind"], { stdio: ["ignore", "pipe", "pipe"] });
    let aus = "";
    for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", (t) => (aus += t));
    p.on("close", (code) => {
      const [text, json] = aus.split(ERGEBNIS);
      console.log(text.trimEnd());
      fertig(json ? JSON.parse(json.split("\n")[0]) : { titel: name, ok: 0, nok: 1, fehlschlaege: [`Gruppe abgebrochen (Exit-Code ${code}), siehe Ausgabe oben`] });
    });
  });
  const ergebnisse = await Promise.all(NEBENEINANDER.map(lauf));
  for (const n of DANACH) ergebnisse.push(await lauf(n));
  console.log("\n================ Zusammenfassung ================");
  let ok = 0, nok = 0;
  for (const g of ergebnisse) {
    ok += g.ok; nok += g.nok;
    console.log(`${g.nok ? "✗" : "✓"} ${g.titel}: ${g.ok} bestanden, ${g.nok} fehlgeschlagen`);
    for (const f of g.fehlschlaege) console.log(`     – ${f}`);
  }
  console.log(`Gesamt: ${ok} bestanden, ${nok} fehlgeschlagen (${Math.round((Date.now() - start) / 1000)} s)`);
  process.exit(nok ? 1 : 0);
}

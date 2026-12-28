# Video kürzen

Werkzeug für **https://video.dusberger.com/**: Videos kürzen und Teile herausschneiden, auf eine genaue oder ungefähre Länge. Alles läuft im Browser: kein Server-Code, keine Uploads, kein Tracking. Nach dem ersten Besuch funktioniert es auch offline. Weitere Werkzeuge: [www.dusberger.com](https://www.dusberger.com).

## Bedienung

1. **Video öffnen:** MP4, MOV, M4V oder WebM auswählen oder in die Seite ziehen.
2. **Anfang und Ende setzen:** Griffe in der Zeitleiste ziehen, **Anfang hier** / **Ende hier** an der Abspielposition wählen oder Zeiten tippen (`1:05,250`).
3. **Teile herausschneiden:** am ersten Bild des Teils **Herausschneiden ab hier**, am letzten **Bis hier herausschneiden**. Die Liste zeigt alle Schnitte; jeder lässt sich ändern und zurücknehmen.
4. **Ziellänge** eintragen, wenn das Ergebnis genau so lang werden soll. Verschieben Sie dann den Anfang, folgt das Ende, oder umgekehrt. Der Regler teilt auf, wie viel vorn und hinten wegfällt.
5. **Art der Speicherung** wählen, dann **Video erstellen**. Länge und Spuren werden vor dem Herunterladen geprüft.

| | Genaue Länge – mit Neuberechnung | Ungefähre Länge – ohne Neuberechnung |
|---|---|---|
| Schnitte | auf das Bild genau | Enden auf das Bild genau, Anfänge am Schlüsselbild davor |
| Dauer | je nach Länge und Auflösung | wenige Sekunden pro GB |
| Bildqualität | fast wie das Original, einstellbar | unverändert |
| Ergebnis | `<Originalname>-gekuerzt.mp4` (H.264) | MP4 und MOV als MP4, WebM als WebM |

Die kleinen Dreiecke in der Zeitleiste zeigen die Schlüsselbilder. Ist „Ungefähre Länge“ gewählt, zeigt die Zeitleiste orange, was vor einem Abschnitt dazukommt. Liegt in einem herausgeschnittenen Teil kein Schlüsselbild, entfällt dieser Schnitt; die Seite weist darauf hin.

| Taste | Wirkung |
|---|---|
| Pfeiltasten, mit Umschalt | ein Bild bzw. eine Sekunde; auf einem Griff verschieben sie den Griff |
| Leertaste | abspielen / anhalten |
| `Strg+Z` / `Strg+Y` | rückgängig / wiederholen |

Ein Video besteht aus ganzen Bildern. Bei 30 Bildern pro Sekunde sind genau 1:00,000 möglich, bei 29,97 sind es 59,993 Sekunden. Das Werkzeug zeigt die tatsächliche Länge an.

## Was nicht geht

| Fall | Verhalten |
|---|---|
| Format, das der Browser nicht lesen kann (z. B. HEVC ohne Systemunterstützung) | Meldung mit Hinweis zum Umwandeln |
| Schwankende Bildrate | bei „Genaue Länge“ auf eine feste Bildrate gebracht; einzelne Bilder können doppelt vorkommen oder entfallen. Ohne Neuberechnung bleiben die Bildzeiten erhalten |
| Browser ohne WebCodecs | Meldung beim Start |
| Browser ohne AAC-Ausgabe | „Genaue Länge“ ohne Ton, mit Hinweis |

## Entwicklung

Voraussetzung: Node.js 24; für die Tests Microsoft Edge. Ist VLC installiert, kommen Testvideos mit B-Bildern dazu, sonst werden sie übersprungen.

```bash
npm ci
npm run dev        # Entwicklungsserver
npm run build      # Typprüfung, dist-web/, Prüfung der Ausgabe
npm test           # Build und alle Tests (headless); Testvideos entstehen beim ersten Lauf
node tests/alle.mjs bedienung                       # eine Gruppe allein
BROWSER_KANAL=chrome node tests/alle.mjs bedienung  # in Google Chrome
```

| Datei | Aufgabe |
|---|---|
| `src/schnitt.ts` | Schnitte, Ziellänge, Kopplung (ohne Browser testbar) |
| `src/raster.ts` | Bildraster der Datei |
| `src/ton.ts`, `src/aac.ts` | Ton passend zum Bild schneiden, Blenden, AAC |
| `src/quelle.ts`, `src/vorschau.ts` | Datei lesen, Vorschau, Vorschaubilder, Hüllkurve |
| `src/ausgabe.ts`, `src/ziel.ts` | Ergebnis neu berechnen, schreiben, prüfen |
| `src/schnell.ts`, `src/kopieren.ts` | Plan und Kopieren ohne Neuberechnung |
| `src/arbeiter.ts` | Web Worker für alle Rechenarbeit |
| `src/main.ts`, `src/zeitleiste.ts` | Oberfläche |
| `src/gemeinsam/kopf/` | gemeinsamer Kopf und Fuß, Kopie aus dusberger-com; nicht hier ändern |

## Lizenz

[MIT](LICENSE). Enthält [Mediabunny](https://mediabunny.dev) (MPL-2.0) sowie die Schriften Inter und Outfit (SIL OFL 1.1).

# Bericht: Video kürzen, Auftrag 02 (zweiter Speicherweg)

Stand: 28.12.2026. Beim Speichern gibt es jetzt zwei Wege: „Genaue Länge – mit Neuberechnung“ (Vorgabe) und „Ungefähre Länge – ohne Neuberechnung“. Nichts ist committet, die anderen Projekte sind unverändert.

- **Tests:** 371 Prüfungen (Stand Nachtrag am Ende) in Microsoft Edge, alle bestanden. Die bisherigen Prüfungen des genauen Wegs sind weiter grün.
- **Geschwindigkeit ohne Neuberechnung:** 3 bis 7 Sekunden pro GB. Der genaue Weg braucht rund 7 bis 10 Sekunden pro Minute Video in 1080p.
- **Ton-Versatz ohne Neuberechnung:** höchstens ein halbes Tonpaket (rund 10 bis 12 ms), gemessen bis 9,3 ms.
- **Nicht geprüft:** Firefox und Safari, echte Kameradateien, HEVC.

## Der schnelle Weg

### Was die Seite zeigt

- Beide Zeilen nennen die Länge, die tatsächlich entsteht, und die geschätzte Dauer. Sie ändern sich mit jedem Schnitt.
- Die Rechenzeit des genauen Wegs wird nach dem Öffnen kurz auf dem Gerät gemessen. In der Probe waren es 8 s geschätzt und 7,4 s tatsächlich. Nach jedem Speichern zählt der echte Wert.
- Weichen die Längen ab, steht der Grund darunter.
- Kleine Dreiecke in der Zeitleiste markieren die Schlüsselbilder. Beim schnellen Weg ist orange, was vor einem Abschnitt dazukommt. „Geschnittene Fassung abspielen“ spielt dann genau das, was gespeichert wird.
- Auflösung und Qualität sind beim schnellen Weg ausgegraut, mit Hinweis.

### Regeln

| Fall | Verhalten |
|---|---|
| Anfang und Wiedereinstieg nach einem Schnitt | rückt auf das Schlüsselbild davor |
| Ende und Beginn eines Schnitts | auf das Bild genau |
| „Ende folgt“ mit Ziellänge | das Ende wird so gesetzt, dass die Ziellänge trotz der früheren Anfänge erreicht wird |
| „Anfang folgt“ oder „nichts folgt“ | das Ende bleibt stehen, das Ergebnis wird länger |
| Im herausgeschnittenen Teil liegt kein Schlüsselbild | dieser Schnitt entfällt, mit Hinweis |
| Der letzte Abschnitt bestünde nur aus Vorlauf | er entfällt, das Ergebnis wird etwas kürzer als das Ziel |
| Das Ziel ist kürzer als der Vorlauf am Anfang | der gewählte Inhalt bleibt vollständig, das Ergebnis wird länger |

Die Seite zeigt die Länge als exakten Wert („Ergebnis 1:03,267“) statt „ca. 1:03“, weil sie vorher feststeht.

### Technik

- **Bild:** Die kodierten Pakete werden kopiert, nichts wird dekodiert. MP4 und MOV werden zu MP4, WebM bleibt WebM. Drehung bleibt erhalten.
- **B-Bilder:** Manche Videos speichern Bilder in anderer Reihenfolge, als sie gezeigt werden. Damit das Ende trotzdem auf das Bild genau sitzt, werden nötige Bezugsbilder mitkopiert und in die letzten 0,2 ms des Abschnitts gelegt. Ein Schnittprogramm kann sie als zusätzliche Bilder zählen.
- **Falsche Schlüsselbilder:** Manche Dateien kennzeichnen Bilder als Schlüsselbild, an denen Chrome und Edge nicht neu beginnen können. Eine Stichprobe beim Öffnen erkennt das, und nur echte werden verwendet.
- **Ton:** Tonpakete dauern rund 20 ms und lassen sich nicht teilen. An jeder Nahtstelle geht es mit dem Paket weiter, das am besten passt. Der Versatz summiert sich nicht auf. Blenden gibt es hier nicht.
- **Tonende bei WebM:** Der Ton kann bis zu 30 ms vor dem Bild enden, damit die Datei nicht länger wird als ihr Bild.
- **Unkomprimierter Ton (PCM in MOV):** Er wird als AAC gespeichert und auf das Sample genau geschnitten, weil PCM in MP4 in vielen Programmen nicht läuft.
- **Prüfung:** Das Ergebnis wird vor dem Herunterladen neu eingelesen: Paketzahl, Länge, Spuren und ein Schlüsselbild an jedem Anfang.

## Testergebnisse

Rechner: Ryzen 5 5600X, GeForce GTX 1650, Windows 11, Edge 159 ohne Fenster.

| Gruppe | Bestanden | Inhalt |
|---|---|---|
| Rechenkern | 58 | Schnitte, Kopplung, Ton; neu: Plan ohne Neuberechnung mit 2000 Zufallsfällen |
| Ergebnisdateien, genau | 62 | wie bisher |
| Ergebnisdateien, ohne Neuberechnung | 73 | siehe unten |
| Bedienung und Wiedergabe | 56 | neu: beide Zeilen, ausgegraute Optionen, Markierungen |
| Ansicht | 36 | 375 und 1280 px, Kontrast, Fokus, Fußzeile bei 1920 × 940 |
| Auslieferung | 16 | Build-Prüfung, CSP, Prüfsumme, offline |
| Geschwindigkeit | 9 | beide Wege |

In Google Chrome 159 liefen zusätzlich beide Gruppen „Ergebnisdateien“ und die Bedienung, alles bestanden.

### Ergebnisse ohne Neuberechnung

Jede Datei wurde unabhängig neu eingelesen und Bild für Bild am eingebrannten Zähler geprüft. In allen Fällen stimmten Anfänge, Enden und die angezeigte Länge; bei WebM auf 1 ms, genauer speichert das Format nicht.

| Video | Schlüsselbilder alle | Ton | Größter Ton-Versatz |
|---|---|---|---|
| MP4, 25 Bilder/s | 1 s | AAC | 8,0 ms |
| MP4, 30 | 5 s | AAC | 5,2 ms |
| MP4, 29,97 | 2 s | AAC | 0,3 ms |
| MP4, 29,97 | 1 s | ohne | – |
| MP4 mit B-Bildern, 30 | 2 s | AAC | 9,3 ms |
| WebM, 30 | 1 s | Opus | 6,2 ms |
| WebM, 29,97 | 5 s | Opus | 7,8 ms |
| WebM, 25 | 2 s | ohne | – |
| MOV, 25 | 2 s | PCM zu AAC | 0,0 ms |

Dazu kommen Hochformat, schwankende Bildrate, entfernter Ton und eine Datei mit falsch gekennzeichneten Schlüsselbildern. Die Videos mit B-Bildern entstehen mit VLC, weil kein Browser sie erzeugen kann. Ohne VLC werden diese Fälle übersprungen.

### Geschwindigkeit

| Weg | Gemessen |
|---|---|
| Ohne Neuberechnung, 1,18 GB | 5,6 bis 8,6 s, also 4,8 bis 7,3 s pro GB |
| Ohne Neuberechnung, 3,63 GB (einmalig, von Hand) | 11,1 s, also 3,1 s pro GB |
| Mit Neuberechnung, 1080p nach 1080p | 7,4 bis 10,4 s pro Minute Video |
| Mit Neuberechnung, 1080p nach 720p | 5,9 bis 6,1 s pro Minute Video |

Beim 3,63-GB-Lauf brauchte der größte Browserprozess höchstens rund 610 MB Arbeitsspeicher.

## Bibliotheken

Keine neuen Bibliotheken.

| Paket | Version | Lizenz | Größe im Werkzeug |
|---|---|---|---|
| Mediabunny | 1.66.8 | MPL-2.0 | Worker 493 KB (129 KB gzip) einschließlich eigenem Code, dazu 8 KB Hilfsworker |
| Inter, Outfit | – | OFL 1.1 | 98 KB |

Insgesamt werden 722 KB ausgeliefert, vorher 680 KB. Nur für Entwicklung und Tests: Vite (MIT), TypeScript, playwright-core und @vercel/routing-utils (Apache-2.0).

## Grenzen

- **Firefox und Safari** sind ungetestet, ebenso **HEVC** und **echte Kameraaufnahmen**. Bei HDR-Videos ist nicht geprüft, ob alle Farbangaben erhalten bleiben.
- **Ton an Nahtstellen:** Ohne Blenden kann ein kurzes Geräusch hörbar sein. Nach Gehör geprüft ist das nicht.
- **Speicherplatz:** Edge meldete im Test pauschal rund 10 GB als verfügbar. Größere Ergebnisse lehnt das Werkzeug deshalb vorab ab. Im privaten Fenster bewilligt der Browser weniger; dann bricht das Speichern mit einer klaren Meldung ab. Diese Meldung ist neu und gilt für beide Wege.
- **Falsch gekennzeichnete Schlüsselbilder:** Bei solchen Dateien liest das Werkzeug beim Öffnen alle betroffenen Bilder. Bei mehreren GB kann das Öffnen dann merklich dauern.
- Die Grenzen des genauen Wegs gelten weiter: feste Bildrate, Stereo, Qualitätsverlust durch das Neuberechnen.

## Offene Punkte

1. **Echte Aufnahmen ausprobieren:** je ein Video von iPhone, Android und einer Kamera, mit beiden Wegen. Dabei auch auf den Ton an den Schnittstellen hören.
2. **Kurzbeschreibung für `apps.ts` in dusberger-com:** „Videos kürzen und Teile herausschneiden – auf eine genaue oder ungefähre Länge.“
3. **Aufnahme in dusberger-com:** Adresse, Status „live“ und `quellcode` eintragen, dann das Kopf-Modul neu verteilen. Erst danach zeigt die Fußzeile „Quellcode (MIT)“.
4. **Icon:** Eingebaut ist vorläufig das Schlüsselloch der Familie. Vorschlag für das Abzeichen: eine offene Schere an einem kurzen Filmstreifen, bei 16 px nur die Schere.
5. **`npm audit`** meldet zwei Einträge der Stufe „high“ in `path-to-regexp` (über `@vercel/routing-utils`). Das läuft nur im Testserver und wird nicht ausgeliefert.

## Nachtrag: kein Ton beim Abspielen

**Ursache:** ein Programmierfehler in der Vorschau (`src/vorschau.ts`), nicht das Format des Videos. Der Worker schickt den Ton in kurzen Stücken an die Seite. Dabei gibt er den Speicher ab, und die Länge des Stücks steht danach auf 0. Genau diese Länge wurde aber erst nach dem Abschicken gelesen, um den Zeitpunkt des nächsten Stücks zu berechnen. Alle Stücke bekamen so denselben Zeitpunkt: ein kurzer Knall beim Start, dann Stille.

**Betroffen** war die Vorschau bei jedem Video mit Ton seit der ersten Fassung, normal und geschnitten. Gespeicherte Dateien waren nicht betroffen. Die Tests hatten es nicht gefunden, weil sie Bild und gespeicherte Dateien prüften, aber nie den Tonausgang der Vorschau.

**Behoben und ergänzt**
- Die Länge wird vor dem Abschicken gelesen.
- Gibt der Browser die Tonausgabe nicht frei oder lässt sich der Ton mittendrin nicht lesen, steht das über den Abspielknöpfen. Auf ein langsam startendes Tongerät (Bluetooth) wartet die Vorschau jetzt 4 statt 1 s.
- Ist die Haupttonspur nicht lesbar, wird die nächste lesbare genommen, mit Hinweis. Ist keine lesbar, sagt die Seite das und nennt einen Ausweg.
- „Dateiinfo: Tonspuren“ zeigt je Spur Codec, Profil, Abtastrate, Kanäle und Startversatz, dazu den Zustand der Tonausgabe.

**Weitere vermutete Ursachen:** Die Autoplay-Sperre war es nicht, der Ausgang lief. Ein `<video>`-Element, das stumm sein könnte, benutzt die Vorschau nicht.

**Geprüft:** Die neue Testgruppe „Ton am Ausgang“ (61 Prüfungen) misst den Pegel direkt vor dem Lautsprecher, normal und geschnitten, und vergleicht die Pieptöne mit dem gezeigten Bild. Mit dem alten Fehler schlägt sie fehl. Neue Testvideos: Handy-Video mit Drehung und 48 kHz mono, Ton 1,6 s später und 0,5 s früher als das Bild, zwei Tonspuren mit nicht lesbarer erster, HE-AAC, beschädigter Ton. Dateien aus beiden Speicherwegen klingen im `<video>`-Element, zehn davon auch in VLC geprüft. `npm test`: 371 Prüfungen in Edge bestanden; die Tongruppe auch in Chrome. Ausgeliefert werden jetzt 726 KB.

**Grenzen:** Das HE-AAC-Testvideo ist nachgebildet (AAC mit 24 kHz, als HE-AAC gekennzeichnet), weil hier kein echter HE-AAC-Encoder verfügbar war. Beim genauen Weg lag der Ton dort 21 ms, beim schnellen 18 ms neben dem Bild. Eine echte Aufnahme wurde nicht geprüft.

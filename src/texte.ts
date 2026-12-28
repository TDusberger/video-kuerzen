// Feste Teile der Seite: ersetzt beim Build die Platzhalter {{name}} in index.html (vite.config.ts).
// Die Fußzeile selbst kommt aus dem Kopf-Modul (fussHtml); Impressum und Datenschutzerklärung stehen zentral auf
// www.dusberger.com.

/** Id dieses Werkzeugs in src/gemeinsam/kopf/apps.ts. */
export const APP_ID = "video";

export const HTML: Record<string, string> = {
  /** Inhalt des Klappfelds „Datenschutz-Hinweis“ in der gemeinsamen Fußzeile (fussHtml, Option klapp). */
  datenschutzKurz: `
    <p>Ihr Video wird nur in diesem Browser verarbeitet und nicht übertragen. Schnitte und Einstellungen werden nicht gespeichert; beim Schließen der Seite sind sie weg.</p>
    <p>Nur für große Ergebnisse legt der Browser auf diesem Gerät eine Zwischendatei in seinem privaten Speicher an. Sie wird beim nächsten Speichern oder Öffnen eines Videos gelöscht, spätestens beim nächsten Besuch dieser Seite.</p>
    <p>Das gespeicherte Video enthält keine Zusatzangaben der Vorlage wie Aufnahmeort oder Gerät.</p>
    <p>Damit das Werkzeug auch offline geht, speichert der Browser die Programmdateien dieser Seite. Ihre Dateien gehören nicht dazu.</p>
    <p>Beim Aufruf der Seite fallen beim Hoster technische Zugriffsdaten an, siehe <a href="https://www.dusberger.com/datenschutz/" target="_blank" rel="noopener">Datenschutzerklärung</a>.</p>`,
  /** Inhalt von „Lizenzen“ in der gemeinsamen Fußzeile (fussHtml, Option lizenzen). */
  lizenzen: `
  <ul class="lizenzliste">
    <li><p><b>Mediabunny</b> {{mediabunnyVersion}} (Videodateien lesen und schreiben), © Vanilagy und Mitwirkende – Mozilla Public License 2.0. Unverändert verwendet; Quellcode: npm-Paket „mediabunny“, Version {{mediabunnyVersion}}.</p>
    <pre class="lizenztext" tabindex="0">{{lizenzMediabunny}}</pre></li>
    <li><p><b>Inter</b> (Text dieser Seite) – SIL Open Font License 1.1</p>
    <pre class="lizenztext" tabindex="0">{{lizenzInter}}</pre></li>
    <li><p><b>Outfit</b> (Überschriften) – SIL Open Font License 1.1</p>
    <pre class="lizenztext" tabindex="0">{{lizenzOutfit}}</pre></li>
  </ul>`,
};

# Anforderungen

Was Loxone2MQTT können muss. Jeder Punkt ist prüfbar, die Nummern bleiben fest. Neue Punkte kommen ans Ende ihres Abschnitts. „(Annahme)“ heißt: aus Code oder Dokumentation abgeleitet, vom Auftraggeber nicht ausdrücklich verlangt.

Ergänzend gelten [DECISIONS.md](../DECISIONS.md) (Entscheidungen) und [LESSONS.md](../LESSONS.md) (bekannte Fehlerquellen, L01 bis L37).

## 1 Loxone → Home Assistant

- **A1.1** Ein angehakter Loxone-Baustein erscheint über MQTT Discovery von selbst als Gerät in Home Assistant und lässt sich von beiden Seiten schalten.
- **A1.2** Unterstützt werden die Bausteinarten, die die README unter „Unterstützte Geräte“ nennt. Unbekannte Bausteine werden angezeigt, lassen sich aber nicht auswählen. (Annahme)
- **A1.3** Nach dem Abwählen ist das Gerät in Home Assistant vollständig verschwunden, auch wenn der Broker beim Abwählen nicht erreichbar war.

## 2 Home Assistant → Loxone

- **A2.1** Angehakte Geräte aus Home Assistant lassen sich in Loxone anzeigen und schalten.
- **A2.2** Der Weg ist je Gerät wählbar: direkt mit einem vorhandenen Baustein verbinden oder als XML-Vorlage.
- **A2.3** Der XML-Export enthält alle für die Vorlage angehakten Geräte und die selbst angelegten Ein- und Ausgänge. Die Dateien lassen sich in Loxone Config importieren.
- **A2.4** Loxone2MQTT ändert nie selbst das Programm des Miniservers.

## 3 Auswahl und eigene Ein- und Ausgänge

- **A3.1** Übertragen wird nur, was angehakt ist.
- **A3.2** „Alle auswählen“ gibt es für die ganze Liste und für die gerade gefilterte Ansicht.
- **A3.3** Türen, Tore, Schlösser und Alarmanlagen werden von „Alle auswählen“ nicht erfasst und müssen einzeln bestätigt werden.
- **A3.4** In der Oberfläche lassen sich eigene virtuelle Ein- und Ausgänge anlegen und mit einer Entität oder einem MQTT-Thema verknüpfen.

## 4 Zuverlässigkeit

- **A4.1** Nach dem Ausfall von Miniserver, Broker oder Home Assistant verbindet sich die App von selbst wieder, ohne Begrenzung der Versuche. Ausnahmen sind abgelehnte Anmeldungen (L05, L06).
- **A4.2** Nach jedem Neustart gilt der tatsächliche Zustand des Geräts in Home Assistant. Kein Neustart schaltet etwas ungewollt.
- **A4.3** Schalten führt zu keinem Hin und Her zwischen beiden Seiten.
- **A4.4** Zu jeder Nummer in `LESSONS.md` gibt es einen Test, der die Nummer im Namen trägt.
- **A4.5** 500 Bausteine lassen sich auf einmal auswählen und sind nach einem gemeinsamen Neustart aller Teile nicht doppelt vorhanden. (Annahme)

## 5 Sicherheit

- **A5.1** Passwörter, Tokens und Schlüssel stehen weder im Protokoll noch im Repository, und die Oberfläche bekommt sie nicht ausgeliefert. Ausnahme ist der Vorlagen-Schlüssel in der Ausgangsvorlage und in der Sicherung (Entscheidung 23).
- **A5.2** Der Befehlsport nimmt nur Befehle mit gültigem Schlüssel und nur für freigegebene Geräte an. (Annahme)
- **A5.3** In der App-Variante ist die Oberfläche nur über Ingress erreichbar. Bei Docker schützt sie `UI_PASSWORD`, ohne Passwort erscheint ein Hinweis. (Annahme)
- **A5.4** Gespeicherte Passwörter und Tokens gehen nur an die Adresse, für die sie eingegeben wurden. Bei anderer Adresse, anderem Port oder anderem Protokoll verlangt die App sie neu: beim Verbindungstest, beim Speichern und nach dem Einspielen einer Sicherung. (Annahme, aus O11)

## 6 Oberfläche

- **A6.1** Die Oberfläche gibt es vollständig auf Deutsch und Englisch.
- **A6.2** Ersteinrichtung, Auswahl und beide Wege nach Loxone lassen sich ohne Anleitung bedienen: Jeder Schritt nennt, was als Nächstes zu tun ist, und jede Fehlermeldung nennt Ursache und Abhilfe.
- **A6.3** Alle Ansichten sind am PC und am Handy bedienbar, ohne seitliches Scrollen der ganzen Seite. (Annahme: geprüft bei 1280 und 360 Pixel Breite)
- **A6.4** Die Oberfläche funktioniert ohne Internet. (Annahme)

## 7 Installation und Dokumentation

- **A7.1** Die App lässt sich über die Adresse des Repositorys in Home Assistant installieren, erscheint in der Seitenleiste und findet MQTT und Home Assistant ohne Eingabe.
- **A7.2** Dasselbe Image läuft als eigenständiger Docker-Container, auf amd64 und aarch64.
- **A7.3** `ANLEITUNG.md` führt vom frisch installierten Home Assistant bis zur funktionierenden Verbindung, samt Mosquitto, MQTT und Loxone-Benutzer.
- **A7.4** Nichts in Dokumentation oder Oberfläche behauptet, dass etwas am echten Miniserver oder in Loxone Config funktioniert, solange es dort niemand getestet hat.
- **A7.5** Code, Texte und Gestaltung sind eigenständig und nicht aus anderen Projekten übernommen.

## Offene Punkte

- **O1** Der Test am echten Miniserver und in Loxone Config steht aus, Ablauf in [CHECKLIST.md](../CHECKLIST.md). Bis dahin sind A1.1, A2.1, A2.3, A4.1 und A4.2 nur am nachgebauten Miniserver geprüft.
- **O2** Es fehlen: Generation und Firmware des Miniservers, eine echte `LoxAPP3.json` und eine in Loxone Config gespeicherte Vorlage zum Vergleich. Vor dem Einchecken sind private Angaben zu entfernen.
- **O3** Die Menünamen von Loxone Config in der Oberfläche sind nicht bestätigt.

Mängel aus der Abnahme vom 29.12.2026 (Stand ae357b5, nicht bestanden). Pfade ab `loxone2mqtt/`.

Wichtig, vor dem Test am echten Miniserver beheben:

- **O4** (A3.3) Ein Schloss wird ohne Bestätigung schaltbar: eigenen Ein-/Ausgang mit einer Steckdose verbinden, dann über „Bearbeiten“ ein Schloss als Ziel wählen und speichern. Die Verknüpfung bleibt ohne Rückfrage aktiv, direkt und über Vorlage. Wird das Ziel sensibel, muss auch der Server eine Bestätigung verlangen oder die Verknüpfung bis dahin abschalten. Laut Code gilt das auch, wenn nur die Richtung auf Schreiben wechselt (nicht ausprobiert). Stellen: `src/actions.ts` `ownSave`, `ui/flows.tsx` `Own`.
- **O5** (A3.3) Übliche Tor- und Türnamen gelten als harmlos: „Garagenöffner“, „Kellertor“, „Doppeltor“, „Tormotor“, „Türmotor“, „Garage öffnen“. Betrifft auch „Alle auswählen“ und die automatische Übernahme. Stelle: `src/mapping/common.ts` `GUARD`.

Klein:

- **O6** Ein Taster mit Visualisierungspasswort ist auswählbar und meldet „ok“, in Home Assistant erscheint aber nichts. Nicht auswählbar machen oder klar sagen, dass nichts übertragen wird. Stelle: `src/mapping/loxone.ts` `displayOnly`.
- **O7** Ein eigener MQTT-Punkt mit dem Namen „Garagentor“ wird ohne Bestätigung aktiv, geprüft wird nur das Ziel. Stelle: `src/app.ts:643`.
- **O8** Der Healthcheck fragt immer Port 8099 ab, auch wenn `UI_PORT` anders gesetzt ist. Nur am Code gesehen. Stelle: `Dockerfile:16`.
- **O9** Nach einer Änderung des Basis-Themas bleibt `loxone2mqtt/bridge/status` auf dem Broker gespeichert.
- **O10** (A3.3) Testlücke: Ohne den Schutz in „Alle auswählen“ (`ui/devices.tsx:84`) oder in der automatischen Übernahme (`src/app.ts:362`) bestehen trotzdem alle Tests.
- **O11** Der Verbindungstest schickt gespeicherte Zugangsdaten auch an eine geänderte Adresse. Bei geänderter Adresse neu eingeben lassen. Nur am Code gesehen. Stelle: `src/actions.ts:88`.

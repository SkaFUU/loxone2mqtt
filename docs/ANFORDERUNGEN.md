# Anforderungen

Was LoxOnMQTT können muss. Jeder Punkt ist prüfbar, die Nummern bleiben fest. Neue Punkte kommen ans Ende ihres Abschnitts. „(Annahme)“ heißt: aus Code oder Dokumentation abgeleitet, vom Auftraggeber nicht ausdrücklich verlangt.

Ergänzend gelten [DECISIONS.md](../DECISIONS.md) (Entscheidungen) und [LESSONS.md](../LESSONS.md) (bekannte Fehlerquellen, L01 bis L37).

## 1 Loxone → Home Assistant

- **A1.1** Ein angehakter Loxone-Baustein erscheint über MQTT Discovery von selbst als Gerät in Home Assistant und lässt sich von beiden Seiten schalten.
- **A1.2** Unterstützt werden die Bausteinarten, die die README unter „Unterstützte Geräte“ nennt. Unbekannte Bausteine werden angezeigt, lassen sich aber nicht auswählen. (Annahme)
- **A1.3** Nach dem Abwählen ist das Gerät in Home Assistant vollständig verschwunden, auch wenn der Broker beim Abwählen nicht erreichbar war.

## 2 Home Assistant → Loxone

- **A2.1** Angehakte Geräte aus Home Assistant lassen sich in Loxone anzeigen und schalten.
- **A2.2** Der Weg ist je Gerät wählbar: direkt mit einem vorhandenen Baustein verbinden oder als XML-Vorlage.
- **A2.3** Der XML-Export enthält alle für die Vorlage angehakten Geräte und die selbst angelegten Ein- und Ausgänge. Die Dateien lassen sich in Loxone Config importieren.
- **A2.4** LoxOnMQTT ändert nie selbst das Programm des Miniservers.
- **A2.5** Wetter-Entitäten aus Home Assistant sind ein eigenes Gerät. Temperatur, Luftfeuchte, Luftdruck und Windgeschwindigkeit kommen als einzelne Zahlen mit Einheit nach Loxone, soweit die Entität sie liefert, die Wetterlage als Text. Eine Vorhersage wird nicht übertragen.
- **A2.6** TV, Verstärker und Lautsprecher (`media_player`) gehen nach Loxone und zurück: Ein/Aus, Lautstärke in %, Stumm, Lauter, Leiser, Wiedergabe, Pause, Stopp, Vor, Zurück, Quelle als Nummer. Nur nach Loxone gehen „Spielt“ und als Text, was gerade spielt.
  - Angeboten wird nur, was das Gerät laut Home Assistant kann. Kann es nicht eingeschaltet werden, wird ein Einschaltbefehl nicht gesendet.
  - Meldet ein bereits übertragenes Gerät im ausgeschalteten Zustand weniger Funktionen, bleiben seine Werte erhalten, auch nach einem Neustart.
  - Eine einmal vergebene Nummer einer Quelle ändert ihre Bedeutung nicht. Neue Quellen werden angehängt.
  - Spielt nichts, steht in Loxone „-“.
- **A2.7** Weitere Arten aus Home Assistant lassen sich übertragen:
  - Schalten oder Stellen: Staubsauger, Mähroboter, Ventile, Warmwasser, Luftbefeuchter, Sirenen, Fernbedienungen (Ein/Aus), Automationen (Ein/Aus), Timer, Zähler, Datum und Uhrzeit aus Helfern (`input_datetime`, als Text).
  - Gruppen werden geschaltet, wenn alle Mitglieder Licht, Lüfter, Schalter oder Ein/Aus-Helfer sind. Andere Gruppen gehen nur nach Loxone.
  - Nur nach Loxone: Personen, Geräte-Tracker, Zonen, Aufgabenlisten, Kalender, Zeitpläne, Updates und Sonnenstand.
- **A2.8** Geräte aus Home Assistant, die sich nicht übertragen lassen (zum Beispiel Kameras), stehen als „Nur Anzeige“ in der Liste, lassen sich nicht anhaken und gelten nie als neu. Reine Dienste wie Sprachausgabe oder Benachrichtigungen werden nicht angezeigt. (Annahme)

## 3 Auswahl und eigene Ein- und Ausgänge

- **A3.1** Übertragen wird nur, was angehakt ist.
- **A3.2** „Alle auswählen“ gibt es für die ganze Liste und für die gerade gefilterte Ansicht.
- **A3.3** Türen, Tore, Schlösser, Alarmanlagen, Ventile und Sirenen werden von „Alle auswählen“ nicht erfasst und müssen einzeln bestätigt werden.
- **A3.4** In der Oberfläche lassen sich eigene virtuelle Ein- und Ausgänge anlegen und mit einer Entität oder einem MQTT-Thema verknüpfen.
- **A3.5** Bei einem eigenen Eingang mit einem Gerät aus Home Assistant lässt sich zusätzlich ein Attribut wählen. Ohne Auswahl gilt wie bisher der Zustand des Geräts, mit Auswahl geht der Wert des Attributs nach Loxone.
  - Typ (Zahl, Ein/Aus, Text), Einheit und Name werden vorgeschlagen und lassen sich ändern.
  - Attribute gehen nur nach Loxone. Für Zustand und Attribut legt man zwei Eingänge an.
  - Eine Änderung nur am Attribut kommt ebenfalls in Loxone an.
  - Fehlt das Attribut oder passt sein Wert nicht zum Typ, wird nichts gesendet und die Oberfläche nennt den Grund.
  - Angeboten werden nur einzelne Werte, keine Listen, und keine Attribute, deren Name auf ein Passwort oder einen Token hinweist. (Annahme)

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
- **A7.6** Das Image für amd64 und aarch64 liegt öffentlich unter `ghcr.io/skafuu/loxonmqtt` und lässt sich ohne Anmeldung laden. GitHub veröffentlicht es bei jeder neuen Version aus `config.yaml` selbst, mit Versionsnummer und `latest`, aber nur vom Branch `release` und nur nach bestandenen Tests. Eine veröffentlichte Version wird nicht überschrieben.
- **A7.7** In beiden README und in `ANLEITUNG.md` öffnet ein Knopf Home Assistant und fügt das Repository nach einer Bestätigung hinzu.
- **A7.8** Home Assistant lädt für die App das fertige Image der Version aus `config.yaml`, statt es zu bauen. Das Image trägt die Kennzeichnung `io.hass.version`, `io.hass.type` und `io.hass.arch` und ist veröffentlicht, bevor die Version auf `main` steht.

## Offene Punkte

- **O1** Ein erster Anwender meldet (Stand 1.1.2027), dass es an seinem echten Miniserver (Gen 2, Firmware 17.3.12.11) funktioniert, ohne Angaben zur Version von LoxOnMQTT und zu den getesteten Funktionen. Der Test nach [TESTPLAN.md](TESTPLAN.md) und der in Loxone Config stehen aus. Bis dahin sind A1.1, A2.1, A2.3, A4.1 und A4.2 nur am nachgebauten Miniserver geprüft.
- **O2** Es fehlen: eine echte `LoxAPP3.json` und eine in Loxone Config gespeicherte Vorlage zum Vergleich. Vor dem Einchecken sind private Angaben zu entfernen.
- **O3** Die Menünamen von Loxone Config in der Oberfläche sind nicht bestätigt.
- **O12** Der Healthcheck mit geändertem `UI_PORT` ist nur am Code geprüft, nicht in einem laufenden Container.
- **O17** Direkte Verbindung: Ignoriert ein Gerät nach schnellem Aus, Ein, Aus nur den letzten Befehl, zeigt Loxone den tatsächlichen Zustand, aber ohne Meldung. Von einem Schalten am Gerät ist das nicht zu unterscheiden.
- **O18** Direkte Verbindung: Antwortet ein Gerät sehr ungleichmäßig (etwa nach 0,7 s und dann erst nach 3,5 s), zeigt Loxone nach schnellem Schalten kurz den falschen Zustand und dann den richtigen. Das Gerät wird nicht falsch geschaltet. Bei langsamen Geräten kann eine Änderung am Gerät direkt danach weiterhin fast 5 s bis Loxone brauchen.
- **O19** Ausgeschriebene Monatsnamen weiterer Sprachen, etwa „29 januari“, gelten als Zahl mit Einheit (`src/own.ts`).
- **O20** Umstieg von Loxone2MQTT: Wurde ein Baustein nach der Sicherung aus dem Loxone-Programm gelöscht, bleibt sein alter Eintrag auf dem Broker.
- **O21** Kein Test merkt es, wenn beim Umstieg nicht mehr auf die ersten Werte gewartet wird (`publish()` in `src/app.ts`).
- **O22** Der Umstieg ist nur am nachgebauten Home Assistant geprüft, nicht als App mit Supervisor.
- **O23** Die Arten aus A2.6 und A2.7 sind nur am nachgebauten Home Assistant und Miniserver geprüft, nicht mit echten Geräten.
- **O24** Ereignis-Entitäten (`event`, etwa Klingel oder Fernbedienungstasten) werden nur angezeigt. Sie melden einen Zeitpunkt statt eines Zustands.
- **O25** Wird ein eigener Punkt von einem Player auf einen anderen umgestellt, übernimmt er, ob sich der alte ein- und ausschalten lässt (`actions.ts`, beim Zielwechsel fehlt `power`). Es betrifft nur Player, die ausgeschaltet keine Fähigkeiten melden: Ein Einschaltbefehl kann bis zum nächsten Einschalten abgelehnt oder vergeblich gesendet werden.

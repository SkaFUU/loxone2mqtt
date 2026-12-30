# Interner Testplan für den echten Miniserver

Hier steht, was bisher nur am nachgebauten Miniserver geprüft ist. Geh von oben nach unten vor. Klappt ein Punkt nicht, notiere die Nummer, was du gesehen hast und die Zeilen aus dem Protokoll (Einstellungen → Protokoll).

**Miniserver:** Gen ___ · Firmware ___ · **Loxone Config:** ___ · **Installation:** App / Docker · **Datum:** ___

## Vorher

- [ ] 0.1 Das Loxone-Programm ist gesichert, ebenso Home Assistant.
- [ ] 0.2 Es gibt einen eigenen Loxone-Benutzer, zunächst nur mit Rechten auf ein paar harmlose Bausteine. Türen, Tore und Alarm bleiben vorerst außen vor.
- [ ] 0.3 Zum Testen stehen ein Schalter in Loxone und eine Steckdose oder Lampe in Home Assistant bereit, bei denen Schalten nichts anrichtet.

## 1 Installation

- [ ] 1.1 App: Sie lässt sich installieren, startet und erscheint in der Seitenleiste.
- [ ] 1.2 Docker: Das Image `ghcr.io/skafuu/loxonmqtt` lässt sich laden und die Oberfläche öffnet sich mit Passwort.
- [ ] 1.3 App: MQTT und Home Assistant sind ohne Eingabe verbunden.

## 2 Verbindung zum Miniserver

- [ ] 2.1 „Verbindung testen“ zeigt Name, Generation und Firmware richtig an.
- [ ] 2.2 Ein falsches Passwort ergibt eine verständliche Meldung. Nur einmal probieren, der Miniserver sperrt sonst.
- [ ] 2.3 Alle freigegebenen Bausteine erscheinen mit richtigem Namen, Raum und Wert. Umlaute stimmen.
- [ ] 2.4 Nach einem Neustart des Miniservers verbindet sich die App von selbst.
- [ ] 2.5 Die Verbindung hält über mindestens zwei Tage.
- [ ] 2.6 Ein neuer Baustein erscheint nach dem Speichern in den Miniserver von selbst als neu.

## 3 Loxone → Home Assistant

- [ ] 3.1 Ein Schalter erscheint in Home Assistant, lässt sich von beiden Seiten schalten und zeigt überall dasselbe.
- [ ] 3.2 Nach dem Abwählen ist er in Home Assistant vollständig verschwunden.
- [ ] 3.3 Dimmer: Ein, Aus und Helligkeit stimmen.
- [ ] 3.4 Lichtsteuerung: „Aus“ schaltet wirklich aus, denn die Nummer der Aus-Stimmung ist nur aus Unterlagen bekannt.
- [ ] 3.5 Lichtsteuerung: Einschalten holt die letzte Stimmung. Einschalten mit Helligkeit endet auf der gewünschten Helligkeit.
- [ ] 3.6 Farblicht: Farbe und Farbtemperatur stimmen, falls vorhanden.
- [ ] 3.7 Beschattung: Auf, Zu, Stopp und Position stimmen. 100 % heißt offen.
- [ ] 3.8 Beschattung: Die Lamellen drehen in die richtige Richtung.
- [ ] 3.9 Raumregelung im Automatikbetrieb: Eine neue Solltemperatur ändert die Komforttemperatur. Prüfe in Loxone, was genau verstellt wurde.
- [ ] 3.10 Raumregelung im Handbetrieb: Die Solltemperatur und der Wechsel der Betriebsart stimmen.
- [ ] 3.11 Zähler: Leistung und Zählerstand haben richtige Werte und Einheiten.

## 4 Home Assistant → Loxone, direkt

- [ ] 4.1 Steckdose mit einem freien Schalter-Baustein verbinden: Der Baustein übernimmt den Zustand der Steckdose, nicht umgekehrt.
- [ ] 4.2 Schalten in der Loxone App schaltet die Steckdose. Schalten in Home Assistant ändert die Anzeige in Loxone.
- [ ] 4.3 Der Baustein erscheint nicht zusätzlich als Gerät in Home Assistant.
- [ ] 4.4 Schnelles mehrfaches Schalten führt zu keinem Hin und Her.

## 5 Home Assistant → Loxone, über die Vorlage

Die Anleitung in der Oberfläche nennt die Menüs von Loxone Config nach bestem Wissen. Notiere bitte, wie sie bei dir wirklich heißen.

- [ ] 5.1 Vorlage erstellen und beide Dateien herunterladen (`VIU_…` für Eingänge, `VO_…` für Ausgänge).
- [ ] 5.2 Loxone Config importiert `VIU_…` ohne Fehler, und die Vorlage lässt sich als virtueller UDP-Eingang einfügen.
- [ ] 5.3 Loxone Config importiert `VO_…` ohne Fehler, und die Vorlage lässt sich als virtueller Ausgang einfügen.
- [ ] 5.4 Namen, Umlaute und Einheiten stimmen. Der UDP-Port und die Adresse der App sind eingetragen.
- [ ] 5.5 Nach dem Speichern in den Miniserver kommt der Status der Steckdose an und bleibt dauerhaft stehen, statt nur kurz aufzublitzen.
- [ ] 5.6 Kommazahlen und negative Werte kommen richtig an, zum Beispiel eine Außentemperatur.
- [ ] 5.7 Ein Schalter am virtuellen Ausgang schaltet die Steckdose ein und aus.
- [ ] 5.8 Ein analoger Ausgang stellt die Helligkeit richtig ein. Prüfe 0, 50 und 100 %.
- [ ] 5.9 Umbenennen in Home Assistant ändert nichts an der Funktion.

## 6 Neustarts

Schalte vorher die Steckdose ein und beobachte, dass sie bei keinem Neustart ungewollt schaltet.

- [ ] 6.1 LoxOnMQTT neu starten
- [ ] 6.2 Home Assistant neu starten
- [ ] 6.3 MQTT-Broker neu starten
- [ ] 6.4 Miniserver neu starten
- [ ] 6.5 Alles stromlos machen und wieder einschalten, falls das bei dir gefahrlos geht
- [ ] 6.6 Danach gibt es keine doppelten Geräte, und alle Zustände stimmen.

## 7 Türen, Tore, Schlösser und Alarm

Erst wenn alles andere passt, und nur mit Sicht auf das Gerät.

- [ ] 7.1 „Alle auswählen“ lässt sie aus. Prüfe in der Liste jede Tür und jedes Tor einzeln.
- [ ] 7.2 Nach der Bestätigung bewegt sich beim Verbinden nichts.
- [ ] 7.3 Öffnen, Schließen und Stopp machen das Richtige.

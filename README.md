# Loxone2MQTT

[English version](README.en.md)

Loxone2MQTT verbindet einen Loxone Miniserver und Home Assistant in beide Richtungen. Was du anhakst, erscheint auf der anderen Seite und lässt sich dort bedienen. Alles andere bleibt, wo es ist.

- **Loxone → Home Assistant:** Ausgewählte Bausteine werden echte Geräte in Home Assistant, mit Raum und Status.
- **Home Assistant → Loxone:** Ausgewählte Geräte werden direkt mit einem vorhandenen Baustein verbunden oder kommen als fertige Vorlage nach Loxone Config.
- **Eigene Ein- und Ausgänge:** Du legst sie in der Oberfläche an und verknüpfst sie mit einem Home-Assistant-Gerät, einem seiner Attribute oder einem MQTT-Thema.

> **Stand:** Loxone2MQTT ist noch jung und bisher nur an einem nachgebauten Miniserver getestet, nicht an einem echten. Sichere vorher dein Loxone-Programm und Home Assistant und fang mit etwas Harmlosem an, zum Beispiel einer Lampe.

## Was du brauchst

- einen Loxone Miniserver im selben Netzwerk
- einen eigenen Loxone-Benutzer für Loxone2MQTT, ohne Zwei-Faktor-Anmeldung und nur mit Rechten auf die gewünschten Bausteine
- Home Assistant mit einem MQTT-Broker und der eingerichteten Integration **MQTT**
- einen Rechner mit amd64 oder aarch64, zum Beispiel einen Raspberry Pi mit 64-Bit-System

## Installation als Home Assistant App

Neu bei Home Assistant? Die [Schritt-für-Schritt-Anleitung](ANLEITUNG.md) beginnt beim frisch installierten Home Assistant, mit Mosquitto, MQTT und dem Loxone-Benutzer.

Apps (früher Add-ons) gibt es nur mit Home Assistant OS.

1. Installiere unter **Einstellungen → Apps** die App **Mosquitto broker**, starte sie und richte die Integration **MQTT** ein.
2. Öffne den App-Store, wähle oben rechts im Menü **Repositorys** und füge diese Adresse hinzu: `https://github.com/SkaFUU/loxone2mqtt`. Oder nimm den Link [Repository hinzufügen](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FSkaFUU%2Floxone2mqtt).
3. Installiere **Loxone2MQTT** aus dem App-Store. Home Assistant baut die App dabei selbst, das kann auf einem Raspberry Pi einige Minuten dauern.
4. Starte die App und schalte **In Seitenleiste anzeigen** ein.

Den Zugang zu Home Assistant und MQTT holt sich die App selbst.

## Installation mit Docker

Im Ordner `loxone2mqtt`, in dem das `Dockerfile` liegt:

```sh
docker build -t loxone2mqtt .
```

```yaml
# compose.yaml
services:
  loxone2mqtt:
    image: loxone2mqtt
    restart: unless-stopped
    ports:
      - "8099:8099"   # Oberfläche
      - "8098:8098"   # Befehle vom Miniserver, nur für Vorlagen
    environment:
      UI_PASSWORD: "bitte-ändern"
    volumes:
      - ./data:/data
```

Starte mit `docker compose up -d` und öffne `http://<Adresse des Rechners>:8099`. Der Browser fragt nach dem Passwort, der Benutzername ist beliebig.

Du trägst dort zusätzlich den MQTT-Broker sowie Adresse und Zugriffstoken von Home Assistant ein.

| Variable | Bedeutung | Vorgabe |
|---|---|---|
| `UI_PASSWORD` | Passwort der Oberfläche. Ohne Passwort kann sie jeder im Netzwerk öffnen. | leer |
| `UI_PORT` | Port der Oberfläche im Container | `8099` |
| `COMMAND_PORT` | Port für Befehle vom Miniserver im Container | `8098` |
| `DATA_DIR` | Ordner für Einstellungen | `/data` |
| `LOG_LEVEL` | `debug`, `info`, `warn` oder `error` | `info` |

## Erste Schritte

1. Trage Adresse, Benutzer und Passwort des Miniservers ein und wähle **Verbindung testen**.
2. Hake unter **Geräte** an, was gemeinsam nutzbar sein soll. Vor dem Übernehmen siehst du, was sich ändert.
3. Bei einem Home-Assistant-Gerät wählst du, wie es nach Loxone kommt:

| Weg | Wann er passt | Was in Loxone Config zu tun ist |
|---|---|---|
| **Direkt verbinden** | Es gibt schon einen passenden Baustein, zum Beispiel einen Schalter. | nichts |
| **Vorlage** | Du willst neue Ein- und Ausgänge für dein Programm. | zwei Dateien importieren, verbinden, ins Gerät speichern |

Loxone2MQTT ändert nie selbst etwas am Programm des Miniservers.

## Unterstützte Geräte

**Aus Loxone:** Schalter, Taster, Dimmer, Lichtsteuerung mit Stimmungen, Farblicht, Beschattung, Tore, Raumregelung, Messwerte, Zähler, Melder, Zahlen, Auswahl und Texte. Unbekannte Bausteine werden angezeigt, aber nicht übertragen.

**Aus Home Assistant:** Schalter, Licht, Rollläden, Klima, Sensoren, Melder, Taster, Szenen, Skripte, Zahlen, Auswahl, Texte, Lüfter, Schlösser, Alarmanlagen und Wetter (aktuelle Werte, keine Vorhersage). Texte gehen nur über **Direkt verbinden**.

**Attribute:** Übertragen wird der Zustand eines Geräts. Brauchst du ein Attribut, etwa den Akkustand, wähle unter **Geräte → Neuer Ein-/Ausgang** das Gerät und darunter das Attribut. Attribute gehen nur nach Loxone.

## Sicherheit

- Türen, Tore, Schlösser und Alarmanlagen werden von **Alle auswählen** nie erfasst und einzeln bestätigt. Erkannt werden sie an Typ und Name. Prüfe deshalb die Vorschau, wenn eines davon einen ungewöhnlichen Namen hat.
- Der Port 8098 nimmt nur Befehle mit einem zufälligen Schlüssel und nur für freigegebene Geräte an. Der Schlüssel steht in der Vorlage für die Ausgänge, gib diese Datei also nicht weiter.
- Mach die Ports 8098 und 8099 nicht aus dem Internet erreichbar.

## Sicherung

In der App-Variante sind die Einstellungen Teil der Home-Assistant-Sicherung. Bei Docker sicherst du den Ordner `data`. Darin liegen auch die Passwörter, behandle ihn also vertraulich. Die Sicherung aus den Einstellungen enthält keine Passwörter.

## Wenn etwas nicht klappt

Die **Übersicht** zeigt, welche Verbindung fehlt und was zu tun ist. Mehr steht im **Protokoll** unter Einstellungen.

| Problem | Lösung |
|---|---|
| Ein Baustein fehlt in der Liste | Gib ihn in Loxone Config für die Visualisierung und für den Benutzer frei und speichere ins Gerät. |
| Werte kommen über die Vorlage nicht an | Vergleiche den UDP-Port im virtuellen Eingang mit dem in den Einstellungen. |
| Befehle kommen über die Vorlage nicht an | Prüfe die Adresse im virtuellen Ausgang. Sie muss auf den Rechner mit Loxone2MQTT zeigen, Port 8098. |
| Der Port 8098 ist schon belegt | Gib bei der App unter **Netzwerk** oder bei Docker einen anderen Port frei, zum Beispiel `9098:8098`. Trage denselben Port in den Einstellungen unter **Vorlagen für Loxone Config → Erweitert** ein und erstelle die Vorlagen neu. |
| Die Adresse der App ist unbekannt | Trage sie in den Einstellungen unter **Vorlagen für Loxone Config → Erweitert** ein. Bei Docker ist das meist nötig. |

Nichts davon hilft? [Melde den Fehler auf GitHub](https://github.com/SkaFUU/loxone2mqtt/issues/new/choose). Entferne vorher Namen, Adressen und Passwörter aus Bildern und Protokoll, denn dort kann jeder mitlesen.

## Entwicklung

Mit Node.js 24, im Ordner `loxone2mqtt`:

```sh
npm ci
npm test            # Tests mit nachgebautem Miniserver, Broker und Home Assistant
npm run typecheck
npm run build
npm run demo        # ganzes System mit nachgebauten Gegenstellen
```

Getroffene Entscheidungen stehen in [DECISIONS.md](DECISIONS.md), Erkenntnisse und die Tests dazu in [LESSONS.md](LESSONS.md).

## Lizenz

[MIT](LICENSE)

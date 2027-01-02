# LoxOnMQTT

*English below.*

## Deutsch

### Vor dem Start

1. Installiere die App **Mosquitto broker**, starte sie und richte die Integration **MQTT** ein.
2. Lege in Loxone Config einen eigenen Benutzer für diese App an, ohne Zwei-Faktor-Anmeldung und nur mit Rechten auf die gewünschten Bausteine.

### Einrichten

1. Starte die App und öffne sie über die Seitenleiste.
2. Trage Adresse, Benutzer und Passwort des Miniservers ein. Home Assistant und MQTT werden automatisch erkannt.
3. Hake unter **Geräte** an, was gemeinsam nutzbar sein soll.

### Geräte nach Loxone bringen

- **Direkt verbinden:** Das Gerät wird mit einem Baustein verbunden, den es im Loxone-Programm schon gibt. Es ist nichts zu importieren.
- **Vorlage für Loxone Config:** Die App erstellt Dateien mit fertigen Ein- und Ausgängen. Du importierst sie selbst, die Anleitung dazu erscheint nach dem Erstellen.

Die App ändert nie etwas am Programm des Miniservers.

### Gut zu wissen

- Türen, Tore, Schlösser, Alarmanlagen, Ventile und Sirenen musst du einzeln bestätigen.
- Schalte TV und Verstärker ein, bevor du sie anhakst. Ausgeschaltet melden viele weder Quellen noch Tasten. Lässt sich ein Fernseher über Home Assistant nicht einschalten, kann es auch Loxone nicht.
- Port 8098 wird nur für Vorlagen gebraucht. Dort kommen die Befehle vom Miniserver an. Änderst du ihn, stelle ihn unter **Netzwerk** und in den Einstellungen der App gleich ein und erstelle die Vorlagen neu.
- Alle Einstellungen sind in der Sicherung von Home Assistant enthalten.
- Ein erster Anwender meldet, dass LoxOnMQTT an seinem echten Miniserver (Gen 2, Firmware 17.3.12.11) funktioniert. Die einzelnen Funktionen sind nur an einem nachgebauten Miniserver geprüft.

## English

### Before you start

1. Install the **Mosquitto broker** app, start it and set up the **MQTT** integration.
2. In Loxone Config, create a separate user for this app, without two-factor login and with rights only to the blocks you want.

### Setting up

1. Start the app and open it from the sidebar.
2. Enter address, user and password of the Miniserver. Home Assistant and MQTT are detected automatically.
3. Under **Devices**, tick what both sides should share.

### Bringing devices to Loxone

- **Direct:** the device is connected to a block that already exists in the Loxone program. There is nothing to import.
- **Template for Loxone Config:** the app creates files with ready-made inputs and outputs. You import them yourself; the instructions appear once the files are created.

The app never changes the program on the Miniserver.

### Good to know

- Doors, gates, locks, alarm systems, valves and sirens must be confirmed one by one.
- Switch TVs and amplifiers on before you tick them. Many report neither sources nor buttons while they are off. If Home Assistant cannot switch a TV on, Loxone cannot either.
- Port 8098 is only needed for templates. Commands from the Miniserver arrive there. If you change it, set the same port under **Network** and in the settings of the app, then create the templates again.
- All settings are part of the Home Assistant backup.
- A first user reports that LoxOnMQTT works on a real Miniserver (Gen 2, firmware 17.3.12.11). The individual functions have only been checked against a simulated one.

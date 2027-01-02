# Loxone und Home Assistant verbinden, Schritt für Schritt

Diese Anleitung beginnt bei einem frisch installierten Home Assistant und endet mit Geräten, die du von beiden Seiten bedienen kannst.

> **Bitte zuerst lesen:** LoxOnMQTT 0.4.0 ist eine frühe Testversion. Installation und Start in Home Assistant sind mit Version 0.1.0 geprüft (Home Assistant 2026.12.3). Ein erster Anwender hat es an einem echten Miniserver (Gen 2, Firmware 17.3.12.11) ausprobiert und meldet, dass es funktioniert. Die einzelnen Funktionen sind aber nur an einem nachgebauten Miniserver geprüft. Teste deshalb zuerst mit den harmlosen Testschaltern aus dieser Anleitung und lass Türen, Tore, Schlösser, Alarmanlage, Ventile und Sirenen vorerst weg.

**So hängt alles zusammen:** LoxOnMQTT läuft in Home Assistant und spricht über das Netzwerk mit dem Miniserver. Seine Geräte meldet es über MQTT an Home Assistant. MQTT ist ein Nachrichtendienst, die Zentrale dafür heißt **Mosquitto**.

| Schritt | Wo |
|---|---|
| [1 Vorbereiten](#1-vorbereiten) | beide |
| [2 Mosquitto installieren](#2-mosquitto-installieren) | Home Assistant |
| [3 MQTT einrichten](#3-mqtt-einrichten) | Home Assistant |
| [4 Testschalter und Benutzer in Loxone anlegen](#4-testschalter-und-benutzer-in-loxone-anlegen) | Loxone Config |
| [5 LoxOnMQTT installieren](#5-loxonmqtt-installieren) | Home Assistant |
| [6 Mit dem Miniserver verbinden](#6-mit-dem-miniserver-verbinden) | LoxOnMQTT |
| [7 Erstes Loxone-Gerät in Home Assistant](#7-erstes-loxone-gerät-in-home-assistant) | LoxOnMQTT |
| [8 Erstes Home-Assistant-Gerät in Loxone](#8-erstes-home-assistant-gerät-in-loxone) | LoxOnMQTT |
| [9 Deine echten Geräte](#9-deine-echten-geräte) | LoxOnMQTT |

Danach: [Vorlage für Loxone Config](#zusatz-vorlage-für-loxone-config) · [Wenn etwas nicht klappt](#wenn-etwas-nicht-klappt) · [Updates](#updates) · [Rückmeldung](#rückmeldung)

Die Menünamen in Home Assistant stammen aus Version 2026.12. In Loxone Config können sie je nach Version etwas anders heißen.

## 1 Vorbereiten

Du brauchst:

- **Home Assistant OS** auf einem Raspberry Pi (64 Bit), Mini-PC oder in einer virtuellen Maschine. Du erkennst es daran, dass es unter **Einstellungen** den Punkt **Apps** gibt (in älteren Versionen **Add-ons**). Fehlt er, läuft Home Assistant in einem Docker-Container. Dann passt diese Anleitung nicht, nimm die [Installation mit Docker](README.md#installation-mit-docker).
- den **Miniserver** im selben Netzwerk und seine IP-Adresse, zum Beispiel `192.168.1.10`
- einen PC mit **Loxone Config** und den Zugang, mit dem du das Programm sonst änderst

Bevor du anfängst:

1. Aktualisiere Home Assistant unter **Einstellungen → System → Updates**.
2. Erstelle unter **Einstellungen → System → Backups** eine Sicherung.
3. Lade in Loxone Config das Programm vom Miniserver und speichere es als Datei auf dem PC. Das ist deine Sicherung.
4. Stelle im Router ein, dass Miniserver und Home Assistant immer dieselbe IP-Adresse bekommen.

## 2 Mosquitto installieren

1. Öffne **Einstellungen → Apps** und wähle **App installieren**.
2. Suche **Mosquitto broker**, öffne ihn und wähle **Installieren**.
3. Wähle **Starten**. Lass **Beim Systemstart starten** eingeschaltet und schalte **Watchdog** ein, damit Mosquitto nach einem Absturz neu startet.
4. Warte ein bis zwei Minuten.

An der Konfiguration von Mosquitto musst du nichts ändern.

## 3 MQTT einrichten

1. Öffne **Einstellungen → Geräte & Dienste**.
2. Oben unter **Entdeckt** erscheint **MQTT**. Wähle **Hinzufügen** und bestätige die Frage, ob Home Assistant sich mit dem Broker der App verbinden soll.
3. Erscheint dort nichts, wähle **Integration hinzufügen**, suche **MQTT** und nimm **Die offizielle Mosquitto-App verwenden** (der genaue Wortlaut kann abweichen).

**Geschafft, wenn** MQTT in der Liste der Integrationen steht und keinen Fehler zeigt.

### Brauche ich einen MQTT-Benutzer?

**Für LoxOnMQTT nicht.** Home Assistant und LoxOnMQTT bekommen ihren Zugang zu Mosquitto automatisch.

Einen Benutzer brauchst du nur, wenn sich später **andere Geräte** selbst bei Mosquitto anmelden, zum Beispiel ein Shelly oder ein ESP:

1. Öffne **Einstellungen → Personen → Benutzer** und wähle **Benutzer hinzufügen**.
2. Nimm einen Namen wie `mqtt-geraete` und ein langes Passwort. `homeassistant` und `addons` sind nicht erlaubt.
3. Lass **Administrator** aus und schalte **Nur lokaler Zugriff** ein.
4. Im Gerät trägst du dann die IP-Adresse von Home Assistant, Port `1883` und diesen Benutzer ein.

## 4 Testschalter und Benutzer in Loxone anlegen

Alles hier machst du in **Loxone Config**.

**Zwei Testschalter**

1. Füge auf einer Seite zwei Bausteine **Schalter** ein und nenne sie `Test Loxone` und `Test Verbindung`. Schließe nichts an, dann kann beim Testen nichts passieren.
2. Gib jedem einen Raum und eine Kategorie und setze in den Eigenschaften den Haken für die **Visualisierung**.

**Eigener Benutzer für LoxOnMQTT**

3. Markiere im Peripheriebaum **Benutzer** und füge oben in der Leiste einen neuen Benutzer hinzu, zum Beispiel `loxonmqtt`. Mit der Taste **F4** kannst du auch danach suchen.
4. Vergib in den Eigenschaften ein langes Passwort. Schreib es dir auf, du brauchst es in Schritt 6.
5. Erlaube den Zugriff über **App/Webinterface**. Zugriff mit Loxone Config, Benutzerverwaltung und die Gruppe **Vollzugriff** braucht er nicht.
6. Schalte für ihn **keine Zwei-Faktor-Anmeldung** ein.
7. Gib ihm das Recht, die beiden Testschalter zu sehen und zu bedienen. Mit **Alle Berechtigungen anzeigen** siehst du, was er darf. Darf er mehr, kommt das meist über eine Gruppe, zum Beispiel **Alle**.

**Speichern**

8. Wähle **In Miniserver speichern**. Der Miniserver startet dabei neu, Licht und Beschattung reagieren kurz nicht.

**Geschafft, wenn** du dich in der Loxone App mit dem neuen Benutzer anmelden kannst und beide Testschalter siehst.

## 5 LoxOnMQTT installieren

1. Öffne in Home Assistant **Einstellungen → Apps → App installieren**.
2. Wähle oben rechts die drei Punkte und dann **Repositorys**.
3. Füge diese Adresse ein und wähle **Hinzufügen**:

   ```text
   https://github.com/SkaFUU/loxonmqtt
   ```

   Statt der Schritte 1 bis 3 kannst du auch auf diesen Knopf klicken und das Hinzufügen in Home Assistant bestätigen:

   [![Repository in Home Assistant hinzufügen](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FSkaFUU%2Floxonmqtt)

4. Schließe das Fenster und suche **LoxOnMQTT**. Fehlt es, wähle im selben Menü **Nach Updates suchen** und lade die Seite neu.
5. Wähle **Installieren**. Home Assistant lädt dabei das fertige Image von GitHub. Lass die Seite offen, bis es fertig ist.
6. Schalte **In Seitenleiste anzeigen** und **Watchdog** ein und wähle **Starten**.

**Geschafft, wenn** links in der Seitenleiste **LoxOnMQTT** steht und sich beim Anklicken die Einrichtung öffnet.

## 6 Mit dem Miniserver verbinden

![Einrichtung mit Adresse, Benutzer und Passwort](docs/einrichtung.png)

1. Trage die IP-Adresse des Miniservers sowie Benutzer und Passwort aus Schritt 4 ein.
2. Wähle **Verbindung testen**. Es erscheinen der Name des Miniservers und die Anzahl der gefundenen Bausteine.
3. Wähle **Weiter**. Bei **MQTT** und **Home Assistant** steht nach kurzer Zeit **Verbunden**. Einzutragen gibt es dort nichts.
4. Wähle **Weiter zu den Geräten**.

Stimmt das Passwort nicht, probiere nicht oft hintereinander. Der Miniserver sperrt die Anmeldung sonst für eine Weile.

## 7 Erstes Loxone-Gerät in Home Assistant

![Liste der Geräte](docs/geraete.png)

*Das Bild zeigt Beispieldaten.*

1. Suche unter **Geräte** nach `Test Loxone` und setze den Haken.
2. Wähle unten **Prüfen**. Du siehst, was sich ändert.
3. Wähle **Übernehmen**.
4. Öffne in Home Assistant **Einstellungen → Geräte & Dienste → MQTT**. Dort gibt es jetzt das Gerät **Test Loxone**.
5. Schalte es in Home Assistant und danach in der Loxone App.

**Geschafft, wenn** beide Seiten immer dasselbe zeigen.

## 8 Erstes Home-Assistant-Gerät in Loxone

Zum Testen legst du in Home Assistant einen Schalter an, an dem nichts hängt:

1. Öffne **Einstellungen → Geräte & Dienste → Helfer** und wähle **Helfer erstellen**.
2. Nimm **Schalter** und nenne ihn `Test HA`.

Jetzt verbindest du ihn mit dem zweiten Testschalter in Loxone:

3. Suche in LoxOnMQTT unter **Geräte** nach `Test HA` und **klicke auf den Namen**, nicht auf den Haken.
4. Wähle **In Loxone verfügbar machen**, dann **Direkt verbinden** und **Weiter**.

   ![Auswahl zwischen direkter Verbindung und Vorlage](docs/weg.png)

5. Wähle als Baustein `Test Verbindung` und dann **Verbinden**.
6. Schalte `Test HA` in Home Assistant und danach `Test Verbindung` in der Loxone App.

**Geschafft, wenn** beide immer dasselbe zeigen. `Test Verbindung` erscheint absichtlich nicht als eigenes Gerät in Home Assistant, er gehört ja schon zu `Test HA`.

Damit läuft die Verbindung in beide Richtungen.

## 9 Deine echten Geräte

**Von Loxone nach Home Assistant**

1. Gib in Loxone Config weitere Bausteine für die Visualisierung und für den Benutzer `loxonmqtt` frei und speichere in den Miniserver.
2. Sie erscheinen danach in LoxOnMQTT mit der Markierung **Neu**. Hake sie an, dann **Prüfen** und **Übernehmen**.

**Von Home Assistant nach Loxone**

1. Lege in Loxone Config für jedes Gerät einen freien Baustein an, zum Beispiel einen **Schalter** für eine Steckdose. Gib ihn frei und speichere.
2. Verbinde beide wie in Schritt 8.

Der Baustein soll frei sein. Gibt dein Loxone-Programm ihm selbst einen Wert vor, arbeiten beide gegeneinander.

**Türen, Tore, Schlösser, Alarmanlage, Ventile und Sirenen** nimmst du erst dazu, wenn alles andere einige Tage zuverlässig läuft. LoxOnMQTT lässt sie bei **Alle auswählen** aus und fragt bei jedem einzeln nach. Teste sie nur, wenn du das Gerät dabei siehst.

Die Testschalter kannst du am Ende wieder löschen. Nimm sie vorher in LoxOnMQTT heraus: Haken entfernen, **Prüfen**, **Übernehmen**.

## Zusatz: Vorlage für Loxone Config

Das brauchst du nur, wenn du viele Werte aus Home Assistant als Ein- und Ausgänge in deinem Loxone-Programm verwenden willst. Zum Anfangen reicht **Direkt verbinden**.

Den Import hat in Loxone Config noch niemand getestet. Sichere vorher dein Programm.

1. Klicke in LoxOnMQTT auf das Gerät und wähle **In Loxone verfügbar machen → Vorlage für Loxone Config → Weiter**.
2. Wähle aus, was du brauchst, und dann **Vorlage erstellen**. Folge danach der Anleitung auf dem Bildschirm:

   ![Anleitung zum Importieren](docs/vorlage.png)

3. Die Datei `VIU_…` gehört zu **Virtuelle Eingänge**, die Datei `VO_…` zu **Virtuelle Ausgänge**. Markiere den passenden Eintrag im Peripheriebaum. Je nach Version heißt der Import **Vordefinierte Geräte** oder **Gerätevorlagen**, darin **Vorlage importieren**.
4. Taucht die Vorlage nach dem Import nicht auf, starte Loxone Config neu.
5. Ziehe die neuen Ein- und Ausgänge auf eine Seite und verbinde sie. Verbinde den Eingang eines Geräts nicht direkt mit dem Ausgang desselben Geräts.
6. Speichere in den Miniserver und wähle in LoxOnMQTT **Ist importiert, jetzt prüfen**.

Die Datei `VO_…` enthält einen geheimen Schlüssel. Gib sie nicht weiter.

## Wenn etwas nicht klappt

Schau zuerst in LoxOnMQTT auf die **Übersicht**. Dort steht, welche Verbindung fehlt und was zu tun ist.

| Problem | Lösung |
|---|---|
| Unter **Einstellungen** gibt es weder **Apps** noch **Add-ons** | Home Assistant läuft ohne Home Assistant OS. Nimm die [Installation mit Docker](README.md#installation-mit-docker). |
| LoxOnMQTT fehlt nach dem Hinzufügen der Adresse | Wähle **Nach Updates suchen** und lade die Seite neu. Die App braucht ein 64-Bit-System. |
| Die Installation bricht ab | Prüfe die Internetverbindung und den freien Speicher und versuche es noch einmal. Die Meldung steht unter **Einstellungen → System → Protokolle**, oben rechts bei **Supervisor**. |
| „In Home Assistant ist kein MQTT-Broker eingerichtet“ | Prüfe, ob **Mosquitto broker** läuft, und starte danach LoxOnMQTT neu. |
| MQTT ist verbunden, aber in Home Assistant erscheint kein Gerät | Die Integration **MQTT** fehlt noch, siehe [Schritt 3](#3-mqtt-einrichten). |
| „Benutzer oder Passwort stimmt nicht“ | Melde dich zum Vergleich in der Loxone App mit demselben Benutzer an. |
| Der Miniserver ist nicht erreichbar | Prüfe die IP-Adresse und ob beide Geräte im selben Netzwerk sind, nicht im Gäste-WLAN. |
| Der Benutzer sieht keine Bausteine, oder einer fehlt | Prüfe in Loxone Config den Haken für die Visualisierung und die Rechte des Benutzers. Speichere danach in den Miniserver. |
| Ein Baustein lässt sich nicht bedienen | Der Benutzer darf ihn nur ansehen, oder er hat ein Visualisierungspasswort. |
| Loxone übernimmt den Wert nicht | Dein Loxone-Programm gibt dem Baustein einen anderen Wert vor. Nimm einen freien Baustein. |
| Die Vorlage überträgt nichts | Siehe [Problemlösung in der README](README.md#wenn-etwas-nicht-klappt). |

**Alles wieder rückgängig machen:** Entferne in LoxOnMQTT alle Haken, übernimm die Änderung und deinstalliere danach die App. Am Loxone-Programm ändert LoxOnMQTT nie etwas. Testschalter, Benutzer und importierte Vorlagen löschst du selbst in Loxone Config.

## Updates

Gibt es eine neue Version, zeigt Home Assistant sie unter **Einstellungen** an. Mach vorher eine Sicherung. Deine Auswahl und die Verbindungen bleiben beim Update erhalten.

### Umstieg von Loxone2MQTT

Bis Version 0.2.1 hieß LoxOnMQTT noch Loxone2MQTT. Für Home Assistant ist es eine neue App, deshalb geht der Umstieg einmalig von Hand. In Loxone Config ist nichts zu ändern.

1. Öffne **Loxone2MQTT** und lade unter **Einstellungen → Sicherung** mit **Herunterladen** deine Sicherung herunter. Sie enthält keine Passwörter.
2. Stoppe Loxone2MQTT und deinstalliere es. Lösche danach unter **Repositorys** die alte Adresse.
3. Installiere LoxOnMQTT wie in Schritt 5.
4. Geh durch die Einrichtung wie in Schritt 6, mit derselben Adresse und demselben Benutzer wie vorher. Wähle noch keine Geräte aus.
5. Wähle unter **Einstellungen → Sicherung** den Punkt **Wiederherstellen** und nimm die Datei aus Punkt 1.
6. Sieh deine Automationen und Dashboards kurz durch. Hast du Geräte in Home Assistant umbenannt oder Räumen zugeordnet, stelle das neu ein.

## Rückmeldung

Klappt etwas nicht, [melde es auf GitHub](https://github.com/SkaFUU/loxonmqtt/issues/new/choose). Dafür brauchst du dort ein kostenloses Konto. Hilfreich sind:

- Modell und Firmware des Miniservers (steht nach **Verbindung testen** da) und die Version von Loxone Config
- bei welchem Schritt es gehakt hat, am besten mit Bildschirmfoto
- Menüs, die bei dir anders heißen als hier
- die Zeilen aus **Einstellungen → Protokoll** in LoxOnMQTT

Auf GitHub kann jeder mitlesen. Bildschirmfotos und Protokoll können Namen von Räumen und Geräten sowie Adressen aus deinem Netzwerk enthalten, mach sie vorher unkenntlich. Passwörter gehören nie hinein.

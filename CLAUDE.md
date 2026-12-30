# LoxOnMQTT

Home-Assistant-App (auch als Docker-Container), die einen Loxone Miniserver und Home Assistant in beide Richtungen verbindet. TypeScript auf Node.js 24, Oberfläche mit Preact.

- Anforderungen und offene Punkte: `docs/ANFORDERUNGEN.md`
- Entscheidungen: `DECISIONS.md`, bekannte Fehlerquellen mit Testnummern: `LESSONS.md`
- Test am echten Miniserver: `docs/TESTPLAN.md`

## Befehle

Im Ordner `loxonmqtt`: `npm ci`, `npm run typecheck`, `npm test`, `npm run build`. `npm run demo` startet alles mit nachgebauten Gegenstellen.

## Projektregeln

- Mit dem Nutzer Deutsch, Code und Commits Englisch, Oberfläche immer Deutsch und Englisch.
- Das Repository ist öffentlich: keine Passwörter, echten Adressen oder privaten Angaben.
- Keinen Code, keine Texte und keine Gestaltung aus anderen Projekten übernehmen.
- Nie behaupten, dass etwas am echten Miniserver oder in Loxone Config funktioniert, solange es dort niemand getestet hat.
- Home Assistant bietet ein Update nur an, wenn `version` in `loxonmqtt/config.yaml` steigt. Neue Version zuerst nach `release` pushen (veröffentlicht das Image), erst wenn das Image ladbar ist nach `main`.

## Arbeitsweise

Eine Session plant und entwickelt. Die Abnahme macht immer der Subagent `abnahme`.

1. **Planen:** Bei größeren Aufgaben zuerst die Anforderungen ergänzen und einen kurzen Plan nennen, dann direkt loslegen. Nachfragen nur, wenn eine Entscheidung schwer rückgängig zu machen ist oder die Anforderung zwei Deutungen zulässt.
2. **Entwickeln:** In kleinen Schritten, mit Tests. Vor der Abnahme müssen Tests, Typprüfung und Build durchlaufen.
3. **Abnehmen:** Nach jeder fertigen Funktion und vor jeder Veröffentlichung `abnahme` starten.
   - Zusammengehörige Schritte als ein Paket abnehmen lassen, nicht jeden Commit einzeln.
   - Kleine, eindeutige Korrekturen (höchstens 2 Dateien und etwa 30 Zeilen, keine neue Funktion, nichts an Bedienablauf, Datenformat, Schaltverhalten oder Sicherheit) sammeln und spätestens vor der Veröffentlichung gemeinsam abnehmen lassen. Reine Textänderungen brauchen keine Abnahme.
   - Im Auftrag stehen nur: was abzunehmen ist, die Nummern der Anforderungen und der Stand in git. Keine Einschätzung, keine Begründung, kein Hinweis auf bekannte Schwächen des Tests.
   - Jede Abnahme ist ein neuer Subagent, nie ein fortgesetzter.
4. **Nachbessern:** Blockierende und wichtige Mängel beheben, dann neu abnehmen lassen: die behobenen Mängel und was die Korrektur berührt. Nach drei erfolglosen Runden anhalten und den Stand berichten.
5. **Berichten:** Das Ergebnis der Abnahme unverändert weitergeben, auch "nicht geprüft". Hältst du einen Mangel für falsch, sag es dazu, statt ihn wegzulassen.
6. **Abschließen:** Nach einem fertigen Paket offene Punkte in `docs/ANFORDERUNGEN.md` eintragen und dem Nutzer sagen, dass er `/clear` ausführen kann.

Nur mit ausdrücklichem Okay des Nutzers: Push, Veröffentlichung, Änderungen an Servern oder Netzwerk, Tests an echten Geräten. Der Subagent testet nie an echten Geräten. Solche Tests macht diese Session und berichtet sie getrennt.

Skills:

- Vor größeren Aufgaben kurz prüfen, ob ein installierter Skill passt, und ihn dann verwenden. In einem Satz sagen, welcher. Passt keiner, ohne Kommentar weitermachen.
- Einen fehlenden Skill nur bei echtem Bedarf vorschlagen, höchstens einmal: Name, Quelle, Nutzen. Fremde Skills nie ohne Zustimmung installieren, vorher Inhalt und Skripte lesen.
- Wiederholt sich ein Ablauf immer wieder, einen eigenen Skill dafür vorschlagen.

Anforderungen und diese Datei:

- Anforderungen konkret und prüfbar schreiben. Nicht "schnell", sondern "lädt in unter 2 Sekunden". Ist etwas schwammig, nachfragen oder als Annahme kennzeichnen.
- Anforderungen werden nicht abgeschwächt, damit eine Abnahme besteht. Das entscheidet der Nutzer.
- Diese Datei kurz halten: nur Regeln, die in jeder Session gelten. Veraltetes nach Rückfrage entfernen.

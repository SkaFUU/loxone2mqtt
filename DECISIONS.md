# Decisions

Decisions taken without asking, newest topics at the end. Each can be changed later.

1. **TypeScript on Node 24.** Node runs the sources directly for tests; esbuild bundles server and UI into a few files.
   One language for both sides, one image for amd64 and aarch64, no native modules. Runtime dependencies: `ws`, `mqtt`, `preact`.
2. **No official Home Assistant base image.** `node:24-alpine` works as an app and as a plain container.
3. **UDP values are always analog** (`key=\v`), also for on/off, because digital UDP commands only give a pulse.
4. **Texts only travel the direct way.** We know of no verified template format for texts, so the UI says so instead of guessing.
5. **Selecting many Home Assistant devices at once uses the template way**, since it fits every device. The direct way is chosen per device.
6. **Home Assistant wins** after every (re)connect of any party: the first value from Loxone is never a command.
7. **Commands over HTTP are ignored** while the Miniserver connection has been lost within the last 5 minutes and for 5 seconds
   after its return, because virtual outputs may fire during its boot.
8. **The login token is kept in memory only** and cancelled at exit. Nothing usable stays behind.
9. **Diagnostic entities are hidden** by default; Settings has a switch for them.
10. **Without a password the plain Docker variant shows a reminder** (`UI_PASSWORD`). In the app variant only Ingress may open the UI.
11. **The Miniserver may use its self-signed address without certificate check** only if the user ticks it.
12. **Entities of the `loxone` integration are not offered** for the way to Loxone, they come from there.
13. **The repository is public** at `github.com/SkaFUU/loxonmqtt`, because Home Assistant installs apps from there. GitHub builds and starts the image on both
    architectures after every push.
14. **The command port in the settings is the one the Miniserver sees.** The program always listens on `COMMAND_PORT` (8098),
    so a container can map it to any other port.
15. **Without a Supervisor "automatic" access means manual**, since there is nobody to ask.
16. **Selections as a number count from 1.** Numbers once given out keep their meaning; new or renamed options get the next number.
17. **A new target temperature from Home Assistant** sets the comfort temperature while the timer runs, and the manual temperature in manual mode.
18. **Switching a lighting controller on uses the last mood**, or the first one that is not "off".
19. **The colour temperature is not written while a lamp is off**, because that would switch it on.
20. **Alarm systems that need a code are only displayed.** We could arm but never disarm them.
21. **A template counts as imported** as soon as a command from it arrives, even if nobody confirmed it.
22. **Keys survive deselecting**, so templates already imported work again later. An own input that changes its type gets a new key.
23. **The backup from the settings page contains the template key but no passwords.** Without the key, imported templates would stop working.
24. **Every press of a button counts**, with at most 10 waiting.
25. **The README exists in German and English**, the internal test plan for the real Miniserver (`docs/TESTPLAN.md`) only in German.
26. **An own input or output is confirmed again when an edit lets it operate a door, gate, lock or alarm system.** The server refuses the edit without the confirmation and saves nothing. Its own name counts too, not only its target. Points that only display something need no confirmation, unless they are directly connected to such a block of the Miniserver (29).
27. **Stored passwords and tokens only go to the address they were entered for.** Another address, port or protocol needs them again, for the connection test, for saving and after restoring a backup.
28. **A protected push button cannot be selected.** Protected blocks are only displayed, and a push button has nothing to display.
29. **Connecting a device directly to a gate, door, lock or alarm system of the Miniserver needs the same confirmation**, because the device in Home Assistant then operates it. Editing the source of such a point asks again. A block that is only read asks nothing.
30. **Whatever is named after a garage, a driveway or a yard counts as a gate**, unless its name says it is something else, such as a light, a socket or a pump. Lights and heating are recognised by their type. A switch called just "Garage" therefore asks once.
31. **An attribute of an entity can be the source of an own input, but only towards Loxone**, because Home Assistant has no general way to set an attribute. Only single values of supported kinds of devices are offered, no lists and nothing whose name suggests a password or token. Type and unit are suggestions, since Home Assistant describes neither. The weather is a device of its own, as everybody needs the same few attributes of it.
32. **The project is called LoxOnMQTT since 0.3.0**, because an older, unrelated project is already named loxone2mqtt. Folder, slug, topics and identifiers changed with it, which was cheap as long as nobody used it on a real Miniserver. Backups under the old name can still be restored. Restoring one also removes the discovery topics of the old app, otherwise every device would exist twice.
33. **The Docker image is published once per version**, by the same workflow that tests it, and it is the tested image itself, not a second build. Changes without a new version stay unpublished, just as Home Assistant offers no update for them.
34. **Home Assistant downloads the published image since 0.3.1** instead of building the app. A new version is therefore pushed to the branch `release` first, which publishes the image, and to `main` only after that. The other way round, Home Assistant would offer an update that cannot be downloaded yet.

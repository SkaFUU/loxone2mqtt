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
13. **Repository address** in `repository.yaml` and `config.yaml` is a placeholder for the likely GitHub location; nothing has been published.
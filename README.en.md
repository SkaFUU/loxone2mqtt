# Loxone2MQTT

[Deutsche Version](README.md)

Loxone2MQTT connects a Loxone Miniserver and Home Assistant in both directions. What you tick appears on the other side and can be operated there. Everything else stays where it is.

- **Loxone → Home Assistant:** selected blocks become real devices in Home Assistant, with room and status.
- **Home Assistant → Loxone:** selected devices are connected directly to an existing block, or reach Loxone Config as a ready-made template.
- **Your own inputs and outputs:** create them in the user interface and link them to a Home Assistant device, one of its attributes or an MQTT topic.

> **Status:** Loxone2MQTT is still young and has only been tested against a simulated Miniserver so far, not a real one. Back up your Loxone program and Home Assistant first, and start with something harmless such as a lamp.

## What you need

- a Loxone Miniserver in the same network
- a separate Loxone user for Loxone2MQTT, without two-factor login and with rights only to the blocks you want
- Home Assistant with an MQTT broker and the **MQTT** integration set up
- an amd64 or aarch64 machine, for example a Raspberry Pi with a 64-bit system

## Installation as a Home Assistant app

Apps (formerly add-ons) are only available with Home Assistant OS.

1. Under **Settings → Apps**, install the **Mosquitto broker** app, start it and set up the **MQTT** integration.
2. Open the app store, choose **Repositories** in the menu at the top right and add this address: `https://github.com/SkaFUU/loxone2mqtt`. Or use the link [Add repository](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FSkaFUU%2Floxone2mqtt).
3. Install **Loxone2MQTT** from the app store. Home Assistant builds the app itself, which can take several minutes on a Raspberry Pi.
4. Start the app and switch on **Show in sidebar**.

The app gets its access to Home Assistant and MQTT by itself.

## Installation with Docker

In the folder `loxone2mqtt` that contains the `Dockerfile`:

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
      - "8099:8099"   # user interface
      - "8098:8098"   # commands from the Miniserver, only for templates
    environment:
      UI_PASSWORD: "please-change"
    volumes:
      - ./data:/data
```

Start it with `docker compose up -d` and open `http://<address of the machine>:8099`. The browser asks for the password; any user name works.

There you also enter the MQTT broker and the address and access token of Home Assistant.

| Variable | Meaning | Default |
|---|---|---|
| `UI_PASSWORD` | Password of the user interface. Without one, anybody in the network can open it. | empty |
| `UI_PORT` | Port of the user interface inside the container | `8099` |
| `COMMAND_PORT` | Port for commands from the Miniserver inside the container | `8098` |
| `DATA_DIR` | Folder for the settings | `/data` |
| `LOG_LEVEL` | `debug`, `info`, `warn` or `error` | `info` |

## First steps

1. Enter address, user and password of the Miniserver and test the connection.
2. Under **Devices**, tick what both sides should share. You see what will change before you apply it.
3. For a Home Assistant device, choose how it gets into Loxone:

| Way | When it fits | What to do in Loxone Config |
|---|---|---|
| **Direct** | There already is a matching block, such as a switch. | nothing |
| **Template** | You want new inputs and outputs for your program. | import two files, connect them, save to the Miniserver |

Loxone2MQTT never changes the program on the Miniserver itself.

## Supported devices

**From Loxone:** switches, pushbuttons, dimmers, lighting controllers with moods, coloured light, shading, gates, room controllers, measured values, meters, digital states, numbers, selections and texts. Unknown blocks are shown but not transferred.

**From Home Assistant:** switches, lights, covers, climate, sensors, binary sensors, buttons, scenes, scripts, numbers, selections, texts, fans, locks, alarm systems and weather (current values, no forecast). Texts only work with the direct way.

**Attributes:** what gets transferred is the state of a device. If you need an attribute, such as the battery level, choose the device under **Devices → New input/output** and then the attribute below it. Attributes only go to Loxone.

## Security

- "Select all" never includes doors, gates, locks and alarm systems; each one is confirmed separately. They are recognised by type and name, so check the preview if one of them has an unusual name.
- Port 8098 only accepts commands with a random key and only for released devices. The key is in the template for the outputs, so do not pass that file on.
- Do not make ports 8098 and 8099 reachable from the internet.

## Backup

In the app variant the settings are part of the Home Assistant backup. With Docker, back up the `data` folder. It also holds the passwords, so keep it confidential. The backup from the settings page contains no passwords.

## If something does not work

The **overview** shows which connection is missing and what to do. The **log** in the settings has more details.

| Problem | Solution |
|---|---|
| A block is missing from the list | Release it for the visualisation and for the user in Loxone Config, then save to the Miniserver. |
| Values do not arrive through the template | Compare the UDP port of the virtual input with the one in the settings. |
| Commands do not arrive through the template | Check the address in the virtual output. It must point to the machine running Loxone2MQTT, port 8098. |
| Port 8098 is already in use | Release another port under **Network** of the app or in Docker, for example `9098:8098`. Enter the same port in the advanced part of the template settings and create the templates again. |
| The address of the app is unknown | Enter it in the advanced part of the template settings. With Docker this is usually necessary. |

None of this helps? [Report the problem on GitHub](https://github.com/SkaFUU/loxone2mqtt/issues/new/choose). Remove names, addresses and passwords from pictures and log first, because anybody can read them there.

## Development

With Node.js 24, in the folder `loxone2mqtt`:

```sh
npm ci
npm test            # tests with a simulated Miniserver, broker and Home Assistant
npm run typecheck
npm run build
npm run demo        # the whole system with simulated counterparts
```

Decisions are recorded in [DECISIONS.md](DECISIONS.md), lessons and their tests in [LESSONS.md](LESSONS.md).

## License

[MIT](LICENSE)

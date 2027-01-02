<p align="center"><img src="loxonmqtt/ui/logo.svg" width="112" alt="LoxOnMQTT logo"></p>

<h1 align="center">LoxOnMQTT</h1>

<p align="center"><b>Loxone and Home Assistant, connected in both directions</b></p>

<p align="center">
  <a href="https://github.com/SkaFUU/loxonmqtt/actions/workflows/check.yml"><img src="https://github.com/SkaFUU/loxonmqtt/actions/workflows/check.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="https://github.com/SkaFUU/loxonmqtt/pkgs/container/loxonmqtt"><img src="https://img.shields.io/badge/Docker-amd64%20%7C%20aarch64-0b4f5e" alt="Docker image for amd64 and aarch64"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0b4f5e" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FSkaFUU%2Floxonmqtt"><img src="https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg" alt="Add the repository to Home Assistant"></a>
</p>

<p align="center"><a href="#installation-as-a-home-assistant-app">Home Assistant app</a> · <a href="#installation-with-docker">Docker</a> · <a href="README.md">Deutsch</a></p>

LoxOnMQTT connects a Loxone Miniserver and Home Assistant in both directions. What you tick appears on the other side and can be operated there. Everything else stays where it is.

- **Loxone → Home Assistant:** selected blocks become real devices in Home Assistant, with room and status.
- **Home Assistant → Loxone:** selected devices are connected directly to an existing block, or reach Loxone Config as a ready-made template.
- **Your own inputs and outputs:** create them in the user interface and link them to a Home Assistant device, one of its attributes or an MQTT topic.

> **Status:** LoxOnMQTT is still young. A first user has tried it on a real Miniserver (Gen 2, firmware 17.3.12.11) and reports that it works. The individual functions, however, have only been checked against a simulated Miniserver so far. Back up your Loxone program and Home Assistant first, and start with something harmless such as a lamp.

![List of devices in LoxOnMQTT](docs/devices.png)

## What you need

- a Loxone Miniserver in the same network
- a separate Loxone user for LoxOnMQTT, without two-factor login and with rights only to the blocks you want
- Home Assistant with an MQTT broker and the **MQTT** integration set up
- an amd64 or aarch64 machine, for example a Raspberry Pi with a 64-bit system

## Installation as a Home Assistant app

Apps (formerly add-ons) are only available with Home Assistant OS.

1. Under **Settings → Apps**, install the **Mosquitto broker** app, start it and set up the **MQTT** integration.
2. Click this button and confirm in Home Assistant that you want to add the repository:

   [![Add the repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FSkaFUU%2Floxonmqtt)

   Or open the app store, choose **Repositories** in the menu at the top right and add `https://github.com/SkaFUU/loxonmqtt`.
3. Install **LoxOnMQTT** from the app store. Home Assistant downloads the finished image from GitHub.
4. Start the app and switch on **Show in sidebar**.

The app gets its access to Home Assistant and MQTT by itself.

## Installation with Docker

The ready-made image for amd64 and aarch64 is on GitHub under [Packages](https://github.com/SkaFUU/loxonmqtt/pkgs/container/loxonmqtt). Create this file in a new folder:

```yaml
# compose.yaml
services:
  loxonmqtt:
    image: ghcr.io/skafuu/loxonmqtt:latest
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

**Updating:** `docker compose pull`, then `docker compose up -d`. The settings stay in the `data` folder. To stay on a certain version, replace `latest` with its number, for example `0.4.0`.

## First steps

1. Enter address, user and password of the Miniserver and test the connection.
2. Under **Devices**, tick what both sides should share. You see what will change before you apply it.
3. For a Home Assistant device, choose how it gets into Loxone:

| Way | When it fits | What to do in Loxone Config |
|---|---|---|
| **Direct** | There already is a matching block, such as a switch. | nothing |
| **Template** | You want new inputs and outputs for your program. | import two files, connect them, save to the Miniserver |

LoxOnMQTT never changes the program on the Miniserver itself.

## Supported devices

**From Loxone:** switches, pushbuttons, dimmers, lighting controllers with moods, coloured light, shading, gates, room controllers, measured values, meters, digital states, numbers, selections and texts. Unknown blocks are shown but not transferred.

**From Home Assistant:**

- **Lights, switches and sensors:** lights, switches, buttons, fans, sensors, binary sensors, covers, valves, sirens, locks and alarm systems
- **Climate:** climate, water heaters, humidifiers, weather (current values, no forecast) and the position of the sun
- **TVs, amplifiers and speakers:** on/off, volume, mute, playback buttons, source and what is playing
- **Robots:** vacuum cleaners and lawn mowers
- **Presence:** persons, device trackers and zones
- **Helpers and routines:** scenes, scripts, automations (on/off), remotes (on/off), numbers, selections, texts, date and time, timers, counters, schedules, calendars, to-do lists, groups and available updates

Only what the device itself can do is offered. Texts only work with the direct way. Everything else, such as cameras, is listed as **Display only** and cannot be transferred.

**Notes on TVs and amplifiers:**

- Switch the device on before you tick it. Many devices report neither sources nor buttons while they are off.
- Home Assistant can only switch many TVs off. Loxone cannot switch those on either.
- If a new source appears later, the existing ones keep their number.

**Attributes:** what gets transferred is the state of a device. If you need an attribute, such as the battery level, choose the device under **Devices → New input/output** and then the attribute below it. Attributes only go to Loxone.

## Security

- "Select all" never includes doors, gates, locks, alarm systems, valves and sirens; each one is confirmed separately. They are recognised by type and name, so check the preview if one of them has an unusual name.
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
| Commands do not arrive through the template | Check the address in the virtual output. It must point to the machine running LoxOnMQTT, port 8098. |
| Port 8098 is already in use | Release another port under **Network** of the app or in Docker, for example `9098:8098`. Enter the same port in the advanced part of the template settings and create the templates again. |
| The address of the app is unknown | Enter it in the advanced part of the template settings. With Docker this is usually necessary. |

None of this helps? [Report the problem on GitHub](https://github.com/SkaFUU/loxonmqtt/issues/new/choose). Remove names, addresses and passwords from pictures and log first, because anybody can read them there.

## Development

With Node.js 24, in the folder `loxonmqtt`:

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

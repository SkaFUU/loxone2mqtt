# Changelog

## 0.4.0

- TVs, amplifiers and speakers from Home Assistant can be used in Loxone: on/off, volume, mute, playback buttons, source and what is playing. Switch the device on before you tick it, because many report less while they are off. A TV that Home Assistant cannot switch on cannot be switched on from Loxone either
- More kinds of devices: vacuum cleaners, lawn mowers, valves, water heaters, humidifiers, sirens, remotes, automations, timers, counters, date and time, groups, persons, device trackers, zones, to-do lists, calendars, schedules, updates and the sun
- Valves and sirens have to be confirmed one by one, like doors and locks
- Devices that cannot be transferred, such as cameras, are now listed as "Display only" instead of missing

## 0.3.1

- Home Assistant now downloads the finished app instead of building it, which makes installing and updating faster. The app itself has not changed

## 0.3.0

- The project is now called LoxOnMQTT, before it was Loxone2MQTT. For Home Assistant this is a new app: download a backup in the settings of the old one, remove the old app, install the new one, go through its setup with the same Miniserver address and user, and restore the backup in its settings before selecting any devices. The backup contains no passwords
- Backups of Loxone2MQTT can still be restored. The devices of the old app are then removed from Home Assistant, so nothing appears twice. Names or rooms that were changed in Home Assistant have to be set again

## 0.2.1

- After switching several times in quick succession, a change at the device reaches Loxone soon and without a wrong "not accepted" message
- Attributes such as "0x00158d0001" are offered as text instead of a number that never arrives
- Attributes such as `session_energy` of a wallbox can be selected again, and more names of secret ones are left out
- More dates and times such as "2026W3", "29 décembre" or "10 a.m." are no longer read as a number

## 0.2.0

Still tested against a simulated Miniserver only, not yet on a real one or in Loxone Config.

- Own inputs and outputs ask for a confirmation when an edit lets them operate a door, gate, lock or alarm system, and when their name says so
- Connecting a device directly to a gate, door, lock or alarm system of the Miniserver needs a confirmation as well
- More names of doors and gates are recognised, such as "Garagenöffner", "Garagentaster" or "Kellertor". Switches named after a garage, a driveway or a yard ask as well, unless the name says light, socket or the like
- An error while saving the settings is shown next to the save button
- Stored passwords and tokens are no longer sent to a changed address, they have to be entered again
- Protected push buttons can no longer be selected, because nothing of them arrived in Home Assistant
- A changed base topic leaves no old status on the broker
- The health check of the container follows `UI_PORT`
- An own input can use an attribute of a Home Assistant device instead of its state
- Weather from Home Assistant is supported: temperature, humidity, pressure, wind speed and condition
- Own inputs say when their device or topic has not reported a value yet
- The login at the Miniserver is also cancelled when the app ends while renewing it
- After changing the source of an own input, Loxone gets the current value at once
- Texts such as dates or "21,5" are no longer cut to a number, only a number with a unit is read as one
- A value that changes at the same moment as the entity id is no longer missed
- Switching several times in quick succession on a direct connection no longer loses the last command

## 0.1.0

First version. Tested against a simulated Miniserver only, not yet on a real one or in Loxone Config.

- Loxone devices in Home Assistant over MQTT discovery
- Home Assistant devices in Loxone, directly connected to a block or over templates for Loxone Config
- Own inputs and outputs, linked to an entity or an MQTT topic
- User interface in German and English, as a Home Assistant app or a plain Docker container

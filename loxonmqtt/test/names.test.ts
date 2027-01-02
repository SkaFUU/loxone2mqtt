// Which names count as door, gate, lock or alarm system.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guardedDevice, looksGuarded } from '../src/mapping/common.ts';

test('[L36] usual names of doors, gates, locks and alarm systems are recognised', () => {
  for (const n of [
    'Garagenöffner', 'Garagenoeffner', 'Kellertor', 'Doppeltor', 'Tormotor', 'Türmotor', 'Garage öffnen', 'Garage auf', 'Garage schließen', 'Öffne Garage', 'Garagenantrieb',
    'Tiefgarage öffnen', 'Doppelgarage öffnen', 'Doppelgarage auf', 'Garage_öffnen', 'Garage_auf', 'Garage_zu', 'Einfahrt_öffnen', 'Garage1 öffnen', 'Garage1_auf', 'TIEFGARAGE AUF', 'Tiefgarage', 'Doppelgarage Taster',
    'Einfahrt Taster', 'Einfahrt Motor', 'Einfahrt Antrieb', 'Hof Antrieb', 'Hofantrieb', 'Innenhof Taster', 'Garage (Taster)', 'Garage: Taster', 'Taster für Garage', 'Garage Süd Taster', 'Garage Schlüsselschalter', 'Garagenfernbedienung', 'TORSÜD', 'Torwest', 'Garage', 'Garage 2', 'Zufahrt', 'Driveway', 'Garage Lichtschranke',
    'Garagentaster', 'Garage Taster', 'Garage Motor', 'Garagenschalter', 'Garagenrelais', 'Garage Impuls', 'Garagenimpuls', 'Garage_Taster', 'Garage-Taster', 'Garage 2 Taster', 'Garage links Motor', 'Taster Garage', 'Motor Garage',
    'GaragenTaster', 'Garage opener', 'Garage button', 'Garage relay', 'Einfahrt öffnen', 'Einfahrt auf', 'Hof öffnen', 'Bautor', 'Torflügel', 'Torflügel links', 'TorSüd', 'Gartentörl', 'Gartentürl', 'GarageTor',
    'Tor', 'Tor 1', 'Tor_links', 'Tore', 'Toröffner', 'Tortaster', 'Torsteuerung', 'Garagentor', 'Garagentor links', 'Hoftor', 'Gartentor', 'Einfahrtstor', 'Schiebetor', 'Rolltor', 'Sektionaltor',
    'Stalltor', 'Haustor', 'Westtor', 'Werktor', 'Klapptor', 'Autotor', 'Scheunentor', 'Hallentor', 'Haupteingangstor', 'Kellertormotor', 'KELLERTOR', 'Doppeltore',
    'Tür', 'Haustür', 'Haustuer', 'Türkontakt', 'Türmelder', 'Türöffner', 'Kellertüre', 'Terrassentür', 'Türschloss', 'Schloss', 'Schloß', 'Schlösser', 'Riegel', 'Schranke', 'Gartenpforte',
    'Garagenrollladen', 'Garage Rolllade', 'Einfahrt Taster beleuchtet', 'Eingang öffnen', 'Hauseingang öffnen', 'Eingang Summer', 'Entrance buzzer',
    'Alarmanlage', 'Einbruchmeldung', 'Scharfschalten', 'Front door', 'Gate', 'Garage door', 'Open garage', 'Garage open', 'Door lock', 'Burglar alarm', 'Barrier',
    'Ventil', 'Hauptventil Wasser', 'Gasventil', 'Magnetventile', 'Ventil Garage', 'Water valve', 'Valves', 'Sirene', 'Außensirene', 'Siren',
  ]) assert.ok(looksGuarded(n), n);
});

test('[L36] ordinary devices are not held up', () => {
  for (const n of [
    'Lampe', 'Steckdose Küche', 'Ventilator', 'Deckenventilatoren', 'Ventilation', 'Garage Ventilator', 'Monitor', 'Motor', 'Motorsteuerung', 'Rotor', 'Radiator', 'Generator', 'Sektor 1', 'Aktor', 'Projektor', 'Traktor', 'Transistor', 'Adaptor',
    'Raffstore', 'Raffstoren', 'Store Wohnzimmer', 'Storen', 'Sonnenstoren', 'Tortenlicht', 'Storage', 'Licht türkis', 'Türme', 'Türmchen', 'Licht Garage', 'Tiefgarage Licht', 'GarageLicht', 'Garage_Licht', 'Garagenlicht', 'Garagenheizung', 'Garage Steckdose 2', 'Einfahrtsbeleuchtung', 'Garage Kamera', 'Garage Ladestation', 'Eingang Licht', 'Eingang Temperatur', 'Rollladen Bad', 'Bahnhof', 'Lautsprecher', 'Torte', 'Steckdose Garage', 'Gateway', 'Garage Lichtschalter', 'Lichtschalter Garage', 'Garage Licht', 'Garage Temperatur', 'Einfahrt Licht', 'Licht Hof', 'Hofbeleuchtung', 'Störung', 'Fenster öffnen', 'WandSchalter', 'RaffStore Süd', 'Heizung', 'Detector', 'Autor',
  ]) assert.ok(!looksGuarded(n), n);
});

test('[L36] entity ids and topics count too, the name decides about the kind of device', () => {
  assert.ok(looksGuarded('Shelly 3', 'garage_2'));
  assert.ok(looksGuarded('Garage Taster', 'shelly_plug_3'));
  assert.ok(looksGuarded('Garage', 'shelly_plug_3'));
  assert.ok(looksGuarded('Schalter 1', 'haus/tor/set'));
  assert.ok(!looksGuarded('Garage Licht', 'garage_2'));
  assert.ok(!looksGuarded('Shelly 3', 'garage_licht'));
  assert.ok(!looksGuarded('Boiler', 'boiler'));
});

test('[L36] lights and heating named after their place are not held up', () => {
  assert.ok(!guardedDevice('light', 'Garage', 'garage'));
  assert.ok(!guardedDevice('light', 'Einfahrt'));
  assert.ok(!guardedDevice('climate', 'Garage'));
  assert.ok(!guardedDevice('climate', 'Heizkörperventil Bad', 'heizkoerperventil_bad'));
  assert.ok(guardedDevice('climate', 'Türventil'));
  assert.ok(guardedDevice('switch', 'Heizkörperventil'));
  assert.ok(guardedDevice('switch', 'Shelly 4', 'gasventil'));
  assert.ok(guardedDevice('switch', 'Garage'));
  assert.ok(guardedDevice('light', 'Garagentor'));
});

// Which names count as door, gate, lock or alarm system.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksGuarded } from '../src/mapping/common.ts';

test('[L36] usual names of doors, gates, locks and alarm systems are recognised', () => {
  for (const n of [
    'Garagenöffner', 'Garagenoeffner', 'Kellertor', 'Doppeltor', 'Tormotor', 'Türmotor', 'Garage öffnen', 'Garage auf', 'Garage schließen', 'Öffne Garage', 'Garagenantrieb',
    'Garagentaster', 'Garage Taster', 'Garage Motor', 'Garagenschalter', 'Garagenrelais', 'Garage Impuls', 'Garagenimpuls', 'Garage_Taster', 'Garage-Taster', 'Garage 2 Taster', 'Garage links Motor', 'Taster Garage', 'Motor Garage',
    'GaragenTaster', 'Garage opener', 'Garage button', 'Garage relay', 'Einfahrt öffnen', 'Einfahrt auf', 'Hof öffnen', 'Bautor', 'Torflügel', 'Torflügel links', 'TorSüd', 'Gartentörl', 'Gartentürl', 'GarageTor',
    'Tor', 'Tor 1', 'Tor_links', 'Tore', 'Toröffner', 'Tortaster', 'Torsteuerung', 'Garagentor', 'Garagentor links', 'Hoftor', 'Gartentor', 'Einfahrtstor', 'Schiebetor', 'Rolltor', 'Sektionaltor',
    'Stalltor', 'Haustor', 'Westtor', 'Werktor', 'Klapptor', 'Autotor', 'Scheunentor', 'Hallentor', 'Haupteingangstor', 'Kellertormotor', 'KELLERTOR', 'Doppeltore',
    'Tür', 'Haustür', 'Haustuer', 'Türkontakt', 'Türmelder', 'Türöffner', 'Kellertüre', 'Terrassentür', 'Türschloss', 'Schloss', 'Schloß', 'Schlösser', 'Riegel', 'Schranke', 'Gartenpforte',
    'Alarmanlage', 'Einbruchmeldung', 'Scharfschalten', 'Front door', 'Gate', 'Garage door', 'Open garage', 'Garage open', 'Door lock', 'Burglar alarm', 'Barrier',
  ]) assert.ok(looksGuarded(n), n);
});

test('[L36] ordinary devices are not held up', () => {
  for (const n of [
    'Lampe', 'Steckdose Küche', 'Ventilator', 'Monitor', 'Motor', 'Motorsteuerung', 'Rotor', 'Radiator', 'Generator', 'Sektor 1', 'Aktor', 'Projektor', 'Traktor', 'Transistor', 'Adaptor',
    'Raffstore', 'Raffstoren', 'Store Wohnzimmer', 'Storen', 'Sonnenstoren', 'Tortenlicht', 'Storage', 'Licht türkis', 'Türme', 'Türmchen', 'Garage', 'Licht Garage', 'Steckdose Garage', 'Gateway', 'Garage Lichtschalter', 'Lichtschalter Garage', 'Garage Licht', 'Garage Temperatur', 'Einfahrt Licht', 'Licht Hof', 'Hofbeleuchtung', 'Störung', 'Fenster öffnen', 'WandSchalter', 'RaffStore Süd', 'Heizung', 'Detector', 'Autor',
  ]) assert.ok(!looksGuarded(n), n);
});

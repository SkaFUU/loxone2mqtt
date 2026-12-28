import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { setLogSink } from '../src/util/log.ts';
import { SimMiniserver } from './sim/miniserver.ts';

if (!process.env.TEST_LOG) setLogSink(null);

export async function until(what: string, check: () => unknown, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`waited in vain: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function tempDir(): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'l2m-')); }

export const U = {
  socket: '10000001-0000-0001-ffff000000000001',
  lamp: '10000001-0000-0002-ffff000000000002',
  dimmer: '10000001-0000-0003-ffff000000000003',
  temp: '10000001-0000-0004-ffff000000000004',
  window: '10000001-0000-0005-ffff000000000005',
  bell: '10000001-0000-0006-ffff000000000006',
  blind: '10000001-0000-0007-ffff000000000007',
  heating: '10000001-0000-0008-ffff000000000008',
  light: '10000001-0000-0009-ffff000000000009',
  gate: '10000001-0000-0010-ffff000000000010',
  slider: '10000001-0000-0011-ffff000000000011',
  text: '10000001-0000-0012-ffff000000000012',
  strange: '10000001-0000-0013-ffff000000000013',
  secured: '10000001-0000-0014-ffff000000000014',
  viSwitch: '10000001-0000-0015-ffff000000000015',
  alarm: '10000001-0000-0016-ffff000000000016',
};

/** A small house with one block of every supported type. */
export function sampleHouse(): SimMiniserver {
  const m = new SimMiniserver();
  m.rooms = { r1: 'Küche', r2: 'Wohnzimmer', r3: 'Garage' };
  m.cats = { c1: 'Beleuchtung', c2: 'Klima' };
  m.controls = [
    { uuid: U.socket, name: 'Steckdose Küche', type: 'Switch', room: 'Küche', states: { active: 0 } },
    { uuid: U.lamp, name: 'Lampe', type: 'Switch', room: 'Küche', cat: 'Beleuchtung', states: { active: 1 } },
    { uuid: U.dimmer, name: 'Spots', type: 'Dimmer', room: 'Wohnzimmer', states: { position: 40, min: 0, max: 100, step: 1 } },
    { uuid: U.temp, name: 'Temperatur', type: 'InfoOnlyAnalog', room: 'Küche', details: { format: '%.1f°C' }, states: { value: 21.5, error: 0 } },
    { uuid: U.window, name: 'Fenster', type: 'InfoOnlyDigital', room: 'Küche', details: { text: { on: 'offen', off: 'zu' } }, states: { active: 0 } },
    { uuid: U.bell, name: 'Gong', type: 'Pushbutton', room: 'Wohnzimmer', states: { active: 0 } },
    { uuid: U.blind, name: 'Raffstore', type: 'Jalousie', room: 'Wohnzimmer', details: { animation: 0 }, states: { up: 0, down: 0, position: 0.25, shadePosition: 0.5, locked: 0 } },
    { uuid: U.heating, name: 'Heizung', type: 'IRoomControllerV2', room: 'Wohnzimmer', cat: 'Klima', details: { format: '%.1f°', timerModes: [] }, states: { activeMode: 1, operatingMode: 1, prepareState: 0, tempActual: 20.5, tempTarget: 22, comfortTemperature: 22 } },
    {
      uuid: U.light, name: 'Licht', type: 'LightControllerV2', room: 'Wohnzimmer', details: { masterValue: `${U.light}/masterValue`, masterColor: null },
      states: { activeMoods: '[778]', moodList: JSON.stringify([{ name: 'Abend', id: 1 }, { name: 'Hell', id: 2 }, { name: 'Aus', id: 778 }]) },
      subs: [
        { uuid: `${U.light}/masterValue`, name: 'Gesamthelligkeit', type: 'Dimmer', states: { position: 0, min: 0, max: 100, step: 1 } },
        { uuid: `${U.light}/AI1`, name: 'LED-Streifen', type: 'ColorPickerV2', details: { pickerType: 'Rgb' }, states: { color: 'hsv(0,0,0)' } },
        { uuid: `${U.light}/AI2`, name: 'Pendel', type: 'Switch', states: { active: 0 } },
      ],
    },
    { uuid: U.gate, name: 'Garagentor', type: 'Gate', room: 'Garage', details: { animation: 1 }, states: { position: 0, active: 0 } },
    { uuid: U.slider, name: 'Sollwert Boiler', type: 'Slider', room: 'Garage', details: { format: '%.0f°C', min: 30, max: 70, step: 1 }, states: { value: 50, error: 0 } },
    { uuid: U.text, name: 'Nachricht', type: 'TextInput', room: 'Küche', states: { text: '' } },
    { uuid: U.strange, name: 'Zukunft', type: 'HologramV9', room: 'Küche', details: { x: null }, states: { level: 3 } },
    { uuid: U.secured, name: 'Tresor', type: 'Switch', room: 'Garage', secured: true, states: { active: 0 } },
    { uuid: U.viSwitch, name: 'VI Steckdose Büro', type: 'Switch', room: 'Wohnzimmer', states: { active: 0 } },
    { uuid: U.alarm, name: 'Alarmanlage', type: 'Alarm', room: 'Garage', states: { armed: 0, level: 0 } },
  ];
  return m;
}

// All kinds of Home Assistant devices on their way to Loxone, and the format of the templates.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { HA, LOX } from '../src/app.ts';
import { readAs } from '../src/own.ts';
import type { ItemDetails } from '../src/shared/types.ts';
import { inputTemplate, outputTemplate, xmlEscape, type TemplatePoint } from '../src/xml/templates.ts';
import { U, until } from './helpers.ts';
import { unescapeXml } from './sim/miniserver.ts';
import { World } from './world.ts';

const FIXTURES = path.join(import.meta.dirname, 'fixtures', 'templates');

describe('every kind of device', () => {
  let w: World;
  const input = (title: string) => { const i = w.sim.udpInputs.find((x) => x.title === title); if (!i) throw new Error(`no input ${title}: ${w.sim.udpInputs.map((x) => x.title).join(', ')}`); return i.value; };
  const last = (entity: string) => { const c = w.ha.calls.filter((x) => x.entity === entity).at(-1); return c && `${c.service} ${JSON.stringify(c.data)}`; };
  const bring = async (entity: string) => { const id = HA + entity; await w.do('select/apply', { add: [id], confirmed: [id] }); await w.export('one', id); };
  const drive = async (title: string, v: number, entity: string, expected: string) => { assert.equal(await w.sim.output(title, v), 200); await until(expected, () => last(entity) === expected); };

  before(async () => {
    w = await World.create((x) => {
      const add = (id: string, s: string, a: Record<string, unknown>) => x.ha.add(id, s, a, { room: 'Haus' });
      add('cover.markise', 'open', { friendly_name: 'Markise', supported_features: 15 | 128, current_position: 60, current_tilt_position: 20 });
      add('cover.garage', 'closed', { friendly_name: 'Sektionaltor', device_class: 'garage', supported_features: 3 });
      add('climate.bad', 'heat', { friendly_name: 'Therme', supported_features: 1 | 384, current_temperature: 21.4, temperature: 22, min_temp: 7, max_temp: 30, hvac_modes: ['off', 'heat'], hvac_action: 'heating' });
      add('number.limit', '10', { friendly_name: 'Ladestrom', unit_of_measurement: 'A', min: 6, max: 16 });
      add('select.modus', 'Eco', { friendly_name: 'Modus', options: ['Eco', 'Komfort', 'Aus'] });
      add('fan.lueftung', 'off', { friendly_name: 'Lüftung', supported_features: 1, percentage: 0 });
      add('button.neustart', 'unknown', { friendly_name: 'Neustart' });
      add('input_text.hinweis', 'Hallo', { friendly_name: 'Hinweis' });
      add('sensor.status', 'bereit', { friendly_name: 'Zustand' });
      add('alarm_control_panel.haus', 'disarmed', { friendly_name: 'Anlage', code_format: 'number' });
      add('alarm_control_panel.offen', 'disarmed', { friendly_name: 'Zweitanlage' });
      add('light.streifen', 'on', { friendly_name: 'Streifen', supported_color_modes: ['color_temp'], brightness: 128, color_temp_kelvin: 3000, min_color_temp_kelvin: 2200, max_color_temp_kelvin: 6500 });
      add('weather.haus', 'unavailable', { friendly_name: 'Wetter' });
      add('camera.hof', 'idle', { friendly_name: 'Kamera' });
      add('tts.stimme', 'unknown', { friendly_name: 'Stimme' });
    });
  });
  after(() => w.close());

  test('cover: position, slats and buttons', async () => {
    await bring('cover.markise');
    await until('values', () => input('Haus Markise Position') === 60);
    await drive('Haus Markise Position', 30, 'cover.markise', 'cover.set_cover_position {"position":30}');
    await until('back in Loxone', () => input('Haus Markise Position') === 30);
    await drive('Haus Markise Stopp', 1, 'cover.markise', 'cover.stop_cover {}');
    await drive('Haus Markise Schließen', 1, 'cover.markise', 'cover.close_cover {}');
    await until('closed', () => input('Haus Markise Position') === 0);
  });

  test('heating: temperatures and on/off', async () => {
    await bring('climate.bad');
    const titles = w.sim.udpInputs.map((x) => x.title).filter((t) => t.includes('Therme'));
    assert.ok(titles.length >= 4, titles.join());
    await until('target', () => w.sim.udpInputs.some((x) => x.title.includes('Therme') && x.value === 22) && w.sim.udpInputs.some((x) => x.title.includes('Therme') && x.value === 21.4));
    const target = w.sim.httpOutputs.find((o) => o.title.includes('Therme') && o.analog)!;
    await drive(target.title, 23.5, 'climate.bad', 'climate.set_temperature {"temperature":23.5}');
    const on = w.sim.httpOutputs.find((o) => o.title.includes('Therme') && !o.analog)!;
    await drive(on.title, 0, 'climate.bad', 'climate.turn_off {}');
  });

  test('weather: single values, also if it reports them only some time after the start', async () => {
    const values = { temperature: 8.4, temperature_unit: '°C', humidity: 71, pressure: 1012.6, pressure_unit: 'hPa', wind_speed: 14.8, wind_speed_unit: 'km/h', wind_bearing: 200 };
    w.ha.set('weather.haus', 'cloudy', values);
    await until('all values', () => w.bridge.haDevices.get('weather.haus')?.channels.length === 5);
    const d = await w.do<ItemDetails>('item/details', { id: `${HA}weather.haus` });
    assert.deepEqual(d.points.map((p) => [p.ch, p.type, p.unit, p.writable]), [
      ['temperature', 'analog', '°C', false], ['humidity', 'analog', '%', false], ['pressure', 'analog', 'hPa', false], ['windSpeed', 'analog', 'km/h', false], ['condition', 'text', undefined, false],
    ]);
    assert.deepEqual([w.item(`${HA}weather.haus`).category, w.item(`${HA}weather.haus`).value], ['weather', { num: 8.4, unit: '°C' }]);
    assert.ok(d.attributes!.some((a) => a.name === 'wind_bearing'));
    await bring('weather.haus');
    const titles = w.sim.udpInputs.map((x) => x.title).filter((x) => x.includes('Wetter'));
    assert.deepEqual(titles.sort(), ['Haus Wetter Luftdruck', 'Haus Wetter Luftfeuchte', 'Haus Wetter Temperatur', 'Haus Wetter Windgeschwindigkeit']);
    await until('values', () => input('Haus Wetter Temperatur') === 8.4 && input('Haus Wetter Luftdruck') === 1012.6 && input('Haus Wetter Windgeschwindigkeit') === 14.8);
    const own = { name: 'Draußen', room: '', type: 'analog', unit: '°C', direction: 'toLoxone', link: { kind: 'entity', itemId: `${HA}weather.haus`, ch: 'temperature' } };
    const { id } = await w.do<{ id: string }>('own/save', own);
    await w.add(id);
    await w.export('one', id);
    await until('own value', () => input('Draußen') === 8.4);
    // After a restart of Home Assistant the weather comes in two steps.
    await w.ha.stop();
    const e = w.ha.entities.get('weather.haus')!;
    Object.assign(e, { state: 'unavailable', attributes: { friendly_name: 'Wetter' } });
    await w.bridge.close();
    await w.ha.start();
    await w.boot();
    // Another room while it reports nothing: value, type and imported template stay.
    const { points } = structuredClone(w.bridge.cfg.links[id]!);
    await w.do('own/save', { id, ...own, room: 'Garten' });
    assert.deepEqual(w.bridge.cfg.links[id]!.points, points);
    w.ha.set('weather.haus', 'rainy', {});
    await until('says what is missing', () => w.item(id).problem?.code === 'item.noValue' && w.item(id).status === 'waiting');
    w.ha.set('weather.haus', 'sunny', { ...values, temperature: 12.5 });
    await until('own value again', () => input('Draußen') === 12.5);
    assert.equal(w.item(id).status, 'ok');
    // Another type while the old value is missing needs a new key, because the old template would misread it.
    w.ha.entities.get('weather.haus')!.attributes = { friendly_name: 'Wetter' };
    w.ha.set('weather.haus', 'cloudy', {});
    await until('missing', () => w.item(id).problem?.code === 'item.noValue');
    await w.do('own/save', { id, ...own, type: 'text', unit: '', link: { ...own.link, ch: 'condition' } });
    assert.notEqual(Object.values(w.bridge.cfg.links[id]!.points)[0]!.key, points.temperature!.key);
    await w.do('own/delete', { id });
    await until('new value', () => input('Haus Wetter Temperatur') === 12.5);
  });

  test('text is only a number with a unit behind it, never a part of something else', () => {
    for (const [s, n] of [['21.5', 21.5], ['-3', -3], ['21.5 °C', 21.5], ['87%', 87], ['12 kWh', 12], ['3 m3', 3], ['5 m/s', 5], ['5 min', 5], ['3 m³', 3], ['3 m2', 3], ['3 W/m2', 3], ['45 Dezibel', 45], ['4 kW', 4], ['1e3', 1000]] as const) assert.equal(readAs('analog', s), n, s);
    for (const s of ['21,5 °C', '21,5', '2026-12-29T10:00:00', '2026-12-29', '192.168.1.5', '10:30', '1/2', 'eco', '12 Dec 2026', '', '29 Dezember', '12 Dec', '10 am', '2026Q2', '0x10', '29. Dezember', '1.234,5', '2026H1', '2026W3', '2026KW3', '29 décembre', '29 de\u0301cembre', '3 März', '1 août', '10 a.m.', '10 p.m.', '10 PM']) assert.equal(readAs('analog', s), null, s);
  });

  test('number stays within its limits', async () => {
    await bring('number.limit');
    await until('value', () => input('Haus Ladestrom') === 10);
    await drive('Haus Ladestrom', 40, 'number.limit', 'number.set_value {"value":16}');
    await until('Loxone shows the limited value', () => input('Haus Ladestrom') === 16);
  });

  test('select: a number for each option, and numbers never change their meaning', async () => {
    await bring('select.modus');
    const title = w.sim.udpInputs.find((x) => x.title.includes('Modus'))!.title;
    await until('first option', () => input(title) === 1);
    await drive(title, 2, 'select.modus', 'select.select_option {"option":"Komfort"}');
    await until('second option', () => input(title) === 2);
    w.ha.set('select.modus', 'Aus', { options: ['Neu', 'Aus', 'Eco', 'Komfort'] });
    await until('still number 3', () => input(title) === 3);
    await drive(title, 4, 'select.modus', 'select.select_option {"option":"Neu"}');
  });

  test('fan, button and a light with colour temperature', async () => {
    await bring('fan.lueftung');
    const speed = w.sim.httpOutputs.find((o) => o.title.includes('Lüftung') && o.analog)!;
    await drive(speed.title, 55, 'fan.lueftung', 'fan.set_percentage {"percentage":55}');
    await bring('button.neustart');
    assert.ok(!w.sim.udpInputs.some((x) => x.title.includes('Neustart')), 'a button has no state');
    await drive('Haus Neustart', 1, 'button.neustart', 'button.press {}');
    await bring('light.streifen');
    await until('brightness', () => w.sim.udpInputs.some((x) => x.title.includes('Streifen') && x.value === 50) && w.sim.udpInputs.some((x) => x.title.includes('Streifen') && x.value === 3000));
  });

  test('gates and alarm systems need a confirmation; with a code they are only displayed', async () => {
    for (const e of ['cover.garage', 'alarm_control_panel.haus', 'alarm_control_panel.offen']) {
      assert.ok(w.item(HA + e).sensitive, e);
      await assert.rejects(w.add(HA + e), /link.confirm/);
    }
    await bring('alarm_control_panel.haus');
    assert.ok(!w.sim.httpOutputs.some((o) => o.title.includes('Haus Anlage')));
    await bring('alarm_control_panel.offen');
    const o = w.sim.httpOutputs.find((x) => x.title.includes('Zweitanlage'))!;
    await drive(o.title, 1, 'alarm_control_panel.offen', 'alarm_control_panel.alarm_arm_away {}').catch((e: Error) => assert.match(e.message, /waited in vain/));
    assert.equal(last('alarm_control_panel.offen'), 'alarm_control_panel.alarm_arm_away {}');
  });

  test('text travels only directly', async () => {
    const id = `${HA}input_text.hinweis`;
    await w.add(id);
    assert.equal(w.item(id).selected, false);
    await w.do('link/save', { id, way: 'direct', points: [{ ch: 'text', uuid: U.text, active: true }] });
    await until('in Loxone', () => w.sim.find('Nachricht').states!.text === 'Hallo');
    w.sim.set('Nachricht', 'text', 'Guten Tag / Grüße');
    await until('in Home Assistant', () => w.ha.state('input_text.hinweis') === 'Guten Tag / Grüße');
    const d = await w.do<ItemDetails>('item/details', { id: `${HA}sensor.status` });
    assert.equal(d.points[0]!.type, 'text');
    assert.equal(d.points[0]!.xmlPossible, false);
  });

  test('a selection connected directly uses numbers', async () => {
    const id = `${HA}select.modus`;
    await w.do('link/save', { id, way: 'direct', points: [{ ch: 'index', uuid: U.slider, active: true }] });
    // The slider only knows 30 to 70; nothing may be switched because of that.
    const n = w.ha.calls.length;
    await w.calm();
    assert.equal(w.ha.calls.length, n);
  });

  test('kinds that cannot be transferred are displayed, cannot be ticked and are never new', async () => {
    const id = `${HA}camera.hof`, i = w.item(id);
    assert.deepEqual([i.status, i.direction, i.selected, i.problem], ['unsupported', 'none', false, { code: 'item.unsupported', params: { type: 'camera' } }]);
    await w.add(id).catch(() => {});
    assert.equal(w.item(id).selected, false);
    assert.equal(w.bridge.cfg.links[id], undefined);
    assert.ok(!w.bridge.unseen().includes(id));
    assert.ok(!w.bridge.items.has(`${HA}tts.stimme`), 'a service is no device');
  });

  test('an own input with another type gets a new key', async () => {
    const own = { name: 'Wert', room: '', type: 'digital', unit: '', direction: 'toLoxone', link: { kind: 'mqtt', stateTopic: 'x/y', commandTopic: '', path: '' } };
    const { id } = await w.do<{ id: string }>('own/save', own);
    await w.add(id);
    const key = () => Object.values(w.bridge.cfg.links[id]!.points).find((p) => p.active)!.key;
    const before = key();
    await w.do('own/save', { ...own, id, name: 'Anders' });
    assert.equal(key(), before);
    await w.do('own/save', { ...own, id, type: 'analog' });
    assert.notEqual(key(), before);
    assert.equal(w.item(id).problem?.code, 'item.noExport');
  });

  test('all Loxone blocks of the sample house can be displayed', () => {
    for (const uuid of Object.values(U)) assert.ok(w.bridge.items.has(LOX + uuid), uuid);
  });
});

describe('templates', () => {
  const parse = (xml: string) => [...xml.matchAll(/<([A-Za-z]+)((?: [A-Za-z]+="[^"<]*")*)\s*\/?>/g)].map((m) => ({ tag: m[1]!, attrs: [...m[2]!.matchAll(/ ([A-Za-z]+)="([^"]*)"/g)].map((a) => [a[1]!, unescapeXml(a[2]!)] as const) }));
  const points: TemplatePoint[] = [
    { key: 'aaaaaaaa', title: 'An', type: 'digital', toLoxone: true, fromLoxone: true },
    { key: 'bbbbbbbb', title: 'Wert', type: 'analog', unit: '°C', toLoxone: true, fromLoxone: true },
    { key: 'cccccccc', title: 'Taste', type: 'pulse', toLoxone: true, fromLoxone: true },
    { key: 'dddddddd', title: 'Text', type: 'text', toLoxone: true, fromLoxone: true },
  ];
  const shape = (xml: string) => { const m = new Map<string, string>(); for (const e of parse(xml)) m.set(e.tag, m.get(e.tag) ?? ''); for (const e of parse(xml)) if (e.attrs.length > m.get(e.tag)!.split(',').length || !m.get(e.tag)) m.set(e.tag, e.attrs.map((a) => a[0]).join()); return Object.fromEntries(m); };

  test('elements and attributes are the same as in the working examples', () => {
    const vo = fs.readFileSync(path.join(FIXTURES, 'vo_example.xml'), 'utf8'), viu = fs.readFileSync(path.join(FIXTURES, 'viu_example.xml'), 'utf8');
    assert.deepEqual(shape(inputTemplate('T', '', 7777, points)), shape(viu));
    assert.deepEqual(shape(outputTemplate('T', '', 'http://192.0.2.1:8098', 'tok', points)), shape(vo));
    const info = (x: string) => parse(x).find((e) => e.tag === 'Info')!.attrs;
    assert.deepEqual(info(inputTemplate('T', '', 7777, points)), info(viu));
    assert.deepEqual(info(outputTemplate('T', '', 'x', 'tok', points)), info(vo));
  });

  test('inputs carry on/off and numbers, outputs also buttons', () => {
    const n = (x: string, tag: string) => parse(x).filter((e) => e.tag === tag).length;
    assert.equal(n(inputTemplate('T', '', 1, points), 'VirtualInUdpCmd'), 2);
    assert.equal(n(outputTemplate('T', '', 'x', 't', points), 'VirtualOutCmd'), 3);
  });

  test('[L17] special characters survive in the template', () => {
    const title = 'Küche & Bad <"Süd"> \'ß\' 😀 100 %';
    const x = inputTemplate(title, 'a\u0000b\nc', 7777, [{ ...points[0]!, title }]);
    const e = parse(x);
    assert.equal(e.length, 3);
    assert.equal(e[0]!.attrs[0]![1], title);
    assert.equal(e[2]!.attrs[0]![1], title);
    assert.ok(x.includes('Küche &amp; Bad'));
    assert.equal(xmlEscape('\ud800x'), 'x');
    assert.ok(!/[\u0000-\u0008]/.test(x));
  });
});

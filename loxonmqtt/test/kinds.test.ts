// TVs, amplifiers, robots, valves and the other kinds that came with 0.4.0, on their way to Loxone and back.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { HA } from '../src/app.ts';
import { describeEntity } from '../src/mapping/ha.ts';
import { U, until } from './helpers.ts';
import { World } from './world.ts';

const TV = 1 | 4 | 8 | 16 | 32 | 128 | 256 | 1024 | 2048 | 4096 | 16384;
const PLAYING = { friendly_name: 'Fernseher', device_class: 'tv', supported_features: TV, volume_level: 0.25, is_volume_muted: false, source: 'HDMI 1', source_list: ['HDMI 1', 'HDMI 2', 'Netflix'], media_title: 'Nachrichten' };

describe('media players and further kinds', () => {
  let w: World;
  const find = (title: string) => w.sim.udpInputs.find((x) => x.title === title);
  const input = (title: string) => { const i = find(title); if (!i) throw new Error(`no input ${title}: ${w.sim.udpInputs.map((x) => x.title).join(', ')}`); return i.value; };
  const last = (entity: string) => { const c = w.ha.calls.filter((x) => x.entity === entity).at(-1); return c && `${c.service} ${JSON.stringify(c.data)}`; };
  const bring = async (entity: string) => { const id = HA + entity; await w.do('select/apply', { add: [id], confirmed: [id] }); await w.export('one', id); };
  const drive = async (title: string, v: number, entity: string, expected: string) => { assert.equal(await w.sim.output(title, v), 200); await until(expected, () => last(entity) === expected); };
  const channels = (entity: string) => w.bridge.haDevices.get(entity)!.channels.map((c) => c.ch);

  before(async () => {
    w = await World.create((x) => {
      // Home Assistant itself files these two under diagnostics and settings.
      const category = (id: string) => (id.startsWith('update.') ? { category: 'config' } : id.startsWith('device_tracker.') ? { category: 'diagnostic' } : {});
      const add = (id: string, s: string, a: Record<string, unknown>) => x.ha.add(id, s, a, { room: 'Haus', ...category(id) });
      add('media_player.tv', 'playing', { ...PLAYING });
      add('media_player.box', 'off', { friendly_name: 'Box', supported_features: 4 | 256 });
      add('media_player.nuraus', 'on', { friendly_name: 'Altgerät', supported_features: 4 | 256, volume_level: 0.1 });
      add('media_player.radio', 'playing', { friendly_name: 'Radio', supported_features: 2048, source: 'A', source_list: ['A', 'B', 'C'] });
      add('switch.gasventil', 'off', { friendly_name: 'Gasventil' });
      add('switch.hupe', 'off', { friendly_name: 'Sirene außen' });
      add('vacuum.robbi', 'docked', { friendly_name: 'Robbi', supported_features: 8192 | 4 | 8 | 16 | 512, battery_level: 80 });
      add('lawn_mower.rasen', 'docked', { friendly_name: 'Mäher', supported_features: 7 });
      add('valve.garten', 'closed', { friendly_name: 'Hauptventil', supported_features: 3 });
      add('valve.misch', 'open', { friendly_name: 'Mischer', supported_features: 15, current_position: 40 });
      add('siren.sirene', 'off', { friendly_name: 'Sirene', supported_features: 3 });
      add('water_heater.boiler', 'eco', { friendly_name: 'Warmwasser', supported_features: 11, current_temperature: 48.5, temperature: 50, min_temp: 35, max_temp: 65, operation_list: ['off', 'eco', 'electric'] });
      add('humidifier.bad', 'on', { friendly_name: 'Befeuchter', humidity: 45, current_humidity: 41, min_humidity: 30, max_humidity: 70 });
      add('remote.tv', 'off', { friendly_name: 'Fernbedienung' });
      add('automation.nacht', 'on', { friendly_name: 'Nachtlauf' });
      add('timer.ei', 'idle', { friendly_name: 'Eieruhr', duration: '0:05:00' });
      add('counter.gast', '3', { friendly_name: 'Gäste', step: 1 });
      add('person.anna', 'home', { friendly_name: 'Anna' });
      add('device_tracker.handy', 'not_home', { friendly_name: 'Handy' });
      add('zone.home', '1', { friendly_name: 'Zuhause', latitude: 0 });
      add('todo.einkauf', '4', { friendly_name: 'Einkauf' });
      add('calendar.muell', 'on', { friendly_name: 'Müll', message: 'Papier' });
      add('schedule.bad', 'on', { friendly_name: 'Zeitplan' });
      add('update.kern', 'on', { friendly_name: 'Kern' });
      add('sun.sun', 'above_horizon', { friendly_name: 'Sonne', elevation: 12.5, azimuth: 180.2 });
      add('input_datetime.wecker', '07:30:00', { friendly_name: 'Wecker', has_date: false, has_time: true });
      add('datetime.termin', '2027-01-02T06:00:00+00:00', { friendly_name: 'Zeitpunkt' });
      add('group.lichter', 'on', { friendly_name: 'Lichter', entity_id: ['light.a', 'light.b'] });
      add('group.alles', 'on', { friendly_name: 'Alles', entity_id: ['light.a', 'cover.tor'] });
      add('group.relais', 'on', { friendly_name: 'Relais', entity_id: ['switch.a'] });
    });
  });
  after(() => w.close());

  test('TV: all values arrive in Loxone and every command gets to the device', async () => {
    await bring('media_player.tv');
    await until('values', () => input('Haus Fernseher Ein/Aus') === 1 && input('Haus Fernseher Lautstärke') === 25 && input('Haus Fernseher Stumm') === 0 && input('Haus Fernseher Spielt') === 1 && input('Haus Fernseher Quelle als Nummer') === 1);
    await drive('Haus Fernseher Lautstärke', 40, 'media_player.tv', 'media_player.volume_set {"volume_level":0.4}');
    await until('volume back', () => input('Haus Fernseher Lautstärke') === 40);
    await drive('Haus Fernseher Lauter', 1, 'media_player.tv', 'media_player.volume_up {}');
    await drive('Haus Fernseher Leiser', 1, 'media_player.tv', 'media_player.volume_down {}');
    await drive('Haus Fernseher Stumm', 1, 'media_player.tv', 'media_player.volume_mute {"is_volume_muted":true}');
    await until('muted', () => input('Haus Fernseher Stumm') === 1);
    await drive('Haus Fernseher Pause', 1, 'media_player.tv', 'media_player.media_pause {}');
    await until('paused', () => input('Haus Fernseher Spielt') === 0 && input('Haus Fernseher Ein/Aus') === 1);
    await drive('Haus Fernseher Wiedergabe', 1, 'media_player.tv', 'media_player.media_play {}');
    await drive('Haus Fernseher Vor', 1, 'media_player.tv', 'media_player.media_next_track {}');
    await drive('Haus Fernseher Zurück', 1, 'media_player.tv', 'media_player.media_previous_track {}');
    await drive('Haus Fernseher Quelle als Nummer', 3, 'media_player.tv', 'media_player.select_source {"source":"Netflix"}');
    await until('source', () => input('Haus Fernseher Quelle als Nummer') === 3);
    await drive('Haus Fernseher Stopp', 1, 'media_player.tv', 'media_player.media_stop {}');
    await drive('Haus Fernseher Ein/Aus', 0, 'media_player.tv', 'media_player.turn_off {}');
    await until('off', () => input('Haus Fernseher Ein/Aus') === 0);
    assert.deepEqual(w.item(`${HA}media_player.tv`).value, { code: 'off' });
    await new Promise((r) => setTimeout(r, 600)); // Until then it would count as an answer to the outdated status.
    await drive('Haus Fernseher Ein/Aus', 1, 'media_player.tv', 'media_player.turn_on {}');
  });

  test('TV: what is playing and the source travel as text over a direct connection', async () => {
    w.ha.set('media_player.tv', 'playing', { ...PLAYING, media_artist: 'Band', media_title: 'Lied' });
    const read = (ch: string) => w.bridge.end(`${HA}media_player.tv`, ch)!.read!();
    await until('title', () => read('title') === 'Band – Lied');
    assert.equal(read('sourceName'), 'HDMI 1');
    const own = { name: 'Läuft', room: '', type: 'text', unit: '', direction: 'toLoxone', link: { kind: 'entity', itemId: `${HA}media_player.tv`, ch: 'title' } };
    const { id } = await w.do<{ id: string }>('own/save', own);
    await w.do('link/save', { id, way: 'direct', points: [{ ch: 'title', uuid: U.text, active: true }] });
    await until('in Loxone', () => w.sim.find('Nachricht').states!.text === 'Band – Lied');
    w.ha.set('media_player.tv', 'off', {});
    await until('nothing is playing', () => w.sim.find('Nachricht').states!.text === '-');
    w.ha.set('media_player.tv', 'playing', { media_artist: null, media_title: `Zeile 1\nZeile 2 ${'x'.repeat(3000)}` });
    await until('one short line', () => /^Zeile 1 Zeile 2 x+$/.test(String(w.sim.find('Nachricht').states!.text)) && read('title') === w.sim.find('Nachricht').states!.text);
    w.ha.set('media_player.tv', 'off', {});
    await until('off', () => w.sim.find('Nachricht').states!.text === '-');
    await w.do('own/delete', { id });
  });

  test('TV: a switched off device that reports less keeps its values and source numbers, also after a restart', async () => {
    const all = channels('media_player.tv');
    const e = w.ha.entities.get('media_player.tv')!;
    e.attributes = { friendly_name: 'Fernseher', supported_features: 0 };
    w.ha.set('media_player.tv', 'off', {});
    await until('off', () => input('Haus Fernseher Ein/Aus') === 0);
    assert.deepEqual(channels('media_player.tv'), all);
    await w.restart();
    await until('described', () => !!w.bridge.haDevices.get('media_player.tv'));
    assert.deepEqual(channels('media_player.tv').sort(), [...all].sort());
    await drive('Haus Fernseher Ein/Aus', 1, 'media_player.tv', 'media_player.turn_on {}');
    // Another order and a new source: the old numbers keep their meaning.
    w.ha.set('media_player.tv', 'on', { ...PLAYING, source: 'HDMI 2', source_list: ['Antenne', 'Netflix', 'HDMI 2', 'HDMI 1'] });
    await until('still number 2', () => input('Haus Fernseher Quelle als Nummer') === 2);
    await drive('Haus Fernseher Quelle als Nummer', 4, 'media_player.tv', 'media_player.select_source {"source":"Antenne"}');
  });

  test('a player offers only what it can do', async () => {
    assert.deepEqual(channels('media_player.box'), ['on', 'volume', 'volumeUp', 'volumeDown', 'playing', 'title']);
    await bring('media_player.box');
    const n = w.ha.calls.length;
    await w.sim.output('Haus Box Ein/Aus', 1);
    await w.calm();
    assert.equal(w.ha.calls.length, n, 'it cannot be switched on from standby');
    const plain = describeEntity({ entity_id: 'media_player.x', state: 'playing', attributes: { supported_features: 0 } }, 'X');
    assert.deepEqual(plain.channels.map((c) => [c.ch, !!c.write]), [['on', false], ['playing', false], ['title', false]]);
  });

  test('a TV that can only be switched off gets no command to switch on, also after it was off during a restart', async () => {
    await bring('media_player.nuraus');
    await drive('Haus Altgerät Ein/Aus', 0, 'media_player.nuraus', 'media_player.turn_off {}');
    w.ha.entities.get('media_player.nuraus')!.attributes = { friendly_name: 'Altgerät', supported_features: 0 };
    w.ha.set('media_player.nuraus', 'off', {});
    const tryOn = async () => {
      await new Promise((r) => setTimeout(r, 600));
      const n = w.ha.calls.length;
      await w.sim.output('Haus Altgerät Ein/Aus', 1);
      await w.calm();
      assert.equal(w.ha.calls.length, n);
    };
    await tryOn();
    await w.restart();
    await until('described', () => !!w.bridge.haDevices.get('media_player.nuraus'));
    await tryOn();
  });

  test('source numbers of an own point survive another order followed by another entity id', async () => {
    const own = { name: 'Radioquelle', room: '', type: 'analog', unit: '', direction: 'both', link: { kind: 'entity', itemId: `${HA}media_player.radio`, ch: 'source' } };
    const { id } = await w.do<{ id: string }>('own/save', own);
    await w.do('link/save', { id, way: 'xml', points: [{ ch: 'source', active: true }] });
    await w.export('one', id);
    w.ha.set('media_player.radio', 'playing', { source_list: ['C', 'B', 'A'] });
    await w.calm();
    w.ha.rename('media_player.radio', 'media_player.kueche');
    await until('followed', () => { const l = w.bridge.cfg.own[id.slice(4)]!.link; return l.kind === 'entity' && l.itemId === `${HA}media_player.kueche`; });
    await w.bridge.ends(id)[0]!.write!(3);
    assert.equal(last('media_player.kueche'), 'media_player.select_source {"source":"C"}');
    await w.do('own/delete', { id });
  });

  test('a long title is not cut in the middle of a character', () => {
    const d = describeEntity({ entity_id: 'media_player.x', state: 'playing', attributes: { media_title: `${'a'.repeat(199)}😀😀` } }, 'X');
    const title = String(d.channels.find((c) => c.ch === 'title')!.read!({ entity_id: 'media_player.x', state: 'playing', attributes: { media_title: `${'a'.repeat(199)}😀😀` } }));
    assert.ok(title.endsWith('a😀'));
    assert.doesNotThrow(() => encodeURIComponent(title));
  });

  test('robots: state and commands', async () => {
    await bring('vacuum.robbi');
    await until('values', () => input('Haus Robbi In der Station') === 1 && input('Haus Robbi Akku') === 80 && input('Haus Robbi Arbeitet') === 0);
    await drive('Haus Robbi Starten', 1, 'vacuum.robbi', 'vacuum.start {}');
    await until('cleaning', () => input('Haus Robbi Arbeitet') === 1);
    await drive('Haus Robbi Pause', 1, 'vacuum.robbi', 'vacuum.pause {}');
    await drive('Haus Robbi Stopp', 1, 'vacuum.robbi', 'vacuum.stop {}');
    await drive('Haus Robbi Orten', 1, 'vacuum.robbi', 'vacuum.locate {}');
    await drive('Haus Robbi Zur Station', 1, 'vacuum.robbi', 'vacuum.return_to_base {}');
    w.ha.set('vacuum.robbi', 'error', {});
    await until('error', () => input('Haus Robbi Störung') === 1);
    await bring('lawn_mower.rasen');
    await drive('Haus Mäher Starten', 1, 'lawn_mower.rasen', 'lawn_mower.start_mowing {}');
    await until('mowing', () => input('Haus Mäher Arbeitet') === 1);
    await drive('Haus Mäher Pause', 1, 'lawn_mower.rasen', 'lawn_mower.pause {}');
    await drive('Haus Mäher Zur Station', 1, 'lawn_mower.rasen', 'lawn_mower.dock {}');
  });

  test('valves and sirens need a confirmation', async () => {
    for (const e of ['valve.garten', 'valve.misch', 'siren.sirene', 'switch.gasventil', 'switch.hupe', 'group.relais']) {
      assert.ok(w.item(HA + e).sensitive, e);
      await assert.rejects(w.add(HA + e), /link.confirm/);
    }
    await bring('valve.garten');
    await until('closed', () => input('Haus Hauptventil') === 0);
    await drive('Haus Hauptventil', 1, 'valve.garten', 'valve.open_valve {}');
    await until('open', () => input('Haus Hauptventil') === 1);
    w.ha.set('valve.garten', 'closing', {});
    await until('closing', () => input('Haus Hauptventil') === 0);
    await bring('valve.misch');
    await until('position', () => input('Haus Mischer Position') === 40);
    await drive('Haus Mischer Position', 70, 'valve.misch', 'valve.set_valve_position {"position":70}');
    await drive('Haus Mischer Stopp', 1, 'valve.misch', 'valve.stop_valve {}');
    await drive('Haus Mischer Offen', 0, 'valve.misch', 'valve.close_valve {}');
    await bring('siren.sirene');
    await drive('Haus Sirene', 1, 'siren.sirene', 'siren.turn_on {}');
    await drive('Haus Sirene', 0, 'siren.sirene', 'siren.turn_off {}');
  });

  test('hot water and humidifier', async () => {
    await bring('water_heater.boiler');
    await until('values', () => input('Haus Warmwasser Ist-Temperatur') === 48.5 && input('Haus Warmwasser Soll-Temperatur') === 50 && input('Haus Warmwasser Ein/Aus') === 1);
    await drive('Haus Warmwasser Soll-Temperatur', 55.5, 'water_heater.boiler', 'water_heater.set_temperature {"temperature":55.5}');
    await drive('Haus Warmwasser Ein/Aus', 0, 'water_heater.boiler', 'water_heater.turn_off {}');
    await w.do('item/command', { id: `${HA}water_heater.boiler`, ch: 'mode', value: 'electric' });
    assert.equal(last('water_heater.boiler'), 'water_heater.set_operation_mode {"operation_mode":"electric"}');
    await bring('humidifier.bad');
    await until('values', () => input('Haus Befeuchter Soll-Feuchte') === 45 && input('Haus Befeuchter Luftfeuchte') === 41);
    await drive('Haus Befeuchter Soll-Feuchte', 90, 'humidifier.bad', 'humidifier.set_humidity {"humidity":70}');
    await drive('Haus Befeuchter Ein/Aus', 0, 'humidifier.bad', 'humidifier.turn_off {}');
  });

  test('remote, automation, timer, counter and group', async () => {
    await bring('remote.tv');
    await drive('Haus Fernbedienung', 1, 'remote.tv', 'remote.turn_on {}');
    await bring('automation.nacht');
    await drive('Haus Nachtlauf', 0, 'automation.nacht', 'automation.turn_off {}');
    await bring('timer.ei');
    await drive('Haus Eieruhr Starten', 1, 'timer.ei', 'timer.start {}');
    await until('running', () => input('Haus Eieruhr Läuft') === 1);
    await drive('Haus Eieruhr Pause', 1, 'timer.ei', 'timer.pause {}');
    await drive('Haus Eieruhr Abbrechen', 1, 'timer.ei', 'timer.cancel {}');
    await bring('counter.gast');
    await until('counter', () => input('Haus Gäste Wert') === 3);
    await drive('Haus Gäste Hochzählen', 1, 'counter.gast', 'counter.increment {}');
    await until('counted', () => input('Haus Gäste Wert') === 4);
    await drive('Haus Gäste Herunterzählen', 1, 'counter.gast', 'counter.decrement {}');
    await drive('Haus Gäste Wert', 12, 'counter.gast', 'counter.set_value {"value":12}');
    await drive('Haus Gäste Zurücksetzen', 1, 'counter.gast', 'counter.reset {}');
    await bring('group.lichter');
    await drive('Haus Lichter', 0, 'group.lichter', 'homeassistant.turn_off {}');
    assert.ok(!w.bridge.haDevices.get('group.alles')!.channels.some((c) => c.write), 'a group with a cover is only displayed');
  });

  test('presence, lists, calendar, schedule, update and sun only report', async () => {
    const one = async (entity: string, title: string, v: number) => { await bring(entity); await until(title, () => input(title) === v); assert.ok(!w.bridge.haDevices.get(entity)!.channels.some((c) => c.write), entity); };
    await one('person.anna', 'Haus Anna', 1);
    w.ha.set('person.anna', 'Arbeit', {});
    await until('away', () => input('Haus Anna') === 0);
    assert.deepEqual(w.item(`${HA}person.anna`).value, { text: 'Arbeit' });
    await one('device_tracker.handy', 'Haus Handy', 0);
    await one('zone.home', 'Zuhause', 1);
    await one('todo.einkauf', 'Haus Einkauf', 4);
    await one('calendar.muell', 'Haus Müll', 1);
    assert.equal(w.bridge.end(`${HA}calendar.muell`, 'event')!.read!(), 'Papier');
    await one('schedule.bad', 'Haus Zeitplan', 1);
    await one('update.kern', 'Haus Kern', 1);
    await one('sun.sun', 'Haus Sonne Sonnenhöhe', 12.5);
    assert.equal(input('Haus Sonne Sonne über dem Horizont'), 1);
  });

  test('date and time travel as text, and only valid ones reach the device', async () => {
    const id = `${HA}input_datetime.wecker`;
    await w.do('item/command', { id, ch: 'text', value: '06:15' });
    assert.equal(last('input_datetime.wecker'), 'input_datetime.set_datetime {"time":"06:15"}');
    for (const value of ['25:00', 'morgen', '2027-01-02', '']) await assert.rejects(w.do('item/command', { id, ch: 'text', value }), /cmd.invalid/, value);
    assert.equal(w.bridge.end(`${HA}datetime.termin`, 'text')!.write, undefined);
  });
});

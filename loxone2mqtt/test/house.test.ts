// The remaining block types, a big house, and the variant as a Home Assistant app.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import { HA, LOX } from '../src/app.ts';
import { until } from './helpers.ts';
import { World } from './world.ts';

const id = (n: number) => `20000001-0000-${String(n).padStart(4, '0')}-ffff000000000000`;

test('meter, texts, radio buttons, analog buttons, colour lamp and KNX dimmer', async () => {
  const w = await World.create((x) => x.sim.controls.push(
    { uuid: id(1), name: 'Zähler', type: 'Meter', room: 'Garage', details: { actualFormat: '%.3fkW', totalFormat: '%.1fkWh' }, states: { actual: 1.234, total: 5678.9 } },
    { uuid: id(2), name: 'Hinweis', type: 'InfoOnlyText', room: 'Küche', states: { text: 'Alles gut' } },
    { uuid: id(3), name: 'Zustand', type: 'TextState', room: 'Küche', states: { textAndIcon: 'Bereit' } },
    { uuid: id(4), name: 'Programm', type: 'Radio', room: 'Küche', details: { allOff: 'Aus', outputs: { 1: 'Eco', 2: 'Party', 3: 'Eco' } }, states: { activeOutput: 1 } },
    { uuid: id(5), name: 'Drehzahl', type: 'UpDownAnalog', room: 'Küche', details: { format: '%.0f%%', min: 0, max: 10, step: 0.5 }, states: { value: 2, error: 0 } },
    { uuid: id(6), name: 'Farblicht', type: 'ColorPickerV2', room: 'Küche', details: { pickerType: 'Rgb' }, states: { color: 'hsv(0,0,0)' } },
    { uuid: id(7), name: 'KNX Lampe', type: 'EIBDimmer', room: 'Küche', states: { position: 0 } },
  ));
  try {
    await w.add(...[1, 2, 3, 4, 5, 6, 7].map((n) => LOX + id(n)));
    await until('all entities', () => [1, 2, 3, 4, 5, 6, 7].every((n) => w.entity(id(n))));
    const st = (n: number, key = '') => w.ha.state(w.entity(id(n), key)!);
    const at = (n: number, key = '') => w.ha.entities.get(w.entity(id(n), key)!)!.attributes;
    await until('meter', () => st(1) === '1.234' && st(1, 'total') === '5678.9');
    assert.deepEqual([at(1).device_class, at(1).unit_of_measurement, at(1, 'total').device_class, at(1, 'total').unit_of_measurement], ['power', 'kW', 'energy', 'kWh']);
    await until('texts', () => st(2) === 'Alles gut' && st(3) === 'Bereit');

    assert.deepEqual(at(4).options, ['Aus', 'Eco', 'Party', 'Eco (3)']);
    assert.equal(st(4), 'Eco');
    w.ha.call(w.entity(id(4))!, 'select_option', { option: 'Eco (3)' });
    await until('third output', () => w.sim.find('Programm').states!.activeOutput === 3);
    w.ha.call(w.entity(id(4))!, 'select_option', { option: 'Aus' });
    await until('all off', () => w.sim.find('Programm').states!.activeOutput === 0 && st(4) === 'Aus');

    w.ha.call(w.entity(id(5))!, 'set_value', { value: 7.5 });
    await until('number', () => w.sim.find('Drehzahl').states!.value === 7.5 && st(5) === '7.5');
    w.ha.call(w.entity(id(6))!, 'turn_on', { hs_color: [200, 90], brightness_pct: 30 });
    await until('colour', () => w.sim.find('Farblicht').states!.color === 'hsv(200,90,30)' && st(6) === 'on');
    w.ha.call(w.entity(id(7))!, 'turn_on', { brightness_pct: 25 });
    await until('KNX dimmer', () => w.sim.find('KNX Lampe').states!.position === 25 && st(7) === 'on');
    assert.deepEqual(w.ha.errors, []);
  } finally { await w.close(); }
});

test('500 blocks: selected quickly, one message each, and nothing twice after everything restarts', async () => {
  const w = await World.create((x) => {
    for (let n = 0; n < 500; n++) x.sim.controls.push({ uuid: id(n), name: `Licht ${n}`, type: 'Switch', room: ['Küche', 'Wohnzimmer', 'Garage'][n % 3]!, states: { active: n % 2 } });
  });
  try {
    const all = Array.from({ length: 500 }, (_, n) => LOX + id(n));
    const start = Date.now();
    await w.add(...all);
    await until('all in Home Assistant', () => w.broker.configs().length === 500 && w.ha.state(w.entity(id(499))!) === 'on', 15_000);
    const took = Date.now() - start;
    assert.ok(took < 10_000, `took ${took} ms`);
    const count = () => [...w.ha.entities.values()].filter((e) => String(e.unique_id).startsWith('loxone2mqtt_')).length;
    assert.equal(count(), 500);
    const cmds = w.sim.received.filter((c) => c.startsWith('jdev/sps/io/')).length;

    // Every party goes away and comes back.
    const mark = w.broker.log.length;
    await w.bridge.close();
    await w.sim.stop();
    await w.broker.restart();
    await w.boot(false);
    await w.sim.start();
    await until('everything is back', () => w.ha.state(w.entity(id(499))!) === 'on' && w.ha.state(w.entity(id(498))!) === 'off', 15_000);
    await w.calm();
    assert.equal(count(), 500);
    assert.equal(w.sim.received.filter((c) => c.startsWith('jdev/sps/io/')).length, cmds, 'nothing was switched');
    assert.ok(!w.broker.log.slice(mark).some((m) => m.topic.endsWith('/config') && !m.payload), 'no device was removed in between');
    assert.deepEqual(w.ha.errors, []);
  } finally { await w.close(); }
});

describe('as a Home Assistant app', () => {
  /** The Supervisor of the simulation: same token for its interface and for Home Assistant. */
  const app = async (service: boolean) => {
    const w = await World.create();
    await w.bridge.close();
    const f = path.join(w.dir, 'config.json');
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    delete c.mqtt; delete c.ha;
    fs.writeFileSync(f, JSON.stringify(c));
    fs.writeFileSync(path.join(w.dir, 'secrets.json'), JSON.stringify({ loxonePassword: w.sim.password }));
    const service_ = { host: '127.0.0.1', port: w.broker.port, ssl: false, username: w.broker.user, password: w.broker.password, protocol: '3.1.1' };
    if (service) w.ha.supervisorMqtt = service_;
    w.opt = { mode: 'app', hasUiPassword: false, access: { url: `http://127.0.0.1:${w.ha.port}`, token: w.ha.token }, haUrl: `ws://127.0.0.1:${w.ha.port}/api/websocket` };
    return { w, service_ };
  };

  test('access to MQTT and Home Assistant needs no input', async () => {
    const { w } = await app(true);
    try {
      await w.boot();
      assert.ok(w.bridge.items.has(`${HA}switch.buero`));
      const m = JSON.stringify(w.bridge.meta());
      for (const s of [w.broker.password, w.ha.token]) assert.ok(!m.includes(s), 'secret in the UI');
      for (const x of fs.readdirSync(w.dir)) if (x.endsWith('.json')) assert.ok(!fs.readFileSync(path.join(w.dir, x), 'utf8').includes(w.ha.token), `token of the Supervisor stored in ${x}`);
    } finally { await w.close(); }
  });

  test('a missing broker is explained, and used as soon as it is installed', async () => {
    const { w, service_ } = await app(false);
    try {
      await w.boot(false);
      await until('explained', () => w.bridge.mqtt.health.state === 'error');
      assert.equal(w.bridge.mqtt.health.msg?.code, 'mqtt.noService');
      w.ha.supervisorMqtt = service_;
      await w.ready();
    } finally { await w.close(); }
  });
});

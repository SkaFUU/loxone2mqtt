// Loxone -> Home Assistant.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { LOX } from '../src/app.ts';
import type { PreviewLine } from '../src/shared/types.ts';
import { U, until } from './helpers.ts';
import { World } from './world.ts';

describe('devices in Home Assistant', () => {
  let w: World;
  before(async () => { w = await World.create(); });
  after(() => w.close());

  test('nothing is transferred unless it is selected', async () => {
    await w.calm();
    assert.deepEqual(w.broker.configs(), []);
    assert.equal(w.item(LOX + U.socket).status, 'off');
  });

  test('a selected switch works in both directions', async () => {
    await w.add(LOX + U.socket);
    await until('entity', () => w.entity(U.socket));
    const e = w.entity(U.socket)!;
    await until('state', () => w.ha.state(e) === 'off');
    assert.equal(w.ha.roomOf(e), 'Küche');
    w.ha.call(e, 'turn_on');
    await until('on in Loxone', () => w.sim.find('Steckdose Küche').states!.active === 1);
    await until('on in Home Assistant', () => w.ha.state(e) === 'on');
    w.sim.set('Steckdose Küche', 'active', 0);
    await until('off', () => w.ha.state(e) === 'off');
    assert.equal(w.broker.configs().length, 1);
    assert.equal(w.item(LOX + U.socket).status, 'ok');
    assert.ok((await w.do<{ ok: boolean }>('item/test', { id: LOX + U.socket })).ok);
  });

  test('deselecting removes the device completely', async () => {
    await w.drop(LOX + U.socket);
    await until('gone', () => !w.entity(U.socket));
    assert.deepEqual([...w.broker.retained.keys()].filter((t) => t.includes('/d/') || t.endsWith('/config')), []);
    assert.deepEqual(w.ha.errors, []);
  });

  test('sensors show value, unit and class', async () => {
    await w.add(LOX + U.temp, LOX + U.window);
    await until('both', () => w.entity(U.temp) && w.entity(U.window) && w.ha.state(w.entity(U.temp)!) === '21.5' && w.ha.state(w.entity(U.window)!) === 'off');
    assert.equal(w.ha.entities.get(w.entity(U.temp)!)!.attributes.unit_of_measurement, '°C');
    assert.equal(w.ha.entities.get(w.entity(U.window)!)!.attributes.device_class, 'window');
    w.sim.set('Temperatur', 'value', 22.25);
    await until('new value', () => w.ha.state(w.entity(U.temp)!) === '22.25');
  });

  test('lights: switch, dim and moods', async () => {
    await w.add(LOX + U.dimmer, LOX + U.light);
    await until('entities', () => w.entity(U.dimmer) && w.entity(U.light) && w.entity(U.light, 'mood') && w.entity(U.light, 'AI1'));
    const d = w.entity(U.dimmer)!;
    await until('40 %', () => w.ha.entities.get(d)!.attributes.brightness === 102);
    w.ha.call(d, 'turn_on', { brightness_pct: 70 });
    await until('70 %', () => w.sim.find('Spots').states!.position === 70);
    w.ha.call(d, 'turn_off');
    await until('off', () => w.ha.state(d) === 'off');
    const mood = w.entity(U.light, 'mood')!;
    await until('mood off', () => w.ha.state(mood) === 'Aus');
    w.ha.call(mood, 'select_option', { option: 'Abend' });
    await until('mood', () => w.ha.state(mood) === 'Abend' && w.ha.state(w.entity(U.light)!) === 'on');
    w.ha.call(w.entity(U.light)!, 'turn_off');
    await until('all off', () => w.ha.state(mood) === 'Aus');
    w.ha.call(w.entity(U.light, 'AI1')!, 'turn_on', { hs_color: [120, 80], brightness_pct: 50 });
    await until('colour', () => w.sim.find('LED-Streifen').states!.color === 'hsv(120,80,50)');
  });

  test('blind: position and slats have the right direction', async () => {
    await w.add(LOX + U.blind);
    await until('entity', () => w.entity(U.blind));
    const e = w.entity(U.blind)!;
    await until('position', () => w.ha.entities.get(e)!.attributes.current_position === 75 && w.ha.entities.get(e)!.attributes.current_tilt_position === 50);
    w.ha.call(e, 'set_cover_position', { position: 20 });
    await until('command', () => w.sim.received.some((c) => c.includes('manualPosition/80')));
    w.ha.call(e, 'close_cover');
    await until('command', () => w.sim.received.some((c) => c.includes('FullDown')));
    w.ha.call(e, 'set_cover_tilt_position', { tilt_position: 100 });
    await until('command', () => w.sim.received.some((c) => c.includes('manualLamelle/0')));
  });

  test('heating, slider, button and text', async () => {
    await w.add(LOX + U.heating, LOX + U.slider, LOX + U.bell, LOX + U.text);
    await until('entities', () => [U.heating, U.slider, U.bell, U.text].every((u) => w.entity(u)));
    const h = w.entity(U.heating)!;
    await until('heating', () => w.ha.state(h) === 'auto' && w.ha.entities.get(h)!.attributes.temperature === 22);
    w.ha.call(h, 'set_temperature', { temperature: 21 });
    await until('command', () => w.sim.received.some((c) => c.includes('setComfortTemperature/21')));
    w.ha.call(h, 'set_hvac_mode', { hvac_mode: 'heat' });
    await until('mode', () => w.ha.state(h) === 'heat');
    w.ha.call(w.entity(U.slider)!, 'set_value', { value: 55 });
    await until('slider', () => w.sim.find('Sollwert Boiler').states!.value === 55);
    w.ha.call(w.entity(U.bell)!, 'press');
    await until('button', () => w.sim.received.some((c) => c.includes(`${U.bell}/pulse`)));
    w.ha.call(w.entity(U.text)!, 'set_value', { value: 'Hallo Welt/ü' });
    await until('text', () => w.sim.find('Nachricht').states!.text === 'Hallo Welt/ü');
  });

  test('[L36] gates need a confirmation of their own', async () => {
    await assert.rejects(w.add(LOX + U.gate), /link.confirm/);
    assert.ok(w.item(LOX + U.gate).sensitive);
    assert.ok(!w.item(LOX + U.blind).sensitive);
    const p = await w.do<PreviewLine[]>('select/preview', { add: [LOX + U.gate], remove: [LOX + U.temp] });
    assert.deepEqual(p.map((l) => [l.change, l.to, l.sensitive]), [['add', 'ha', true], ['remove', 'ha', false]]);
    await w.do('select/apply', { add: [LOX + U.gate], remove: [], confirmed: [LOX + U.gate] });
    await until('gate', () => w.entity(U.gate) && w.ha.state(w.entity(U.gate)!) === 'closed');
  });

  test('[L24] a block with visualisation password is only displayed', async () => {
    await w.do('select/apply', { add: [LOX + U.secured], remove: [], confirmed: [LOX + U.secured] });
    await until('entity', () => w.entity(U.secured));
    assert.match(w.entity(U.secured)!, /^binary_sensor/);
    assert.equal(w.item(LOX + U.secured).problem?.code, 'item.secured');
  });

  test('a protected push button cannot be selected, because nothing of it would arrive', async () => {
    const protect = async (secured: boolean) => {
      w.sim.find('Gong').secured = secured;
      w.sim.lastModified += '1';
      w.sim.dropAll();
      await until('read again', () => w.bridge.lox.online && Boolean(w.bridge.lox.structure!.byUuid.get(U.bell)?.secured) === secured);
      await w.ready();
    };
    await w.add(LOX + U.bell);
    await protect(true);
    assert.equal(w.item(LOX + U.bell).problem?.code, 'item.nothingToShow');
    assert.equal(w.item(LOX + U.bell).status, 'problem', 'selected earlier: says so and can be deselected');
    await w.drop(LOX + U.bell);
    assert.equal(w.item(LOX + U.bell).status, 'unsupported');
    await w.add(LOX + U.bell);
    assert.equal(w.item(LOX + U.bell).selected, false);
    await protect(false);
    await w.add(LOX + U.bell);
    assert.ok(w.item(LOX + U.bell).selected);
    await until('the button is back', () => w.entity(U.bell));
  });

  test('[L32] an unknown block is displayed but cannot be selected', async () => {
    const i = w.item(LOX + U.strange);
    assert.equal(i.status, 'unsupported');
    assert.deepEqual(i.value, { num: 3 });
    await w.add(LOX + U.strange);
    await w.calm();
    assert.equal(w.entity(U.strange), undefined);
  });

  test('[L28] what comes from the bridge is not offered to Loxone again', () => {
    w.bridge.flush();
    assert.deepEqual([...w.bridge.items.values()].filter((i) => i.source === 'ha').map((i) => i.type).sort(), ['binary_sensor', 'light', 'lock', 'scene', 'sensor', 'switch', 'switch']);
  });

  test('[L13] a stored command is not carried out', async () => {
    await w.add(LOX + U.lamp);
    await until('entity', () => w.entity(U.lamp));
    const topic = `loxone2mqtt/d/${U.lamp.replaceAll('-', '_')}/on/set`;
    await w.broker.publish(topic, 'OFF', true);
    await w.broker.restart();
    await until('back', () => w.bridge.mqtt.online && w.broker.retained.get('loxone2mqtt/bridge/status') === 'online');
    await w.calm();
    // A command stored on the broker is delivered with the retain flag on each new subscription.
    await w.broker.publish(topic, '', true);
    const before = w.sim.received.filter((c) => c.includes(U.lamp)).length;
    await w.restart();
    await w.calm();
    assert.equal(w.sim.received.filter((c) => c.includes(U.lamp)).length, before);
  });

  test('[L21] everything is there again after broker and Home Assistant have lost it', async () => {
    const all = w.broker.configs();
    assert.ok(all.length > 10);
    await w.broker.restart(true);
    await until('all devices again', () => w.broker.configs().length === all.length);
    w.broker.log.length = 0;
    await w.broker.publish('homeassistant/status', 'online');
    await until('sent again', () => w.broker.log.filter((m) => m.topic.endsWith('/config')).length >= all.length);
    assert.deepEqual(w.broker.configs(), all);
  });

  test('[L25] devices are unavailable while the Miniserver is away', async () => {
    await until('available', () => w.entity(U.temp) && w.ha.state(w.entity(U.temp)!) === '22.25');
    await w.sim.stop();
    await until('unavailable', () => w.ha.state(w.entity(U.temp)!) === 'unavailable');
    assert.equal(w.item(LOX + U.temp).status, 'waiting');
    await w.sim.start();
    await until('available again', () => w.ha.state(w.entity(U.temp)!) === '22.25');
  });

  test('[L23] a renamed block stays the same entity', async () => {
    const e = w.entity(U.lamp)!, n = w.broker.configs();
    w.sim.controls.find((c) => c.uuid === U.lamp)!.name = 'Deckenlampe';
    w.sim.lastModified = '2026-12-02 10:00:00';
    w.sim.dropAll();
    await until('new name', () => w.ha.entities.get(e)?.attributes.friendly_name === 'Deckenlampe');
    assert.deepEqual(w.broker.configs(), n);
  });

  test('[L11] blocks deselected while the broker is away are cleaned up later', async () => {
    await w.broker.stop();
    await until('offline', () => !w.bridge.mqtt.online);
    await w.drop(LOX + U.lamp);
    await w.bridge.close();
    await w.broker.start();
    await w.boot();
    await until('gone', () => !w.broker.configs().some((t) => t.includes(U.lamp.replaceAll('-', '_'))));
  });

  test('[L35] a new discovery prefix does not leave anything behind', async () => {
    const n = w.broker.configs().length;
    await w.do('settings/save', { mqtt: { discoveryPrefix: 'ha2' } });
    await until('moved', () => w.broker.configs().length === n && w.broker.configs().every((t) => t.startsWith('ha2/')));
    await w.do('settings/save', { mqtt: { discoveryPrefix: 'homeassistant' } });
    await until('moved back', () => w.broker.configs().length === n && w.broker.configs().every((t) => t.startsWith('homeassistant/')));
  });

  test('[L35] a new base topic does not leave anything behind', async () => {
    const under = (base: string) => [...w.broker.retained].filter(([t, v]) => t.startsWith(`${base}/`) && v !== '').map(([t]) => t);
    const n = under('loxone2mqtt').length;
    await w.do('settings/save', { mqtt: { baseTopic: 'other' } });
    await until('moved', () => under('other').length === n && under('loxone2mqtt').length === 0);
    await w.calm();
    assert.deepEqual(under('loxone2mqtt'), []);
    assert.equal(w.broker.retained.get('other/bridge/status'), 'online');
    // Changed while the broker and the Miniserver are away and the program restarts.
    await w.broker.stop();
    await w.sim.stop();
    await w.do('settings/save', { mqtt: { baseTopic: 'loxone2mqtt' } });
    await w.bridge.close();
    await w.broker.start();
    await w.boot(false);
    await until('the old status is gone', () => w.bridge.mqtt.online && !under('other').includes('other/bridge/status'));
    await w.sim.start();
    await until('moved back', () => under('loxone2mqtt').length === n && under('other').length === 0);
    await w.ready();
  });

  test('[L08] a refused subscription is shown and tried again', async () => {
    w.broker.refuse.add('loxone2mqtt/d/+/+/set');
    w.bridge.mqtt.retry();
    await until('shown', () => w.bridge.mqtt.health.msg?.code === 'mqtt.noSubscribe');
    assert.ok(w.bridge.meta().todos.some((t) => t.kind === 'fix-mqtt'));
    w.broker.refuse.clear();
    await until('works again', () => w.bridge.mqtt.health.state === 'ok');
  });

  test('[L30] a restart of the bridge switches nothing', async () => {
    const n = w.sim.received.filter((c) => c.includes('jdev/sps/io')).length, calls = w.ha.calls.length;
    await w.restart();
    await w.calm();
    assert.equal(w.sim.received.filter((c) => c.includes('jdev/sps/io')).length, n);
    assert.equal(w.ha.calls.length, calls);
    assert.deepEqual(w.ha.errors, []);
  });

  test('a deleted block is reported and can be deselected', async () => {
    w.sim.controls = w.sim.controls.filter((c) => c.uuid !== U.slider);
    w.sim.lastModified = '2026-12-03 10:00:00';
    w.sim.dropAll();
    await until('gone', () => w.bridge.lox.online && !w.bridge.lox.structure!.byUuid.has(U.slider) && w.item(LOX + U.slider).problem?.code === 'item.gone');
    await until('removed from Home Assistant', () => !w.entity(U.slider));
    await w.drop(LOX + U.slider);
    w.bridge.flush();
    assert.ok(!w.bridge.items.has(LOX + U.slider));
  });

  test('new blocks are announced, and adopted only if wanted', async () => {
    const block = (n: number) => ({ uuid: `20000001-0000-00${n}0-ffff00000000000${n}`, name: `Neu ${n}`, type: 'Switch', room: 'Küche', states: { active: 0 } });
    const reload = () => { w.sim.lastModified += '1'; w.sim.dropAll(); };
    w.sim.controls.push(block(1));
    reload();
    await until('announced', () => w.bridge.meta().todos.some((t) => t.kind === 'new-devices' && t.msg.params?.n === 1));
    await w.do('seen');
    assert.ok(!w.bridge.meta().todos.some((t) => t.kind === 'new-devices'));
    await w.do('settings/save', { autoAdopt: true });
    const gate = { ...block(3), name: 'Kellertor' }, realGate = { ...w.sim.find('Garagentor'), uuid: '20000001-0000-0040-ffff000000000004', name: 'Neu 4' };
    w.sim.controls.push(block(2), gate, realGate);
    reload();
    await until('adopted', () => w.entity(block(2).uuid));
    assert.equal(w.entity(block(1).uuid), undefined);
    await w.calm();
    // [L36] Gates are never adopted along with others.
    for (const g of [gate, realGate]) {
      assert.ok(w.item(LOX + g.uuid).sensitive);
      assert.ok(!w.item(LOX + g.uuid).selected && !w.entity(g.uuid));
    }
  });
});

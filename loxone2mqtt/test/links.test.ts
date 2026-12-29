// Home Assistant -> Loxone, on both ways.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { HA, LOX } from '../src/app.ts';
import type { ExportInfo, ItemDetails, PreviewLine, TestResult } from '../src/shared/types.ts';
import { U, until } from './helpers.ts';
import { freePort, freeUdpPort, World } from './world.ts';

const SOCKET = `${HA}switch.steckdose_kueche`, LAMP = `${HA}light.stehlampe`, LOCK = `${HA}lock.haustuer`, OUTSIDE = `${HA}sensor.aussen`, SCENE = `${HA}scene.kino`, WINDOW = `${HA}binary_sensor.fenster`;

describe('directly connected', () => {
  let w: World;
  const block = () => w.sim.find('Steckdose Küche');
  const direct = (id: string, points: Record<string, string>, confirmed = false) => w.do('link/save', { id, way: 'direct', confirmed, points: Object.entries(points).map(([ch, uuid]) => ({ ch, uuid, active: true })) });
  const switched = () => w.ha.calls.filter((c) => c.entity === 'switch.steckdose_kueche').length;
  before(async () => { w = await World.create(); });
  after(() => w.close());

  test('suggests the block with the same name first and only fitting types', async () => {
    const d = await w.do<ItemDetails>('item/details', { id: SOCKET });
    assert.equal(d.candidates.on![0]!.uuid, U.socket);
    assert.ok(d.candidates.on!.every((c) => c.type === 'Switch'));
    assert.ok(!d.candidates.on!.some((c) => c.uuid === U.secured));
    await assert.rejects(direct(SOCKET, { on: U.dimmer }), /link.badBlock/);
    await assert.rejects(direct(SOCKET, {}), /link.nothing/);
  });

  test('the socket is switched from both sides', async () => {
    w.ha.set('switch.steckdose_kueche', 'on');
    await until('known', () => w.bridge.ha.states.get('switch.steckdose_kueche')?.state === 'on');
    await direct(SOCKET, { on: U.socket });
    // The real device decides: Loxone follows it, not the other way round.
    await until('Loxone follows', () => block().states!.active === 1);
    assert.equal(switched(), 0);
    w.sim.set('Steckdose Küche', 'active', 0);
    await until('switched from Loxone', () => w.ha.state('switch.steckdose_kueche') === 'off');
    w.ha.call('switch.steckdose_kueche', 'turn_on');
    await until('switched in Home Assistant', () => block().states!.active === 1);
    assert.equal(w.item(SOCKET).status, 'ok');
    assert.equal(w.item(SOCKET).linkedTo, LOX + U.socket);
    const t = await w.do<TestResult>('item/test', { id: SOCKET });
    assert.ok(t.ok, JSON.stringify(t));
  });

  test('[L29] no loops: one operation, one command', async () => {
    await w.calm();
    const n = switched(), r = w.sim.received.filter((c) => c.includes(U.socket)).length;
    w.sim.set('Steckdose Küche', 'active', 0);
    await until('off', () => w.ha.state('switch.steckdose_kueche') === 'off');
    await w.calm();
    assert.equal(switched(), n + 1);
    assert.equal(w.sim.received.filter((c) => c.includes(U.socket)).length, r);
    w.ha.call('switch.steckdose_kueche', 'turn_on');
    await until('on', () => block().states!.active === 1);
    await w.calm();
    assert.equal(switched(), n + 1);
    assert.equal(w.sim.received.filter((c) => c.includes(U.socket)).length, r + 1);
  });

  test('[L29] fast switching and slow devices settle on the last wish', async () => {
    w.ha.faults.delay = 60;
    for (const v of [0, 1, 0, 1, 0]) { w.sim.set('Steckdose Küche', 'active', v); await new Promise((r) => setTimeout(r, 25)); }
    await w.calm();
    await until('off on both sides', () => w.ha.state('switch.steckdose_kueche') === 'off' && block().states!.active === 0);
    const n = switched();
    await w.calm();
    assert.equal(switched(), n);
    w.ha.faults.delay = 0;
  });

  test('a connected block does not appear in Home Assistant a second time', async () => {
    assert.equal(w.item(LOX + U.socket).status, 'linked');
    await w.add(LOX + U.socket);
    await w.calm();
    assert.deepEqual(w.broker.configs(), []);
    await assert.rejects(direct(`${HA}switch.buero`, { on: U.socket }), /link.blockUsed/);
  });

  test('[L30] after a restart of each party the real state applies and nothing is switched', async () => {
    const n = switched();
    // While the bridge is away, both sides move apart.
    await w.bridge.close();
    w.ha.set('switch.steckdose_kueche', 'on');
    block().states!.active = 0;
    await w.boot();
    await until('Loxone follows', () => block().states!.active === 1);
    w.sim.dropAll();
    await until('gone', () => !w.bridge.lox.online);
    block().states!.active = 0;
    await until('Loxone follows again', () => block().states!.active === 1);
    await w.ha.stop();
    await until('Home Assistant away', () => !w.bridge.ha.online);
    assert.equal(w.item(SOCKET).status, 'waiting');
    w.ha.entities.get('switch.steckdose_kueche')!.state = 'off';
    await w.ha.start();
    await until('Loxone follows Home Assistant', () => block().states!.active === 0);
    await w.calm();
    assert.equal(switched(), n);
  });

  test('a refused or ignored command is shown and Loxone goes back', async () => {
    w.ha.faults.refuse = new Set(['switch.steckdose_kueche']);
    w.sim.set('Steckdose Küche', 'active', 1);
    await until('shown', () => w.item(SOCKET).problem?.code === 'item.haNotAccepted');
    await until('back', () => block().states!.active === 0);
    w.ha.faults = { deaf: new Set(['switch.steckdose_kueche']) };
    w.sim.set('Steckdose Küche', 'active', 1);
    await until('back again', () => block().states!.active === 0);
    w.ha.faults = {};
    w.sim.set('Steckdose Küche', 'active', 1);
    await until('works again', () => w.ha.state('switch.steckdose_kueche') === 'on' && w.item(SOCKET).status === 'ok');
  });

  test('brightness, sensor and scene', async () => {
    await direct(LAMP, { on: U.lamp, brightness: U.dimmer });
    await until('off', () => w.sim.find('Lampe').states!.active === 0 && w.sim.find('Spots').states!.position === 0);
    w.sim.set('Spots', 'position', 60);
    await until('60 %', () => w.ha.entities.get('light.stehlampe')!.attributes.brightness === 153 && w.sim.find('Lampe').states!.active === 1);
    await direct(OUTSIDE, { value: U.slider });
    // The slider begins at 30: the block shows what it can, and that is no fault.
    await until('limited', () => w.sim.find('Sollwert Boiler').states!.value === 30);
    w.sim.set('Sollwert Boiler', 'value', 44);
    await until('a pure display goes back', () => w.sim.find('Sollwert Boiler').states!.value === 30);
    await direct(SCENE, { press: U.bell });
    const n = w.ha.calls.length;
    for (let i = 0; i < 2; i++) { w.sim.set('Gong', 'active', 1); w.sim.set('Gong', 'active', 0); await w.calm(); }
    assert.deepEqual(w.ha.calls.slice(n).map((c) => c.service), ['scene.turn_on', 'scene.turn_on']);
  });

  test('[L36] a lock needs a confirmation', async () => {
    await assert.rejects(direct(LOCK, { lock: U.viSwitch }), /link.confirm/);
    await direct(LOCK, { lock: U.viSwitch }, true);
    await until('locked', () => w.sim.find('VI Steckdose Büro').states!.active === 1);
    w.sim.set('VI Steckdose Büro', 'active', 0);
    await until('unlocked', () => w.ha.state('lock.haustuer') === 'unlocked');
  });

  test('[L36] a directly connected point cannot be moved to a lock without a confirmation', async () => {
    const at = (itemId: string, ch: string) => ({ name: 'Direkt', room: '', type: 'digital', unit: '', direction: 'both', link: { kind: 'entity', itemId, ch } });
    const { id } = await w.do<{ id: string }>('own/save', at(`${HA}switch.buero`, 'on'));
    const free = '20000001-0000-0041-ffff000000000001';
    w.sim.controls.push({ ...block(), uuid: free, name: 'Reserve', states: { active: 0 } });
    w.sim.lastModified += '1';
    w.sim.dropAll();
    await until('the new block', () => w.bridge.lox.online && w.bridge.lox.structure!.byUuid.has(free));
    await w.ready();
    await direct(id, { on: free });
    await assert.rejects(w.do('own/save', { id, ...at(LOCK, 'lock') }), /link.confirm/);
    await w.calm();
    assert.equal(w.bridge.cfg.own[id.slice(4)]?.link.kind === 'entity' && w.item(id).sensitive, false);
    await w.do('own/save', { id, ...at(LOCK, 'lock'), confirmed: true });
    assert.ok(w.item(id).sensitive);
    await w.do('own/delete', { id });
  });

  test('[L36] a gate of the Miniserver needs a confirmation before a device drives it', async () => {
    const gate = '20000001-0000-0042-ffff000000000001';
    w.sim.controls.push({ ...block(), uuid: gate, name: 'Garagentor Antrieb', states: { active: 0 } });
    w.sim.lastModified += '1';
    w.sim.dropAll();
    await until('the new block', () => w.bridge.lox.online && w.bridge.lox.structure!.byUuid.has(gate));
    await w.ready();
    const BUERO = `${HA}switch.buero`;
    const list = (await w.do<ItemDetails>('item/details', { id: BUERO })).candidates.on!;
    assert.equal(list.find((c) => c.uuid === gate)!.sensitive, true);
    assert.equal(list.find((c) => c.uuid === U.viSwitch)!.sensitive, false);
    await assert.rejects(direct(BUERO, { on: gate }), /link.confirm/);
    await assert.rejects(direct(WINDOW, { on: gate }), /link.confirm|link.nothing/);
    assert.ok(!w.bridge.linkedBlocks.has(gate));
    await direct(BUERO, { on: gate }, true);
    assert.ok(w.bridge.linkedBlocks.has(gate));
    await w.drop(BUERO);

    // The same for own points, also when an edit gives the gate another source.
    const at = (itemId: string, direction: string) => ({ name: 'Punkt', room: '', type: 'digital', unit: '', direction, link: { kind: 'entity', itemId, ch: 'on' } });
    const { id } = await w.do<{ id: string }>('own/save', at(BUERO, 'fromLoxone'));
    await direct(id, { on: gate }); // The gate is only read.
    for (const d of ['toLoxone', 'both']) await assert.rejects(w.do('own/save', { id, ...at(BUERO, d) }), /link.confirm/);
    await w.do('own/save', { id, ...at(BUERO, 'both'), confirmed: true });
    await w.do('own/save', { id, ...at(BUERO, 'both'), room: 'Flur' });
    await assert.rejects(w.do('own/save', { id, ...at(SOCKET, 'both') }), /link.confirm/);
    await w.do('own/delete', { id });
    const mq = { name: 'Punkt', room: '', type: 'digital', unit: '', direction: 'toLoxone', link: { kind: 'mqtt', stateTopic: 'x/s', commandTopic: '', path: '' } };
    const own = await w.do<{ id: string }>('own/save', mq);
    await assert.rejects(direct(own.id, { on: gate }), /link.confirm/);
    await w.do('own/delete', { id: own.id });
  });

  test('[L23] an entity with a new id stays connected', async () => {
    w.ha.rename('switch.steckdose_kueche', 'switch.kaffee');
    await until('followed', () => { w.bridge.flush(); return w.bridge.items.get(`${HA}switch.kaffee`)?.selected; });
    w.sim.set('Steckdose Küche', 'active', 0);
    await until('off', () => w.ha.state('switch.kaffee') === 'off');
    w.ha.rename('switch.kaffee', 'switch.steckdose_kueche');
    await until('back', () => { w.bridge.flush(); return w.bridge.items.get(SOCKET)?.selected; });
  });

  test('disconnecting gives the block back', async () => {
    const p = await w.do<PreviewLine[]>('select/preview', { add: [], remove: [SOCKET] });
    assert.equal(p[0]!.note?.code, 'preview.back');
    await w.drop(SOCKET);
    assert.equal(w.item(LOX + U.socket).status, 'off');
    const n = w.ha.calls.length;
    w.sim.set('Steckdose Küche', 'active', 1);
    await w.calm();
    assert.equal(w.ha.calls.length, n);
  });
});

describe('with templates', () => {
  let w: World;
  const input = (title: string) => w.sim.udpInputs.find((i) => i.title === title)?.value;
  before(async () => { w = await World.create(); });
  after(() => w.close());

  test('the socket reports its state and is switched', async () => {
    assert.ok((await w.add(SOCKET)).exportNeeded);
    assert.equal(w.item(SOCKET).problem?.code, 'item.noExport');
    assert.ok(w.bridge.meta().todos.some((t) => t.kind === 'export'));
    const e = await w.do<ExportInfo>('export/create', { scope: 'new' });
    assert.deepEqual(e.files.map((f) => [f.name, f.count]), [['VIU_Loxone2MQTT_1.xml', 1], ['VO_Loxone2MQTT_1.xml', 1]]);
    assert.equal(w.item(SOCKET).problem?.code, 'item.noImport');
    for (const f of e.files) w.sim.importTemplate(w.api.file(e.id, f.name)!);
    await w.do('export/confirm', { id: e.id });
    await until('state', () => input('Steckdose Küche') === 0);
    assert.equal(w.item(SOCKET).status, 'ok');
    let t = await w.do<TestResult>('item/test', { id: SOCKET });
    assert.equal(t.msg.code, 'test.partly');
    assert.equal(await w.sim.output('Steckdose Küche', 1), 200);
    await until('on', () => w.ha.state('switch.steckdose_kueche') === 'on' && input('Steckdose Küche') === 1);
    t = await w.do<TestResult>('item/test', { id: SOCKET });
    assert.ok(t.ok, JSON.stringify(t));
    w.ha.call('switch.steckdose_kueche', 'turn_off');
    await until('off', () => input('Steckdose Küche') === 0);
  });

  test('[L15] on/off values hold: the template uses an analog value', () => {
    const e = w.bridge.cfg.exports[0]!;
    const xml = w.api.file(e.id, e.files[0]!.name)!;
    assert.match(xml, /Check="[a-z0-9]{8}=\\v"/);
    assert.match(xml, /<VirtualInUdpCmd[^>]* Analog="true"/);
  });

  test('[L29] the echo of a status causes no command', async () => {
    const n = w.ha.calls.length;
    await w.sim.output('Steckdose Küche', 0);
    await w.calm();
    assert.equal(w.ha.calls.length, n);
  });

  test('only released devices with the right key, nothing else', async () => {
    const o = w.sim.httpOutputs[0]!;
    const get = async (p: string, method = 'GET') => (await fetch(o.address + p, { method })).status;
    const n = w.ha.calls.length;
    assert.equal(await get('/'), 404);
    assert.equal(await get('/api/log'), 404);
    assert.equal(await get(o.on.replace(/c\/[^/]+/, 'c/falsch')), 404);
    assert.equal(await get(o.on, 'POST'), 404);
    assert.equal(await get(o.on.replace(/[^/]+$/, 'abc')), 400);
    assert.equal(w.ha.calls.length, n);
  });

  test('a lamp is split into on/off and brightness, a scene gets a command only', async () => {
    await w.add(LAMP, SCENE, OUTSIDE, WINDOW);
    const plan = await w.do<{ new: string[]; all: string[] }>('export/plan');
    assert.equal(plan.new.length, 4);
    assert.equal(plan.all.length, 5);
    const e = await w.export();
    assert.deepEqual(e.files.map((f) => f.count), [4, 3]);
    await until('value', () => input('Außentemperatur') === 7.5 && input('Fenster Bad') === 0);
    await w.sim.output('Wohnzimmer Stehlampe Helligkeit', 50);
    await until('50 %', () => input('Wohnzimmer Stehlampe Helligkeit') === 50 && input('Wohnzimmer Stehlampe Ein/Aus') === 1);
    const n = w.ha.calls.length;
    await w.sim.output('Wohnzimmer Kino', 1);
    await w.sim.output('Wohnzimmer Kino', 1);
    await until('twice', () => w.ha.calls.length === n + 2);
    w.ha.set('sensor.aussen', '-3.25');
    await until('negative', () => input('Außentemperatur') === -3.25);
  });

  test('[L31] every export has its own file name', async () => {
    await assert.rejects(w.do('export/create', { scope: 'new' }), /export.none/);
    await w.do('export/create', { scope: 'all' });
    const names = w.bridge.cfg.exports.flatMap((e) => e.files.map((f) => f.name));
    assert.equal(new Set(names).size, names.length);
    assert.equal(names.length, 6);
  });

  test('[L20] the second press of a button is not swallowed', async () => {
    const n = w.ha.calls.length;
    await Promise.all([1, 1, 1].map((v) => w.sim.output('Wohnzimmer Kino', v)));
    await w.calm();
    assert.equal(w.ha.calls.length, n + 3);
  });

  test('[L23] keys survive renaming, deselecting and a restart', async () => {
    w.ha.set('switch.steckdose_kueche', 'off', { friendly_name: 'Kaffeemaschine' });
    await w.drop(SOCKET);
    assert.equal(await w.sim.output('Steckdose Küche', 1), 404);
    assert.equal(w.ha.state('switch.steckdose_kueche'), 'off');
    await w.restart();
    assert.equal((await w.add(SOCKET)).exportNeeded, false);
    assert.equal(await w.sim.output('Steckdose Küche', 1), 200);
    await until('on', () => input('Steckdose Küche') === 1);
  });

  test('[L30] after a reconnect all values are sent again and nothing is switched', async () => {
    const n = w.ha.calls.length;
    for (const i of w.sim.udpInputs) i.value = null;
    w.sim.dropAll();
    await until('all again', () => w.sim.udpInputs.every((i) => i.value !== null));
    await w.calm();
    assert.equal(w.ha.calls.length, n);
  });

  test('[L37] start-up values of the Miniserver switch nothing', async () => {
    w.bridge.opt.tuning!.grace = 60_000;
    w.sim.dropAll();
    await until('back', () => !w.bridge.lox.online);
    await until('online', () => w.bridge.lox.online);
    const n = w.ha.calls.length;
    assert.equal(await w.sim.output('Steckdose Küche', 0), 503);
    assert.equal(await w.sim.output('Wohnzimmer Kino', 1), 503);
    await w.calm();
    assert.equal(w.ha.calls.length, n);
    w.bridge.opt.tuning!.grace = 0;
  });

  test('[L19] status continues after an error of the UDP socket', async () => {
    const x = w.bridge.xml as unknown as { socket: import('node:dgram').Socket };
    x.socket.emit('error', new Error('ENETUNREACH'));
    w.ha.set('sensor.aussen', '12');
    await until('value', () => input('Außentemperatur') === 12);
  });

  test('a new port or address asks for a new export', async () => {
    await w.do('settings/save', { xml: { udpPort: await freeUdpPort() } });
    assert.equal(w.item(OUTSIDE).problem?.code, 'export.changed');
    assert.ok((await w.do<{ new: string[] }>('export/plan')).new.length > 0);
    await w.do('settings/save', { xml: { udpPort: w.sim.udpPort } });
    assert.equal(w.item(OUTSIDE).status, 'ok');
  });

  test('a busy port is reported', async () => {
    const s = net.createServer();
    await new Promise<void>((r) => s.listen(0, () => r()));
    const { port } = s.address() as net.AddressInfo;
    await w.do('settings/save', { xml: { httpPort: port } });
    await until('reported', () => w.bridge.meta().health.bridge.msg?.code === 'http.portBusy');
    s.close();
    await w.do('settings/save', { xml: { httpPort: w.httpPort } });
    await until('fine again', () => w.bridge.meta().health.bridge.state === 'ok');
  });

  test('own inputs and outputs over MQTT', async () => {
    const own = { name: 'PV Leistung', room: 'Garage', type: 'analog', unit: 'W', direction: 'both', link: { kind: 'mqtt', stateTopic: 'pv/status', commandTopic: 'pv/limit', path: 'p.now' } };
    await assert.rejects(w.do('own/save', { ...own, link: { ...own.link, stateTopic: 'pv/#' } }), /own.badTopic/);
    await assert.rejects(w.do('own/save', { ...own, link: { ...own.link, commandTopic: 'loxone2mqtt/d/x/on/set' } }), /own.badTopic/);
    await assert.rejects(w.do('own/save', { ...own, name: '' }), /own.incomplete/);
    const { id } = await w.do<{ id: string }>('own/save', own);
    await w.add(id);
    await w.export('one', id);
    await until('subscribed', () => w.bridge.mqtt.health.state === 'ok');
    await w.calm();
    await w.broker.publish('pv/status', '{"p":{"now":1234.5}}');
    await until('in Loxone', () => input('Garage PV Leistung') === 1234.5);
    await w.sim.output('Garage PV Leistung', 800);
    await until('limit', () => w.broker.log.some((m) => m.topic === 'pv/limit' && /800/.test(m.payload)));
    await w.do('own/delete', { id });
    assert.ok(!w.bridge.items.has(id));
  });

  test('own input from one value of an entity', async () => {
    const { id } = await w.do<{ id: string }>('own/save', { name: 'Lampe ist an', room: '', type: 'digital', unit: '', direction: 'toLoxone', link: { kind: 'entity', itemId: LAMP, ch: 'on' } });
    await w.add(id);
    const e = await w.export('one', id);
    assert.deepEqual(e.files.map((f) => f.kind), ['in']);
    await until('on', () => input('Lampe ist an') === 1);
    await w.do('own/save', { id, name: 'Lampe an', room: '', type: 'digital', unit: '', direction: 'toLoxone', link: { kind: 'entity', itemId: LAMP, ch: 'on' } });
    w.ha.call('light.stehlampe', 'turn_off');
    await until('the imported input keeps working', () => input('Lampe ist an') === 0);
  });

  describe('an attribute instead of the state', () => {
    const at = (attr: string, x: object = {}) => ({ name: 'Extra', room: '', type: 'analog', unit: '', direction: 'both', link: { kind: 'entity', itemId: `${HA}sensor.akku`, ch: 'value', attr }, ...x });
    const save = async (x: object) => (await w.do<{ id: string }>('own/save', x)).id;
    before(async () => {
      w.ha.add('sensor.akku', '21.5', { friendly_name: 'Fühler', unit_of_measurement: '°C', battery_level: 87, charging: true, mode: 'eco', spin_speed: 1200, weather_code: 3, session_energy: 4.2, charging_session_energy: 1, sessionDuration: 5, barcode: 'x1', ieee: '0x00158d0001', api_keys: 'x', keys: 'x', codes: 'x', pins: 'x', authentication: 'x', webhook_id: 'x', session: 'x', session_key: 'x', session_time_token: 'x', serial: null, list: [1], nested: { a: 1 }, wind_speed: 3, wind_speed_unit: 'm/s', access_token: 'geheim', accessToken: 'x', wifiPassword: 'x', Token: 'x', Password: 'x', api_key: 'x', apiKey: 'x', passwort: 'x', passwd: 'x', pwd: 'x', pin: 1234, PIN: 1, 'user pin': 1, alarm_pin_code: 1, WIFIPin: 1, wifi_pw: 1, pw: 1, passkey: 1, wifikey: 1, session_id: 1, sessionId: 1, oauth: 1, zugangscode: 1, 'türcode': 1, stream: 'http://x/y?authSig=1' });
      await until('known', () => { w.bridge.flush(); return w.bridge.items.has(`${HA}sensor.akku`) && w.bridge.ha.entities.has('sensor.akku'); });
    });

    test('offers single values with type and unit, no lists and no secrets', async () => {
      const d = await w.do<ItemDetails>('item/details', { id: `${HA}sensor.akku` });
      assert.deepEqual(d.attributes, [
        { name: 'barcode', type: 'text', unit: '', value: { text: 'x1' } },
        { name: 'battery_level', type: 'analog', unit: '%', value: { num: 87, unit: '%' } },
        { name: 'charging', type: 'digital', unit: '', value: { on: true } },
        { name: 'charging_session_energy', type: 'analog', unit: '', value: { num: 1 } },
        { name: 'ieee', type: 'text', unit: '', value: { text: '0x00158d0001' } },
        { name: 'mode', type: 'text', unit: '', value: { text: 'eco' } },
        { name: 'sessionDuration', type: 'analog', unit: '', value: { num: 5 } },
        { name: 'session_energy', type: 'analog', unit: '', value: { num: 4.2 } },
        { name: 'spin_speed', type: 'analog', unit: '', value: { num: 1200 } },
        { name: 'weather_code', type: 'analog', unit: '', value: { num: 3 } },
        { name: 'wind_speed', type: 'analog', unit: 'm/s', value: { num: 3, unit: 'm/s' } },
      ]);
      assert.equal((await w.do<ItemDetails>('item/details', { id: LOX + U.lamp })).attributes, undefined);
    });

    test('a number travels over a template, also when only the attribute changes', async () => {
      const id = await save(at('battery_level', { name: 'Fühler Akku', unit: '%' }));
      const o = Object.values(w.bridge.cfg.own).find((x) => x.name === 'Fühler Akku')!;
      assert.deepEqual([o.direction, o.link], ['toLoxone', { kind: 'entity', itemId: `${HA}sensor.akku`, ch: '', attr: 'battery_level' }]);
      await w.add(id);
      const e = await w.export('one', id);
      assert.deepEqual(e.files.map((f) => f.kind), ['in'], 'attributes cannot be set');
      await until('87', () => input('Fühler Akku') === 87);
      w.ha.set('sensor.akku', '21.5', { battery_level: 86 });
      await until('86', () => input('Fühler Akku') === 86);
      assert.equal(w.item(id).status, 'ok');
      // Nothing is sent for a missing value, and the page says why.
      w.ha.set('sensor.akku', '21.5', { battery_level: null });
      await until('noticed', () => w.item(id).problem?.code === 'item.noAttribute');
      assert.equal(w.item(id).status, 'waiting');
      w.ha.set('sensor.akku', 'unavailable', { battery_level: 5 });
      await until('unavailable', () => w.item(id).problem?.code === 'item.unavailable');
      await w.calm();
      assert.equal(input('Fühler Akku'), 86);
      w.ha.set('sensor.akku', '21.5', { battery_level: 80 });
      await until('80', () => input('Fühler Akku') === 80);
      w.ha.rename('sensor.akku', 'sensor.akku_neu');
      w.ha.set('sensor.akku_neu', '21.5', { battery_level: 79 });
      await until('still connected after renaming', () => input('Fühler Akku') === 79);
      w.ha.rename('sensor.akku_neu', 'sensor.akku');
      await until('old name', () => w.bridge.haDevices.has('sensor.akku') && JSON.stringify(w.bridge.cfg.own).includes('sensor.akku"'));
      await w.do('own/delete', { id });
    });

    test('another source brings its value at once, over a template and directly', async () => {
      const state = { link: { kind: 'entity', itemId: `${HA}sensor.akku`, ch: 'value' }, direction: 'toLoxone', name: 'Quelle' };
      const id = await save(at('', state));
      await w.add(id);
      await w.export('one', id);
      await until('state', () => input('Quelle') === 21.5);
      await save({ id, ...at('wind_speed', { name: 'Quelle' }) });
      await until('attribute', () => input('Quelle') === 3);
      await save({ id, ...at('', state) });
      await until('state again', () => input('Quelle') === 21.5);
      await w.do('own/delete', { id });

      const lamp = w.sim.find('VI Steckdose Büro').states!;
      const d = await save(at('charging', { type: 'digital' }));
      await w.do('link/save', { id: d, way: 'direct', confirmed: false, points: [{ ch: 'on', uuid: U.viSwitch, active: true }] });
      w.ha.set('sensor.akku', '21.5', { charging: true, plugged: false });
      await until('charging', () => lamp.active === 1);
      await save({ id: d, ...at('plugged', { type: 'digital' }) });
      await until('not plugged', () => lamp.active === 0);
      await w.do('own/delete', { id: d });
    });

    test('a topic read in another way brings its value at once', async () => {
      const mq = (path: string) => ({ name: 'Feld', room: '', type: 'analog', unit: '', direction: 'toLoxone', link: { kind: 'mqtt', stateTopic: 'feld/x', commandTopic: '', path } });
      const id = await save(mq('a'));
      await w.add(id);
      await w.export('one', id);
      await w.calm();
      await w.broker.publish('feld/x', '{"a":1,"b":2}');
      await until('a', () => input('Feld') === 1);
      await save({ id, ...mq('b') });
      await until('b', () => input('Feld') === 2);

      // A topic that another point already hears.
      const other = await save({ ...mq('a'), name: 'Zweiter', link: { ...mq('a').link, stateTopic: 'feld/y' } });
      await w.calm();
      await w.broker.publish('feld/y', '{"a":7}');
      await until('the other one', () => { const v = w.item(other).value; return !!v && 'num' in v && v.num === 7; });
      const y = (path: string, stateTopic = 'feld/y') => ({ id, ...mq(path), link: { ...mq(path).link, stateTopic } });
      await save(y('a'));
      await until('7', () => input('Feld') === 7);
      assert.equal(w.item(id).status, 'ok');
      // No value: the page says so instead of "works".
      for (const x of [y('fehlt'), y('a', 'feld/leer')]) {
        await save(x);
        assert.deepEqual([w.item(id).status, w.item(id).problem?.code], ['waiting', 'item.noMessage']);
      }
      await w.do('own/delete', { id: other });
      await w.do('own/delete', { id });
    });

    test('nothing of the old source is left on a direct connection', async () => {
      const sw = (e: string) => ({ name: 'Quelle', room: '', type: 'digital', unit: '', direction: 'both', link: { kind: 'entity', itemId: HA + e, ch: 'on' } });
      const lamp = w.sim.find('VI Steckdose Büro').states!;
      w.ha.add('switch.alt', 'on', { friendly_name: 'Alt' });
      w.ha.add('switch.neu', 'unknown', { friendly_name: 'Neu' });
      await until('known', () => w.bridge.haDevices.has('switch.alt') && w.bridge.haDevices.has('switch.neu'));
      const id = await save(sw('switch.alt'));
      await w.do('link/save', { id, way: 'direct', confirmed: false, points: [{ ch: 'on', uuid: U.viSwitch, active: true }] });
      await until('on', () => lamp.active === 1);
      await save({ id, ...sw('switch.neu') });
      assert.deepEqual([w.item(id).status, w.item(id).problem?.code], ['waiting', 'item.noValue']);
      const n = w.ha.calls.length;
      w.sim.set('VI Steckdose Büro', 'active', 0);
      await w.calm();
      assert.equal(w.ha.calls.length, n, 'the state of the new device is unknown, so nothing is switched');
      w.ha.set('switch.neu', 'on');
      await until('follows the new device', () => lamp.active === 1);
      await w.do('own/delete', { id });
    });

    test('on/off and text go directly to a block', async () => {
      const direct = (id: string, ch: string, uuid: string, confirmed = false) => w.do('link/save', { id, way: 'direct', confirmed, points: [{ ch, uuid, active: true }] });
      const on = await save(at('charging', { type: 'digital' })), text = await save(at('mode', { type: 'text' }));
      await direct(on, 'on', U.viSwitch);
      await direct(text, 'text', U.text);
      await until('charging', () => w.sim.find('VI Steckdose Büro').states!.active === 1);
      await until('mode', () => w.sim.find('Nachricht').states!.text === 'eco');
      w.ha.set('sensor.akku', '21.5', { charging: false, mode: 'boost' });
      await until('not charging', () => w.sim.find('VI Steckdose Büro').states!.active === 0);
      await until('new mode', () => w.sim.find('Nachricht').states!.text === 'boost');
      await w.do('own/delete', { id: on });
      await w.do('own/delete', { id: text });
    });

    test('[L36] an attribute that drives a gate of the Miniserver needs a confirmation, another attribute again', async () => {
      const uuid = '20000001-0000-0044-ffff000000000001';
      w.sim.controls.push({ ...w.sim.find('VI Steckdose Büro'), uuid, name: 'Hoftor Antrieb', states: { active: 0 } });
      w.sim.lastModified += '1';
      w.sim.dropAll();
      await until('the gate is known', () => w.bridge.lox.online && w.bridge.lox.structure!.byUuid.has(uuid));
      await w.ready();
      const id = await save(at('charging', { type: 'digital' }));
      const link = (confirmed: boolean) => w.do('link/save', { id, way: 'direct', confirmed, points: [{ ch: 'on', uuid, active: true }] });
      await assert.rejects(link(false), /link.confirm/);
      await link(true);
      await assert.rejects(save({ id, ...at('battery_level', { type: 'digital' }) }), /link.confirm/);
      await save({ id, ...at('charging', { type: 'digital', name: 'Anderer Name' }) });
      await w.do('own/delete', { id });
    });
  });

  test('[L36] editing a running point cannot reach a lock without a confirmation', async () => {
    const at = (itemId: string, ch: string, x: object = {}) => ({ name: 'Punkt', room: '', type: 'digital', unit: '', direction: 'both', link: { kind: 'entity', itemId, ch }, ...x });
    const { id } = await w.do<{ id: string }>('own/save', at(LAMP, 'on'));
    await w.add(id);
    const before = structuredClone([w.bridge.cfg.own, w.bridge.cfg.links]);
    await assert.rejects(w.do('own/save', { id, ...at(LOCK, 'lock') }), /link.confirm/);
    await assert.rejects(w.do('own/save', { id, ...at(LAMP, 'on', { name: 'Garagentor' }) }), /link.confirm/);
    assert.deepEqual([w.bridge.cfg.own, w.bridge.cfg.links], before, 'nothing was saved');
    // Home Assistant is away and the entity is not known: in doubt it is a lock.
    const known = w.bridge.haDevices.get('lock.haustuer')!;
    w.bridge.haDevices.delete('lock.haustuer');
    await assert.rejects(w.do('own/save', { id, ...at(LOCK, 'lock') }), /item.gone/);
    assert.ok(w.bridge.ownGuarded(at(LOCK, 'lock') as Parameters<typeof w.bridge.ownGuarded>[0]), 'activating it needs a confirmation');
    w.bridge.haDevices.set('lock.haustuer', known);
    assert.deepEqual([w.bridge.cfg.own, w.bridge.cfg.links], before);
    // Only reading the lock is harmless, operating it is not.
    await w.do('own/save', { id, ...at(LOCK, 'lock', { direction: 'toLoxone' }) });
    await assert.rejects(w.do('own/save', { id, ...at(LOCK, 'lock') }), /link.confirm/);
    await w.do('own/save', { id, ...at(LOCK, 'lock'), confirmed: true });
    assert.ok(w.item(id).sensitive && w.item(id).selected);
    // Confirmed once: another room or name is no new decision.
    await w.do('own/save', { id, ...at(LOCK, 'lock', { room: 'Flur', name: 'Haustür' }) });
    await w.do('own/delete', { id });
  });

  test('[L36] an own MQTT point with the name of a gate needs a confirmation', async () => {
    const own = (name: string, commandTopic = 'x/set', direction = 'both') => ({ name, room: '', type: 'digital', unit: '', direction, link: { kind: 'mqtt', stateTopic: 'x/state', commandTopic, path: '' } });
    for (const o of [own('Garagentor'), own('Punkt', 'haus/garage_tor/set')]) {
      const { id } = await w.do<{ id: string }>('own/save', o);
      assert.ok(w.item(id).sensitive);
      await assert.rejects(w.add(id), /link.confirm/);
      await assert.rejects(w.do('link/save', { id, way: 'xml', points: [{ ch: 'on', active: true }] }), /link.confirm/);
      await w.do('select/apply', { add: [id], remove: [], confirmed: [id] });
      assert.ok(w.item(id).selected);
      await assert.rejects(w.do('own/save', { id, ...o, link: { ...o.link, commandTopic: 'haus/tor2/set' } }), /link.confirm/);
      await w.do('own/delete', { id });
    }
    const { id } = await w.do<{ id: string }>('own/save', own('Garagentor', '', 'toLoxone'));
    assert.ok(!w.item(id).sensitive, 'only displayed');
    await w.do('own/delete', { id });
  });

  test('changing the way takes the commands over completely', async () => {
    await w.do('link/save', { id: SOCKET, way: 'direct', points: [{ ch: 'on', uuid: U.socket, active: true }] });
    assert.equal(await w.sim.output('Steckdose Küche', 1), 404);
    await until('equal', () => w.sim.find('Steckdose Küche').states!.active === Number(w.ha.state('switch.steckdose_kueche') === 'on'));
  });
});

test('without a Supervisor the stored addresses count, even if the way was never chosen', async () => {
  const w = await World.create();
  try {
    await w.bridge.close();
    const f = path.join(w.dir, 'config.json');
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    c.mqtt.mode = c.ha.mode = 'auto';
    fs.writeFileSync(f, JSON.stringify(c));
    await w.boot();
    const r = await w.do<{ ok: boolean }>('mqtt/test', { mode: 'auto', host: '127.0.0.1', port: w.broker.port, user: w.broker.user, password: null });
    assert.equal(r.ok, true);
  } finally { await w.close(); }
});

test('a container may offer the command port under another number', async () => {
  const inside = await freePort();
  const w = await World.create((x) => { x.opt = { commandPort: inside }; });
  // What Docker does with "outside:inside".
  const mapping = net.createServer((c) => { const to = net.connect(inside, '127.0.0.1'); c.pipe(to).pipe(c); for (const x of [c, to]) x.on('error', () => { c.destroy(); to.destroy(); }); });
  await new Promise<void>((r) => mapping.listen(w.httpPort, '127.0.0.1', () => r()));
  try {
    assert.equal(w.bridge.meta().health.bridge.state, 'ok');
    await w.add(SOCKET);
    const e = await w.export('one', SOCKET);
    const out = w.api.file(e.id, e.files.find((x) => x.kind === 'out')!.name)!;
    assert.ok(out.includes(`http://127.0.0.1:${w.httpPort}`) && !out.includes(String(inside)), 'the template names the port outside');
    assert.equal(await w.sim.output('Steckdose Küche', 1), 200);
    await until('switched', () => w.ha.state('switch.steckdose_kueche') === 'on');
  } finally {
    mapping.close();
    await w.close();
  }
});

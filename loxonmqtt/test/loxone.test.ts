import assert from 'node:assert/strict';
import * as net from 'node:net';
import type { AddressInfo } from 'node:net';
import { after, afterEach, beforeEach, describe, test } from 'node:test';
import { LoxoneClient, MAX_COMMANDS, type LoxoneTuning } from '../src/loxone/client.ts';
import { buildTextTable, buildValueTable, parseAddress, parseTextTable, parseValueTable } from '../src/loxone/protocol.ts';
import { parseFormat } from '../src/loxone/structure.ts';
import { sampleHouse, sleep, U, until } from './helpers.ts';
import type { SimMiniserver } from './sim/miniserver.ts';

const FAST: LoxoneTuning = { askAfter: 60, deadAfter: 200, requestTimeout: 1500, attemptTimeout: 1500, minDelay: 20, maxDelay: 100, loginPause: 60_000, structurePoll: 100 };

let sim: SimMiniserver;
let client: LoxoneClient;
const open: LoxoneClient[] = [];

function connect(tuning: LoxoneTuning = FAST, password = sim.password): LoxoneClient {
  client = new LoxoneClient('098802e1-02b4-603c-ffffeee000d80cfd', tuning);
  open.push(client);
  client.configure({ address: `127.0.0.1:${sim.port}`, user: sim.user, password, ignoreCertificate: false });
  return client;
}
const stateOf = (uuid: string, state: string) => client.states.get(sim.stateUuid(sim.find(uuid), state));

beforeEach(async () => { sim = sampleHouse(); await sim.start(); });
afterEach(async () => { for (const c of open.splice(0)) await c.close(); await sim.stop(); });
after(() => sleep(0));

describe('wire format', () => {
  test('value and text tables survive a round trip', () => {
    assert.deepEqual(parseValueTable(buildValueTable([[U.lamp, 21.5], [U.temp, -3]])), [[U.lamp, 21.5], [U.temp, -3]]);
    assert.deepEqual(parseTextTable(buildTextTable([[U.text, 'Grüße'], [U.lamp, ''], [U.temp, 'abcd']])), [[U.text, 'Grüße'], [U.lamp, ''], [U.temp, 'abcd']]);
  });

  test('[L16] addresses are accepted the way people paste them', () => {
    assert.deepEqual(parseAddress(' http://192.168.1.10/ '), { host: '192.168.1.10', port: 80, tls: false });
    assert.deepEqual(parseAddress('192.168.1.10:8080'), { host: '192.168.1.10', port: 8080, tls: false });
    assert.deepEqual(parseAddress('miniserver.local'), { host: 'miniserver.local', port: 80, tls: false });
    assert.deepEqual(parseAddress('https://ms.example/dev/'), { host: 'ms.example', port: 443, tls: true });
    assert.equal(parseAddress(''), null);
    assert.equal(parseAddress('ftp://x'), null);
    assert.equal(parseAddress('192.168.1.10 80'), null);
  });

  test('number formats give unit and decimals', () => {
    assert.deepEqual(parseFormat('%.1f°C'), { unit: '°C', decimals: 1 });
    assert.deepEqual(parseFormat('%.0f%%'), { unit: '%', decimals: 0 });
    assert.deepEqual(parseFormat('<v.2> kW'), { unit: 'kW', decimals: 2 });
    assert.deepEqual(parseFormat('%d'), { unit: '', decimals: 0 });
    assert.deepEqual(parseFormat(undefined), { unit: '', decimals: 1 });
  });
});

describe('login and data', () => {
  test('logs in encrypted, reads the program and all states', async () => {
    connect();
    await until('online', () => client.online);
    await until('states', () => stateOf(U.temp, 'value') === 21.5);
    assert.equal(client.structure!.controls.length, sim.controls.length);
    assert.equal(client.structure!.byUuid.get(U.socket)!.room, 'Küche');
    assert.equal(stateOf(U.light, 'activeMoods'), '[778]');
  });

  test('commands reach the block and the new state comes back', async () => {
    connect();
    await until('online', () => client.online);
    await client.command(U.socket, 'on');
    await until('state', () => stateOf(U.socket, 'active') === 1);
    await client.command(U.text, 'Hallo Küche & "Co"');
    await until('text', () => stateOf(U.text, 'text') === 'Hallo Küche & "Co"');
  });

  test('a changed program is read again', async () => {
    connect();
    await until('online', () => client.online);
    sim.controls.push({ uuid: '20000001-0000-0001-ffff000000000001', name: 'Neu', type: 'Switch', states: { active: 0 } });
    sim.lastModified = '2026-12-02 11:00:00';
    await until('new block', () => client.structure?.byUuid.has('20000001-0000-0001-ffff000000000001'));
  });

  test('the connection test does not disturb the running connection', async () => {
    connect();
    await until('online', () => client.online);
    const r = await client.test({ address: `http://127.0.0.1:${sim.port}/`, user: sim.user, password: sim.password, ignoreCertificate: false });
    assert.equal(r.structure.name, 'Musterhaus');
    assert.ok(client.online);
    await until('only one left', () => sim.openConnections === 1);
  });
});

describe('connection troubles', () => {
  test('[L01] old connections are closed on every reconnect', async () => {
    connect();
    for (let i = 0; i < 5; i++) {
      await until('online', () => client.online);
      const n = sim.wsOpened;
      client.retry();
      await until('new connection', () => sim.wsOpened > n);
    }
    await until('online', () => client.online);
    await until('exactly one connection', () => sim.openConnections === 1);
  });

  test('[L02] an attempt that hangs is given up and does not disturb the next one', async () => {
    sim.faults.hang = true;
    connect({ ...FAST, attemptTimeout: 150 });
    await until('timeout reported', () => client.health.state === 'error' && client.health.msg?.code === 'conn.timeout');
    sim.faults.hang = false;
    await until('online', () => client.online);
    await sleep(300);
    assert.ok(client.online, 'the stale attempt must not close the new connection');
    assert.equal(sim.openConnections, 1);
  });

  test('[L03] silence is noticed within the limit', async () => {
    connect();
    await until('online', () => client.online);
    const t = Date.now();
    sim.faults.silent = true;
    await until('loss noticed', () => !client.online, 2000);
    assert.ok(Date.now() - t < 1000);
    sim.faults.silent = false;
    await until('back', () => client.online);
  });

  test('[L03] a quiet house is not mistaken for a dead connection', async () => {
    connect();
    await until('online', () => client.online);
    await sleep(600);
    assert.equal(sim.wsOpened, 1);
  });

  test('[L04] pauses stay short and it never gives up', async () => {
    const port = sim.port;
    connect();
    await until('online', () => client.online);
    await sim.stop();
    await sleep(1500); // many failed attempts
    assert.equal(client.health.state === 'error' || client.health.state === 'connecting', true);
    await sim.start(port);
    const t = Date.now();
    await until('back', () => client.online, 2000);
    assert.ok(Date.now() - t < 1500);
  });

  test('[L05] a wrong password is tried a few times, then there is a long pause', async () => {
    connect({ ...FAST, minDelay: 5 }, 'wrong');
    await until('three tries', () => sim.logins === 3);
    await sleep(400);
    assert.equal(sim.logins, 3);
    assert.equal(client.health.msg?.code, 'lox.badLogin');
    client.retry();
    await until('a person may try at once', () => sim.logins === 4);
  });

  for (const [code, reason, expected] of [[460, undefined, 'lox.mfa'], [462, undefined, 'lox.mfa'], [401, 'pwdChangeRequired', 'lox.pwdChange'], [423, undefined, 'lox.userDisabled']] as const) {
    test(`[L06] login answer ${code} ${reason ?? ''} stops at once with an explanation`, async () => {
      sim.faults.loginCode = code;
      if (reason) sim.faults.loginReason = reason;
      connect();
      await until('explained', () => client.health.msg?.code === expected);
      await sleep(300);
      assert.equal(sim.logins, 1);
    });
  }

  test('[L05] close code 4003 (blocked) leads to a long pause', async () => {
    sim.faults.closeOnOpen = 4003;
    connect();
    await until('explained', () => client.health.msg?.code === 'lox.blocked');
    const n = sim.wsOpened;
    await sleep(300);
    assert.equal(sim.wsOpened, n);
  });

  test('[L07] the token is reused on reconnect, renewed in time and cancelled at the end', async () => {
    sim.tokenLife = 3;
    connect();
    await until('online', () => client.online);
    sim.dropAll();
    await until('token login', () => sim.tokenLogins === 1 && client.online);
    assert.equal(sim.logins, 1);
    const first = [...sim.tokens][0];
    // Ends in the moment of the renewal, when the answer with the new token is still on its way.
    const end = Date.now() + 4000;
    while (sim.tokens.has(first!) && Date.now() < end) await new Promise((r) => setImmediate(r));
    assert.equal(sim.tokens.size, 1);
    assert.ok(!sim.tokens.has(first!), 'renewed');
    await client.close();
    assert.equal(sim.tokens.size, 0);
    assert.equal(sim.killed.length, 1);
  });

  test('[L07] a token the Miniserver forgot is replaced by a new login', async () => {
    connect();
    await until('online', () => client.online);
    sim.tokens.clear();
    sim.dropAll();
    await until('second login', () => sim.logins === 2 && client.online);
  });

  test('[L33] closing does not wait for a Miniserver that no longer answers', async () => {
    connect({ ...FAST, askAfter: 5000, deadAfter: 9000 });
    await until('online', () => client.online);
    sim.faults.silent = true;
    const t = Date.now();
    await client.close();
    assert.ok(Date.now() - t < 2500);
  });

  test('[L10] unreadable messages do not cut the connection', async () => {
    connect();
    await until('online', () => client.online);
    sim.sendGarbage();
    sim.set(U.temp, 'value', 19);
    await until('later values still arrive', () => stateOf(U.temp, 'value') === 19);
    assert.equal(sim.wsOpened, 1);
  });

  test('[L09] a flood of commands is limited, newest value wins, pulses are kept', async () => {
    connect();
    await until('online', () => client.online);
    const all = Array.from({ length: 1000 }, (_, i) => client.command(U.dimmer, String(i % 100)));
    await Promise.all(all);
    assert.ok(sim.received.length < 20, `sent ${sim.received.length}`);
    assert.equal(sim.received.at(-1), `${U.dimmer}/99`);
    sim.received = [];
    await Promise.all(Array.from({ length: 10 }, () => client.command(U.bell, 'pulse', true)));
    assert.equal(sim.received.length, 10);
    const flood = await Promise.allSettled(Array.from({ length: MAX_COMMANDS + 50 }, () => client.command(U.bell, 'pulse', true)));
    assert.ok(flood.some((r) => r.status === 'rejected'));
    await assert.rejects(client.command(U.text, 'x'.repeat(5000)));
    await assert.rejects(client.command(U.text, 'a\nb'));
  });

  test('a program that is no Miniserver is recognised', async () => {
    const other = net.createServer((s) => { s.on('error', () => {}); s.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nhi'); });
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
    const c = new LoxoneClient('098802e1-02b4-603c-ffffeee000d80cfd', FAST);
    await assert.rejects(c.test({ address: `127.0.0.1:${(other.address() as AddressInfo).port}`, user: 'a', password: 'bcd', ignoreCertificate: false }), /lox.notMiniserver/);
    other.close();
  });
});

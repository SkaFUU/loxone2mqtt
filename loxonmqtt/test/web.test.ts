// The interface of the web UI, settings and storage.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import { HA, LOX } from '../src/app.ts';
import { cleanConfig, Stores } from '../src/config.ts';
import type { ExportInfo, LiveMessage, LogLine, Meta, TestResult } from '../src/shared/types.ts';
import { hideSecret, logger, logLines, redact, setLogLevel, setLogSink } from '../src/util/log.ts';
import { Web, type WebOptions } from '../src/web.ts';
import { tempDir, U, until } from './helpers.ts';
import { World } from './world.ts';

const SOCKET = `${HA}switch.steckdose_kueche`;

describe('interface of the web UI', () => {
  let w: World, uiDir: string;
  const open: Web[] = [];
  const web = async (o: Partial<WebOptions> = {}): Promise<string> => {
    const x = new Web({ bridge: w.bridge, port: 0, uiDir, ...o });
    open.push(x);
    return `127.0.0.1:${await x.listen()}`;
  };
  const post = async <T = unknown>(host: string, action: string, body: unknown = {}, headers: Record<string, string> = {}): Promise<{ ok: boolean; data: T; error?: { code: string } }> => {
    const r = await fetch(`http://${host}/api/${action}`, { method: 'POST', headers: { 'x-l2m': '1', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    if (r.status !== 200) throw new Error(`status ${r.status}`);
    return await r.json() as never;
  };
  const ws = (host: string, headers: Record<string, string> = {}): Promise<{ all: LiveMessage[]; close(): void }> => new Promise((resolve, reject) => {
    const s = new WebSocket(`ws://${host}/api/live`, { headers });
    const all: LiveMessage[] = [];
    s.on('error', reject);
    s.on('message', (d) => { const t = String(d); if (!t) return; all.push(JSON.parse(t) as LiveMessage); resolve({ all, close: () => s.terminate() }); });
  });
  before(async () => {
    w = await World.create();
    uiDir = tempDir();
    fs.writeFileSync(path.join(uiDir, 'index.html'), '<!doctype html><title>x</title>');
  });
  after(async () => { for (const x of open) await x.close(); await w.close(); fs.rmSync(uiDir, { recursive: true, force: true }); });

  test('serves the page with safe headers and nothing outside its folder', async () => {
    const h = await web();
    const r = await fetch(`http://${h}/`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy')!, /default-src 'none'/);
    for (const p of ['/config.json', '/..%2fsecrets.json', '/%2e%2e/secrets.json', '/api/export/aaaaaaaa/config.json']) assert.equal((await fetch(`http://${h}${p}`)).status, 404, p);
    assert.equal(await (await fetch(`http://${h}/healthz`)).text(), 'ok');
  });

  test('changes arrive live, without reloading', async () => {
    const h = await web();
    const s = await ws(h);
    const first = s.all[0]!;
    assert.ok(first.t === 'snapshot' && first.data.items.length > 15);
    w.ha.set('switch.buero', 'on');
    await until('live', () => s.all.some((m) => m.t === 'items' && m.changed.some((i) => i.id === `${HA}switch.buero` && i.value?.on)));
    s.close();
  });

  test('the UI never gets passwords or keys', async () => {
    const h = await web();
    const s = await ws(h);
    const text = JSON.stringify(s.all) + JSON.stringify(await post(h, 'log')) + JSON.stringify(await post(h, 'item/details', { id: SOCKET }));
    s.close();
    for (const v of [w.sim.password, w.broker.password, w.ha.token, w.bridge.stores.secrets.data.urlToken]) assert.ok(!text.includes(v));
  });

  test('other web pages cannot use the interface', async () => {
    const h = await web();
    const r = await fetch(`http://${h}/api/log`, { method: 'POST', body: '{}' });
    assert.equal(r.status, 403);
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    await assert.rejects(ws(h, { origin: 'http://evil.example' }), /403/);
    (await ws(h, { origin: `http://${h}` })).close();
  });

  test('with a password nothing works without it', async () => {
    const h = await web({ password: 'sesam öffne' });
    const auth = (p: string) => ({ authorization: `Basic ${Buffer.from(`x:${p}`).toString('base64')}` });
    assert.equal((await fetch(`http://${h}/`)).status, 401);
    assert.equal((await fetch(`http://${h}/`, { headers: auth('falsch') })).status, 401);
    await assert.rejects(post(h, 'log'), /401/);
    await assert.rejects(ws(h), /403/);
    assert.equal((await fetch(`http://${h}/`, { headers: auth('sesam öffne') })).status, 200);
    assert.ok((await post(h, 'log', {}, auth('sesam öffne'))).ok);
  });

  test('inside Home Assistant only the Ingress has access', async () => {
    const h = await web({ allow: ['172.30.32.2'] });
    assert.equal((await fetch(`http://${h}/`)).status, 403);
    await assert.rejects(post(h, 'log'), /403/);
    await assert.rejects(ws(h), /403/);
    const ok = await web({ allow: ['127.0.0.1'] });
    assert.equal((await fetch(`http://${ok}/`)).status, 200);
  });

  test('nonsense gets an answer and does no harm', async () => {
    const h = await web();
    await assert.rejects(post(h, 'log', '{'), /400/);
    for (const [a, b] of [['constructor', {}], ['nope', {}], ['item/details', { id: 5 }], ['item/command', { id: SOCKET, ch: 'on', value: {} }], ['select/apply', { add: ['ha:x.y'] }], ['link/save', { id: LOX + U.socket }], ['export/confirm', []], ['backup/restore', { text: '{"a":1}' }], ['settings/save', { mqtt: { port: 99999 } }], ['settings/save', { mqtt: { baseTopic: 'a/#' } }], ['settings/save', { xml: { httpPort: 'x' } }]] as const) {
      const r = await post(h, a, b);
      assert.equal(r.ok, false, a);
      assert.match(r.error!.code, /^[a-z]+\.\w+$/i, a);
    }
    assert.ok(w.bridge.lox.online);
  });

  test('templates are downloaded as files with umlauts', async () => {
    const h = await web();
    await post(h, 'select/apply', { add: [SOCKET] });
    const e = (await post<ExportInfo>(h, 'export/create', { scope: 'new' })).data;
    for (const f of e.files) {
      const r = await fetch(`http://${h}/api/export/${e.id}/${f.name}`);
      assert.match(r.headers.get('content-disposition')!, new RegExp(`filename="${f.name}"`));
      assert.match(r.headers.get('content-type')!, /xml/);
      assert.match(await r.text(), /Title="Steckdose Küche"/);
    }
  });

  test('[L18] an empty password field keeps the password, deleting is separate', async () => {
    const h = await web();
    const save = (loxone: object) => post(h, 'settings/save', { loxone: { address: `127.0.0.1:${w.sim.port}`, user: w.sim.user, ...loxone } });
    const saved = () => (JSON.parse(fs.readFileSync(path.join(w.dir, 'secrets.json'), 'utf8')) as { loxonePassword: string }).loxonePassword;
    await save({});
    assert.equal(saved(), w.sim.password);
    // This is what the UI sends for a field that was not touched or has been emptied again.
    await save({ password: null });
    assert.equal(saved(), w.sim.password);
    assert.ok((await post<TestResult>(h, 'loxone/test', { password: null })).data.ok);
    await save({ password: '' });
    assert.equal(saved(), '');
    assert.equal(w.bridge.meta().settings.loxone.hasPassword, false);
    await save({ password: w.sim.password });
    await until('back', () => w.bridge.lox.online);
  });

  test('saving other settings does not disturb the connections', async () => {
    const h = await web();
    await until('up', () => w.bridge.lox.online && w.bridge.mqtt.health.state === 'ok' && w.bridge.ha.online);
    const n = w.sim.wsOpened;
    assert.ok((await post(h, 'settings/save', { ...w.bridge.settings(), lang: 'en', autoAdopt: true })).ok);
    await w.calm();
    assert.equal(w.sim.wsOpened, n);
    assert.equal(w.bridge.settings().lang, 'en');
    await post(h, 'settings/save', { lang: 'auto', autoAdopt: false });
  });

  test('connection tests explain what is wrong', async () => {
    const h = await web();
    const t = async (a: string, b: object) => { const r = (await post<TestResult>(h, a, b)).data; return `${r.ok} ${r.msg.code}`; };
    const mq = { mode: 'manual', host: '127.0.0.1', port: w.broker.port, user: w.broker.user };
    assert.equal(await t('mqtt/test', mq), 'true test.mqttOk');
    assert.equal(await t('mqtt/test', { ...mq, password: 'x' }), 'false mqtt.badLogin');
    assert.equal(await t('mqtt/test', { ...mq, port: 1, password: 'x' }), 'false mqtt.unreachable');
    assert.equal(await t('ha/test', { mode: 'manual', url: `http://127.0.0.1:${w.ha.port}` }), 'true test.haOk');
    assert.equal(await t('ha/test', { mode: 'manual', url: `127.0.0.1:${w.ha.port}`, token: 'x' }), 'false ha.badToken');
    assert.equal(await t('ha/test', { mode: 'manual', url: 'http://127.0.0.1:1', token: 'x' }), 'false ha.unreachable');
    assert.equal(await t('loxone/test', { password: 'x' }), 'false lox.badLogin');
  });

  test('saved passwords and tokens only go to the address they were entered for', async () => {
    const h = await web();
    let asked = 0;
    const srv = net.createServer((s) => { asked++; s.on('error', () => {}); s.destroy(); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as net.AddressInfo).port;
    const cfg = structuredClone(w.bridge.cfg), secrets = structuredClone(w.bridge.stores.secrets.data);
    const other = { loxone: { address: `127.0.0.1:${port}` }, mqtt: { mode: 'manual', host: '127.0.0.1', port, user: w.broker.user }, ha: { mode: 'manual', url: `http://127.0.0.1:${port}` } };
    try {
      for (const [k, v] of Object.entries(other)) {
        const field = k === 'ha' ? 'token' : 'password';
        for (const s of [{}, { [field]: null }]) {
          assert.equal((await post<TestResult>(h, `${k}/test`, { ...v, ...s })).data.msg.code, 'set.reenter', k);
          // All or nothing: the language is not saved either.
          assert.equal((await post(h, 'settings/save', { lang: 'en', [k]: { ...v, ...s } })).error?.code, 'set.reenter', k);
        }
      }
      // Another protocol is another way: it could be readable for everybody.
      assert.equal((await post<TestResult>(h, 'mqtt/test', { ...other.mqtt, port: w.broker.port, tls: true })).data.msg.code, 'set.reenter');
      assert.equal((await post<TestResult>(h, 'loxone/test', { address: `https://127.0.0.1:${w.sim.port}` })).data.msg.code, 'set.reenter');
      assert.equal(asked, 0);
      assert.deepEqual(w.bridge.cfg, cfg);
      assert.deepEqual(w.bridge.stores.secrets.data, secrets);
      // The same address in another spelling is no change.
      assert.ok((await post<TestResult>(h, 'loxone/test', { address: ` http://127.0.0.1:${w.sim.port}/` })).data.ok);
      // Emptying the address first is no way round.
      assert.ok((await post(h, 'settings/save', { loxone: { address: '' } })).ok);
      assert.equal((await post(h, 'settings/save', { loxone: other.loxone })).error?.code, 'set.reenter');
      assert.ok((await post(h, 'settings/save', { loxone: { address: cfg.loxone.address, password: w.sim.password } })).ok);
      // A backup that names other addresses does not get the passwords either.
      const backup = (await post<{ config: object }>(h, 'backup/get')).data;
      assert.ok((await post(h, 'backup/restore', { text: JSON.stringify({ ...backup, config: { ...backup.config, ...other } }) })).ok);
      const s = w.bridge.stores.secrets.data;
      assert.deepEqual([s.loxonePassword, s.mqttPassword, s.haToken], ['', '', '']);
    } finally {
      srv.close();
      await post(h, 'settings/save', { loxone: { ...cfg.loxone, password: secrets.loxonePassword }, mqtt: { ...cfg.mqtt, password: secrets.mqttPassword }, ha: { ...cfg.ha, token: secrets.haToken } });
      await w.ready();
    }
  });

  test('the health check asks the port of the user interface', () => {
    const f = fs.readFileSync(path.resolve(import.meta.dirname, '../Dockerfile'), 'utf8');
    assert.match(f, /127\.0\.0\.1:\$\{UI_PORT:-8099\}\/healthz/);
  });

  test('a backup restores selection, links and keys, and contains no passwords', async () => {
    const h = await web();
    await post(h, 'select/apply', { add: [LOX + U.lamp] });
    const text = JSON.stringify((await post(h, 'backup/get')).data);
    for (const v of [w.sim.password, w.broker.password, w.ha.token]) assert.ok(!text.includes(v));
    const key = w.bridge.cfg.links[SOCKET]!.points.on!.key;
    await post(h, 'select/apply', { remove: [LOX + U.lamp] });
    w.bridge.cfg.links = {};
    assert.ok((await post(h, 'backup/restore', { text })).ok);
    assert.ok(w.bridge.cfg.selected[U.lamp]);
    assert.equal(w.bridge.cfg.links[SOCKET]!.points.on!.key, key);
    await until('running again', () => w.bridge.lox.online && !!w.entity(U.lamp));
   assert.ok(!(await post(h, 'backup/restore', { text: JSON.stringify({ ...JSON.parse(text), app: 'other' }) })).ok);
  });
});

describe('moving from Loxone2MQTT, the name before 0.3.0', () => {
  const BLOCKS = [U.lamp, U.socket];
  /** A new installation, with everything the old app has left behind on the broker and in Home Assistant. */
  const moved = async (): Promise<{ w: World; text: string; before: string[] }> => {
    const w = await World.create();
    await w.do('settings/save', { mqtt: { baseTopic: 'loxone2mqtt' } });
    await w.add(...BLOCKS.map((u) => LOX + u));
    await until('devices', () => BLOCKS.every((u) => !!w.entity(u)) && w.broker.retained.has('loxone2mqtt/miniserver/status'));
    const backup = await w.do<{ config: object }>('backup/get');
    await w.bridge.close();
    const left = [...w.broker.retained].filter(([t]) => /^(homeassistant\/.*\/config|loxone2mqtt\/.*)$/.test(t));
    for (const [t] of left) await w.broker.publish(t, '', true);
    await until('empty', () => !w.broker.configs().length && BLOCKS.every((u) => !w.entity(u)));
    for (const [t, v] of left) await w.broker.publish(t.replace('/loxonmqtt_', '/loxone2mqtt_'), t.endsWith('/config') ? v.replaceAll('loxonmqtt_', 'loxone2mqtt_') : v, true);
    const old = () => [...w.ha.entities].filter(([, e]) => e.unique_id.startsWith('loxone2mqtt_')).map(([id]) => id).sort();
    await until('old devices', () => old().length === left.filter(([t]) => t.endsWith('/config')).length);
    const before = old();
    fs.rmSync(path.join(w.dir, 'published.json'), { force: true });
    const cfg = JSON.parse(fs.readFileSync(path.join(w.dir, 'config.json'), 'utf8')) as { selected: object; mqtt: { baseTopic: string } };
    cfg.selected = {};
    cfg.mqtt.baseTopic = 'loxonmqtt';
    for (const f of fs.readdirSync(w.dir)) if (/^config/.test(f)) fs.writeFileSync(path.join(w.dir, f), JSON.stringify(cfg));
    return { w, text: JSON.stringify({ ...backup, app: 'loxone2mqtt' }), before };
  };
  const mine = (w: World) => [...w.ha.entities].filter(([, e]) => /^(loxonmqtt|loxone2mqtt)_/.test(e.unique_id));

  test('[A1.3] the restored devices replace the old ones and work', async () => {
    const { w, text, before } = await moved();
    try {
      await w.boot();
      assert.deepEqual(mine(w).map(([id]) => id).sort(), before, 'nothing is touched before the backup is restored');
      await w.do('backup/restore', { text });
      await until('new devices', () => BLOCKS.every((u) => !!w.entity(u)) && !w.broker.configs().some((t) => t.includes('loxone2mqtt_')));
      await w.calm();
      assert.deepEqual(mine(w).map(([id]) => id).sort(), before, 'the same names, nothing twice');
      assert.ok(mine(w).every(([, e]) => e.unique_id.startsWith('loxonmqtt_') && e.state !== 'unavailable'));
      assert.equal(w.bridge.stores.published.data.renamed, undefined);
      await w.drop(...BLOCKS.map((u) => LOX + u));
      await until('all gone', () => !mine(w).length && !w.broker.configs().length);
      assert.deepEqual([...w.broker.retained.keys()].filter((t) => t.includes('/d/')), []);
    } finally { await w.close(); }
  });

  test('[A1.3] a restart and a block that is deselected before the Miniserver answers leave nothing behind', async () => {
    const { w, text } = await moved();
    try {
      await w.sim.stop();
      await w.boot(false);
      await until('broker', () => w.bridge.mqtt.health.state === 'ok');
      await w.do('backup/restore', { text });
      delete w.bridge.cfg.selected[U.lamp];
      w.bridge.selectionChanged();
      await w.bridge.close();
      await w.sim.start();
      await w.boot(false);
      await until('new device', () => !!w.entity(U.socket) && !w.broker.configs().some((t) => t.includes('loxone2mqtt_')));
      await w.calm();
      assert.ok(mine(w).every(([, e]) => e.unique_id.startsWith('loxonmqtt_')));
      assert.equal(w.entity(U.lamp), undefined);
    } finally { await w.close(); }
  });
});

describe('storage and time limits', () => {
  test('[L22] a damaged settings file does not prevent the start', async () => {
    const w = await World.create();
    try {
      await w.add(LOX + U.socket);
      w.bridge.save();
      await w.bridge.close();
      fs.writeFileSync(path.join(w.dir, 'config.json'), '{"setupDone": tr');
      await w.boot();
      assert.ok(w.bridge.cfg.selected[U.socket], 'the safety copy is used');
      await w.bridge.close();
      for (const f of fs.readdirSync(w.dir)) if (/^config/.test(f)) fs.writeFileSync(path.join(w.dir, f), '\u0000\u0000');
      await w.boot(false);
      assert.equal(w.bridge.meta().todos[0]!.kind, 'setup');
    } finally { await w.close(); }
  });

  test('[L22] every field is checked when it is read', () => {
    for (const bad of [null, 5, 'x', [], { loxone: 7, mqtt: { port: -1, discoveryPrefix: '#', baseTopic: '' }, xml: { httpPort: 'a' }, links: { a: 1, b: { points: { on: { key: '../x' } } } }, own: [1], seen: 3, exports: [{ id: '../../x' }, 4], selected: { a: null } }]) {
      const c = cleanConfig(bad);
      assert.equal(c.mqtt.port, 1883);
      assert.equal(c.mqtt.discoveryPrefix, 'homeassistant');
      assert.equal(c.xml.httpPort, 8098);
      assert.deepEqual(c.exports, []);
      for (const l of Object.values(c.links)) for (const p of Object.values(l.points)) assert.match(p.key, /^[a-z][a-z0-9]{7}$/);
      assert.deepEqual(cleanConfig(JSON.parse(JSON.stringify(c))), c, 'reading twice changes nothing');
    }
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'secrets.json'), '{"loxonePassword": 5, "urlToken": "short"}');
    const s = new Stores(dir).secrets.data;
    assert.equal(s.loxonePassword, '');
    assert.match(s.urlToken, /^[\w-]{32}$/);
    fs.rmSync(dir, { recursive: true });
  });

  test('[L12] a folder that is not writable is reported at the start', async () => {
    const w = await World.create();
    const real = w.dir;
    try {
      await w.bridge.close();
      // A file in place of the folder fails on every system and for every user.
      w.dir = path.join(real, 'config.json', 'data');
      await w.boot(false);
      const m: Meta = w.bridge.meta();
      assert.equal(m.health.bridge.state, 'error');
      assert.equal(m.health.bridge.msg!.code, 'store.readOnly');
      assert.equal(m.todos[0]!.kind, 'storage');
    } finally { w.dir = real; await w.close(); }
  });

  test('[L14] passwords, tokens and keys do not get into the log', () => {
    const lines: string[] = [];
    setLogSink((l) => lines.push(l));
    setLogLevel('debug');
    try {
      const pw = 'Ge/heim nis+7';
      hideSecret(pw);
      const log = logger('x');
      log.info(`login with ${pw}`);
      log.warn(`GET /x?y=${encodeURIComponent(pw)}`);
      log.debug('jdev/sys/getjwt/abcdef0123/user/4/uuid/info');
      log.debug('Authorization: Bearer abc.def.ghi');
      log.error('mqtt://me:topsecret@10.0.0.5:1883 failed');
      log.info('GET /c/AbCdEfGhIjKlMnOpQrStUvWxYz012345/abcdefgh/1');
      log.info('two\nlines\u001b[31m');
      const text = lines.join('|') + JSON.stringify(logLines() as LogLine[]);
      for (const s of [pw, encodeURIComponent(pw), 'abcdef0123', 'abc.def.ghi', 'topsecret', 'AbCdEfGh']) assert.ok(!text.includes(s), s);
      assert.equal(lines.length, 7);
      assert.ok(!lines[6]!.includes('\n') && !lines[6]!.includes('\u001b'));
      assert.equal(redact('Steckdose Küche 21.5 °C'), 'Steckdose Küche 21.5 °C');
    } finally { setLogSink(null); setLogLevel('info'); }
  });

  test('[L14] a whole session leaves no secret in the log', async () => {
    const lines: string[] = [];
    setLogLevel('debug');
    const w = await World.create();
    setLogSink((l) => lines.push(l));
    try {
      await w.restart();
      await w.add(SOCKET, LOX + U.socket);
      await w.export();
      await w.sim.output('Steckdose Küche', 1);
      w.sim.password = 'neu-neu-neu';
      w.sim.tokens.clear();
      w.sim.dropAll();
      await w.calm();
    } finally { setLogSink(null); setLogLevel('info'); }
    const text = lines.join('\n');
    assert.ok(lines.length > 5);
    for (const v of ['geheim-ÄÖ#1', encodeURIComponent('geheim-ÄÖ#1'), w.broker.password, w.ha.token, w.bridge.stores.secrets.data.urlToken]) assert.ok(!text.includes(v), v);
    await w.close();
  });

  test('[L34] every request to a silent peer ends', async () => {
    // Accepts connections and never says anything.
    const socks = new Set<net.Socket>();
    const srv = net.createServer((s) => { socks.add(s); s.on('error', () => {}); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as net.AddressInfo).port;
    const w = await World.create((x) => { Object.assign(x.tuning.loxone!, { attemptTimeout: 300 }); Object.assign(x.tuning.mqtt!, { attemptTimeout: 300 }); Object.assign(x.tuning.ha!, { attemptTimeout: 300, requestTimeout: 300 }); });
    try {
      const start = Date.now();
      const all = await Promise.all([
        w.do<TestResult>('loxone/test', { address: `127.0.0.1:${port}`, password: 'x' }), w.do<TestResult>('mqtt/test', { mode: 'manual', host: '127.0.0.1', port, password: 'x' }), w.do<TestResult>('ha/test', { mode: 'manual', url: `http://127.0.0.1:${port}`, token: 'x' }),
      ]);
      assert.ok(Date.now() - start < 3000);
      for (const r of all) assert.equal(r.ok, false);
      // A running connection whose peer falls silent.
      w.ha.faults.silent = true;
      await assert.rejects(w.do('item/command', { id: SOCKET, ch: 'on', value: 1 }));
      assert.ok(Date.now() - start < 5000);
    } finally { for (const s of socks) s.destroy(); srv.close(); await w.close(); }
  });
});

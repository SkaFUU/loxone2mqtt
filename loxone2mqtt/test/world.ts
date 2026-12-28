// A complete small world for tests: Miniserver, broker, Home Assistant and the bridge between them.
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as dgram from 'node:dgram';
import * as path from 'node:path';
import { Actions } from '../src/actions.ts';
import { Bridge, type BridgeOptions } from '../src/app.ts';
import type { ExportInfo, Item } from '../src/shared/types.ts';
import { sampleHouse, sleep, tempDir, until } from './helpers.ts';
import { SimBroker, SimHa } from './sim/ha.ts';
import type { SimMiniserver } from './sim/miniserver.ts';

export async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, () => r()));
  const { port } = s.address() as net.AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}
export async function freeUdpPort(): Promise<number> {
  const s = dgram.createSocket('udp4');
  await new Promise<void>((r) => s.bind(0, '127.0.0.1', () => r()));
  const { port } = s.address();
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

const TUNING: NonNullable<BridgeOptions['tuning']> = {
  loxone: { minDelay: 20, maxDelay: 100 }, mqtt: { minDelay: 20, maxDelay: 100, subscribeRetry: 200 }, ha: { minDelay: 20, maxDelay: 100, registryDelay: 20 },
  settle: 60, flush: 10, grace: 0, lostGrace: 0, direct: { lox: 300, ha: 400 },
};

export class World {
  sim: SimMiniserver = sampleHouse();
  broker = new SimBroker();
  ha = new SimHa();
  dir = tempDir();
  bridge!: Bridge;
  api!: Actions;
  httpPort = 0;
  tuning = structuredClone(TUNING);
  opt: Partial<BridgeOptions> = {};

  static async create(prepare?: (w: World) => void): Promise<World> {
    const w = new World();
    for (const [id, s, a, room] of [
      ['switch.steckdose_kueche', 'off', { friendly_name: 'Steckdose Küche', device_class: 'outlet' }, 'Küche'],
      ['switch.buero', 'off', { friendly_name: 'Steckdose Büro' }, 'Büro'],
      ['light.stehlampe', 'off', { friendly_name: 'Stehlampe', supported_color_modes: ['brightness'], brightness: null }, 'Wohnzimmer'],
      ['sensor.aussen', '7.5', { friendly_name: 'Außentemperatur', unit_of_measurement: '°C', device_class: 'temperature', state_class: 'measurement' }, ''],
      ['binary_sensor.fenster', 'off', { friendly_name: 'Fenster Bad', device_class: 'window' }, 'Bad'],
      ['lock.haustuer', 'locked', { friendly_name: 'Haustür' }, 'Flur'],
      ['scene.kino', 'unknown', { friendly_name: 'Kino' }, 'Wohnzimmer'],
    ] as const) w.ha.add(id, s, a as Record<string, unknown>, room ? { room } : {});
    prepare?.(w);
    await Promise.all([w.sim.start(), w.broker.start()]);
    await w.ha.start(w.broker);
    w.httpPort = await freePort();
    fs.writeFileSync(path.join(w.dir, 'config.json'), JSON.stringify({
      setupDone: true, loxone: { address: `127.0.0.1:${w.sim.port}`, user: w.sim.user }, mqtt: { mode: 'manual', host: '127.0.0.1', port: w.broker.port, user: w.broker.user },
      ha: { mode: 'manual', url: `http://127.0.0.1:${w.ha.port}` }, xml: { bridgeHost: '127.0.0.1', httpPort: w.httpPort, udpPort: w.sim.udpPort },
    }));
    fs.writeFileSync(path.join(w.dir, 'secrets.json'), JSON.stringify({ loxonePassword: w.sim.password, mqttPassword: w.broker.password, haToken: w.ha.token }));
    await w.boot();
    return w;
  }

  async boot(wait = true): Promise<void> {
    this.bridge = new Bridge({ dir: this.dir, version: '0.0.0', mode: 'docker', hasUiPassword: true, tuning: this.tuning, ...this.opt });
    this.api = new Actions(this.bridge);
    this.bridge.start();
    if (wait) await this.ready();
  }
  async ready(): Promise<void> {
    const b = this.bridge;
    await until('everything is connected', () => b.lox.online && b.mqtt.health.state === 'ok' && b.ha.online && b.loxDevices.size > 0);
    // Until the first values are there and the devices are shown as online.
    await until('Miniserver shown as online', () => this.broker.retained.get('loxone2mqtt/miniserver/status') === 'online');
    b.flush();
  }
  async restart(): Promise<void> { await this.bridge.close(); await this.boot(); }
  async close(): Promise<void> {
    await this.bridge.close();
    await this.ha.stop();
    await Promise.all([this.sim.stop(), this.broker.stop()]);
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  do<T = unknown>(action: string, body: unknown = {}, lang: 'de' | 'en' = 'de'): Promise<T> { return this.api.run(action, body, { lang }) as Promise<T>; }
  item(id: string): Item { this.bridge.flush(); const i = this.bridge.items.get(id); if (!i) throw new Error(`no item ${id}`); return i; }
  add(...ids: string[]): Promise<{ exportNeeded: boolean }> { return this.do('select/apply', { add: ids, remove: [], confirmed: [] }); }
  drop(...ids: string[]): Promise<unknown> { return this.do('select/apply', { add: [], remove: ids, confirmed: [] }); }
  /** Exports and imports like a person does with Loxone Config. */
  async export(scope: 'new' | 'all' | 'one' = 'new', id = ''): Promise<ExportInfo> {
    const e = await this.do<ExportInfo>('export/create', { scope, id });
    for (const f of e.files) this.sim.importTemplate(this.api.file(e.id, f.name)!);
    await this.do('export/confirm', { id: e.id });
    return e;
  }
  /** Entity in Home Assistant that belongs to a block. */
  entity(uuid: string, key = ''): string | undefined { return this.ha.find(`loxone2mqtt_${uuid.replace(/[^A-Za-z0-9]+/g, '_')}${key ? `_${key}` : ''}`); }
  /** Enough time for unwanted reactions to show up. */
  calm(): Promise<void> { return sleep(250); }
}

// Shows Loxone blocks in Home Assistant through MQTT discovery and takes the commands back.
import type { JsonFile } from '../util/store.ts';
import type { Published } from '../config.ts';
import { slug, type LoxCommand, type LoxDevice } from '../mapping/loxone.ts';
import { errText, logger } from '../util/log.ts';
import type { MqttLink } from './client.ts';

const log = logger('discovery');

export interface PublishedDevice { uuid: string; name: string; room: string; type: string; dev: LoxDevice }
export interface PublisherOptions {
  mqtt: MqttLink;
  store: JsonFile<Published>;
  version: string;
  topics: () => { base: string; prefix: string };
  command: (device: string, c: LoxCommand) => Promise<void>;
  /** A command from Home Assistant was not carried out. */
  failed: (device: string, e: unknown) => void;
  delay?: number;
}

export class Publisher {
  private devices = new Map<string, PublishedDevice>();
  private bySlug = new Map<string, PublishedDevice>();
  /** Everything that belongs on the broker: configs and last states. */
  private wanted = new Map<string, string>();
  private sent = new Map<string, string>();
  private dirty = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private miniserver = false;
  /** Before the first complete list nobody knows what is superfluous, so nothing is cleaned up. */
  private ready = false;
  private dropped = new Set<string>();
  private working: Promise<void> | null = null;
  private again = false;
  private readonly o: PublisherOptions;

  constructor(o: PublisherOptions) { this.o = o; }

  get count(): number { return this.devices.size; }
  has(uuid: string): boolean { return this.devices.has(uuid); }
  /** The description of the device has arrived at the broker. */
  isPublished(uuid: string): boolean {
    const d = this.devices.get(uuid);
    return !!d && this.o.mqtt.online && this.configs(d).every(([t]) => this.sent.has(t));
  }

  /** Written by the connection itself; it is only remembered here, so that it is removed when the base topic changes. */
  private bridgeTopic(): string { return `${this.o.topics().base}/bridge/status`; }
  private statusTopic(): string { return `${this.o.topics().base}/miniserver/status`; }

  setMiniserver(online: boolean): void {
    if (this.miniserver === online) return;
    this.miniserver = online;
    this.wanted.set(this.statusTopic(), online ? 'online' : 'offline');
    this.flushSoon();
  }

  private configs(d: PublishedDevice, { base, prefix } = this.o.topics()): [string, string][] {
    const uid = slug(d.uuid);
    return d.dev.entities.map((e) => {
      const id = `loxonmqtt_${uid}${e.key ? `_${slug(e.key)}` : ''}`;
      return [`${prefix}/${e.component}/${id}/config`, JSON.stringify({
        '~': `${base}/d/${uid}`, unique_id: id, name: e.name ?? null, ...e.config, qos: 1,
        availability: [{ topic: `${base}/bridge/status` }, { topic: `${base}/miniserver/status` }], availability_mode: 'all',
        device: { identifiers: [`loxonmqtt_${uid}`], name: d.name, manufacturer: 'Loxone', model: d.type, ...(d.room ? { suggested_area: d.room } : {}) },
        origin: { name: 'LoxOnMQTT', sw_version: this.o.version },
      })];
    });
  }

  private states(d: PublishedDevice, at = this.o.topics().base): [string, string | null][] {
    const base = `${at}/d/${slug(d.uuid)}`;
    return Object.entries(d.dev.states).map(([n, f]) => [`${base}/${n}`, f()]);
  }

  /** Settings of Loxone2MQTT were restored: its devices would stay in Home Assistant next to the new ones. */
  renamed(uuids: string[]): void {
    this.remember(this.o.store.data.topics, { ...this.o.topics(), uuids });
  }
  /** Blocks whose old topics are not known yet; that needs the program of the Miniserver. */
  get oldBlocks(): string[] { return this.o.store.data.renamed?.uuids ?? []; }
  /** From now on the old topics count as our own, so the next sync removes what is not needed. */
  takeOver(devices: PublishedDevice[]): void {
    const { topics, renamed } = this.o.store.data;
    if (!renamed) return;
    const old = devices.flatMap((d) => [
      ...this.configs(d, renamed).map(([t]) => t.replace('/loxonmqtt_', '/loxone2mqtt_')), ...this.states(d, renamed.base).map(([t]) => t),
    ]);
    this.remember([...new Set([...topics, ...old])], null);
  }

  /** The complete list of devices; whatever is not in it any more is removed from the broker. */
  sync(devices: PublishedDevice[]): void {
    this.ready = true;
    this.dropped.clear();
    this.devices = new Map(devices.map((d) => [d.uuid, d]));
    this.bySlug = new Map(devices.map((d) => [slug(d.uuid), d]));
    const wanted = new Map<string, string>([[this.bridgeTopic(), ''], [this.statusTopic(), this.miniserver ? 'online' : 'offline']]);
    // States first: when Home Assistant creates the entity, its value is already there.
    for (const d of devices) for (const [t, v] of this.states(d)) wanted.set(t, v ?? this.sent.get(t) ?? '');
    for (const d of devices) for (const [t, v] of this.configs(d)) wanted.set(t, v);
    this.wanted = wanted;
    this.flushSoon();
  }

  /** Removes one device although the complete list is not known yet (Miniserver not reachable since the start). */
  drop(uuid: string): void {
    const s = slug(uuid);
    for (const t of this.o.store.data.topics) if (t.includes(`/loxonmqtt_${s}_`) || t.includes(`/loxonmqtt_${s}/`) || t.includes(`/d/${s}/`)) this.dropped.add(t);
    this.flushSoon();
  }

  private remember(topics: string[], renamed: Published['renamed'] | null = this.o.store.data.renamed): void {
    this.o.store.data = { topics, ...(renamed ? { renamed } : {}) };
    // Without a writable folder the devices still work, only the memory for cleaning up is missing.
    try { this.o.store.save(); } catch (e) { log.warn(`The list of topics was not saved: ${errText(e)}`); }
  }

  /** Some state of this device has changed. */
  touch(uuid: string): void {
    if (!this.devices.has(uuid)) return;
    this.dirty.add(uuid);
    this.flushSoon();
  }

  /** Everything again: after a reconnect, or when Home Assistant has just started. */
  resend(): void { this.sent.clear(); this.flushSoon(); }

  private flushSoon(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.o.delay ?? 50);
  }

  private flush(): Promise<void> {
    if (this.working) { this.again = true; return this.working; }
    this.working = this.work()
      .catch((e) => log.debug(`Publishing was interrupted: ${errText(e)}`))
      .finally(() => { this.working = null; if (this.again) { this.again = false; this.flushSoon(); } });
    return this.working;
  }

  private async work(): Promise<void> {
    for (const u of this.dirty) {
      const d = this.devices.get(u);
      if (d) for (const [t, v] of this.states(d)) if (v !== null) this.wanted.set(t, v);
    }
    this.dirty.clear();
    if (!this.o.mqtt.online) return;
    const store = this.o.store;
    // Known without the list of devices, so an old one goes even while the Miniserver is not reachable.
    const bridge = this.bridgeTopic(), isBridge = (t: string) => t.endsWith('/bridge/status');
    for (const t of [...this.wanted.keys()]) if (isBridge(t) && t !== bridge) this.wanted.delete(t);
    this.wanted.set(bridge, '');
    const gone = store.data.topics.filter((t) => !this.wanted.has(t) && (this.ready || this.dropped.has(t) || isBridge(t)));
    const fresh = [...this.wanted.keys()].filter((t) => !store.data.topics.includes(t));
    if (fresh.length) {
      // Written down before it is published: even after a crash we know what to clean up.
      this.remember([...store.data.topics, ...fresh]);
    }
    await Promise.all(gone.map((t) => this.o.mqtt.publish(t, '', true)));
    if (gone.length) {
      const left = new Set(gone);
      for (const t of gone) this.sent.delete(t);
      this.remember(store.data.topics.filter((t) => !left.has(t) || this.wanted.has(t)));
      log.info(`Removed ${gone.filter((t) => t.endsWith('/config')).length} entities from Home Assistant`);
    }
    const todo = [...this.wanted].filter(([t, v]) => v !== '' && this.sent.get(t) !== v);
    // In portions, so that several hundred devices do not flood a small broker.
    for (let i = 0; i < todo.length; i += 50) {
      await Promise.all(todo.slice(i, i + 50).map(async ([t, v]) => { await this.o.mqtt.publish(t, v, true); this.sent.set(t, v); }));
    }
  }

  commandFilter(): string { return `${this.o.topics().base}/d/+/+/set`; }

  /** Returns false if the message is not meant for us. */
  onMessage(topic: string, payload: string, retained: boolean): boolean {
    const { base } = this.o.topics();
    const m = topic.startsWith(`${base}/d/`) ? /^([^/]+)\/([^/]+)\/set$/.exec(topic.slice(base.length + 3)) : null;
    if (!m) return false;
    if (retained) { log.warn(`Ignored a stored command on ${topic}`); return true; }
    const d = this.bySlug.get(m[1]!);
    const f = d && Object.hasOwn(d.dev.commands, m[2]!) ? d.dev.commands[m[2]!] : undefined;
    if (!d || !f) { log.warn(`Ignored a command for an unknown device on ${topic}`); return true; }
    let list: LoxCommand[] | null = null;
    try { list = f(payload); } catch { /* treated like any other nonsense */ }
    if (!list) { log.warn(`Ignored an unreadable command on ${topic}: ${payload.slice(0, 80)}`); return true; }
    Promise.all(list.map((c) => this.o.command(d.uuid, c))).catch((e) => {
      this.o.failed(d.uuid, e);
      // Home Assistant shows what is really the case.
      for (const [t] of this.states(d)) this.sent.delete(t);
      this.flushSoon();
    });
    return true;
  }

  close(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    return this.flush();
  }
}

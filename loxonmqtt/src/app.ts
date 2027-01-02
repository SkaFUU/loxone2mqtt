// The core: knows which devices are transferred on which way and wires the connections together.
import { EventEmitter } from 'node:events';
import type { Item, ItemStatus, LiveMessage, Meta, Msg, PartHealth, PointType, Settings, Todo } from './shared/types.ts';
import { Stores, type Link, type LinkPoint, newKey } from './config.ts';
import { DirectPoint } from './direct.ts';
import { HaClient, type HaConfig, type HaTuning } from './ha/client.ts';
import { LoxoneClient, type LoxoneConfig, type LoxoneTuning } from './loxone/client.ts';
import type { LoxControl } from './loxone/structure.ts';
import { parseAddress } from './loxone/protocol.ts';
import { blockPort } from './mapping/blocks.ts';
import { readAttribute } from './mapping/attributes.ts';
import { ownGuarded, num, pointValue, type V } from './mapping/common.ts';
import { channelNames, describeEntity, isAvailable, isService, mergeOptions, optionsOf, type HaDevice } from './mapping/ha.ts';
import { describe, type Ctx, type LoxDevice } from './mapping/loxone.ts';
import { MqttLink, type MqttConfig, type MqttTuning, type SupervisorAccess } from './mqtt/client.ts';
import { Publisher } from './mqtt/publisher.ts';
import { OwnTopic } from './own.ts';
import { errText, logger } from './util/log.ts';
import { checkWritable, StorageError } from './util/store.ts';
import { LinkError } from './util/supervisor.ts';
import { XmlLink } from './xml/link.ts';

const log = logger('bridge');

export interface BridgeOptions {
  dir: string;
  version: string;
  mode: 'app' | 'docker';
  access?: SupervisorAccess | null;
  /** Home Assistant's websocket inside the app. */
  haUrl?: string;
  /** The UI is protected by a password. */
  hasUiPassword?: boolean;
  /** IPv4 addresses of this machine that others can reach. */
  localAddresses?: () => string[];
  /** Port to listen on for commands; the one in the settings is what the Miniserver sees, a container may map it. */
  commandPort?: number;
  tuning?: {
    loxone?: LoxoneTuning; mqtt?: MqttTuning; ha?: HaTuning;
    /** Time for the first values after a connection to the Miniserver. */
    settle?: number;
    flush?: number;
    /** Commands of the Miniserver are ignored for so long after it came back. */
    grace?: number; lostGrace?: number; resendEvery?: number; direct?: { lox?: number; ha?: number };
  };
}

/** One value of a device on the Home Assistant side, wherever it comes from. */
export interface End {
  ch: string; type: PointType; unit?: string; min?: number; max?: number; tol: number;
  read?: () => V | null;
  write?: (v: V) => Promise<void>;
}

export const LOX = 'lox:', HA = 'ha:', OWN = 'own:';
export const xmlCapable = (e: End): boolean => e.type !== 'text';
export interface ActiveDirect { itemId: string; ch: string; uuid: string; point: DirectPoint; stateUuid: string }

/** The one value of a freely defined point. */
const typeChannel = (type: 'digital' | 'analog' | 'text'): string => (type === 'digital' ? 'on' : type === 'analog' ? 'value' : 'text');
const kinds = (d: HaDevice | undefined): string => (d?.channels ?? []).map((c) => `${c.ch} ${c.type}${c.write ? ' w' : ''}`).join();

export class Bridge extends EventEmitter<{ live: [LiveMessage] }> {
  readonly stores: Stores;
  readonly lox: LoxoneClient;
  readonly mqtt: MqttLink;
  readonly ha: HaClient;
  readonly xml: XmlLink;
  readonly publisher: Publisher;
  readonly opt: BridgeOptions;
  items = new Map<string, Item>();
  loxDevices = new Map<string, LoxDevice>();
  haDevices = new Map<string, HaDevice>();
  readonly own = new Map<string, OwnTopic>();
  readonly direct = new Map<string, ActiveDirect>();
  /** Loxone block -> item that is directly connected to it. */
  linkedBlocks = new Map<string, string>();
  hostCandidates: string[] = [];
  /** Address by which somebody has opened the UI; a hint in plain Docker. */
  private uiHost = '';
  private haAddresses: string[] = [];
  private storage: Msg | null = null;
  private readonly memory = new Map<string, string>();
  private stateOwners = new Map<string, string[]>();
  private shapeOf = new Map<string, string>();
  private directByState = new Map<string, ActiveDirect[]>();
  private xmlOf = new Map<string, [key: string, end: string][]>();
  private readonly xmlLast = new Map<string, V>();
  private readonly loxProblems = new Map<string, Msg>();
  private readonly fresh = new Set<string>();
  private dirty = new Set<string>();
  private dirtyAll = false;
  private dirtyMeta = false;
  private lastMeta = '';
  private timer: NodeJS.Timeout | null = null;
  private settleTimer: NodeJS.Timeout | null = null;
  private readonly startedAt = Date.now();
  private closed = false;

  constructor(opt: BridgeOptions) {
    super();
    this.opt = opt;
    const t = opt.tuning ?? {};
    try { checkWritable(opt.dir); } catch (e) { this.storageFailed(e); }
    this.stores = new Stores(opt.dir);
    const cfg = this.cfg;
    this.lox = new LoxoneClient(cfg.clientUuid, t.loxone);
    this.mqtt = new MqttLink(opt.access ?? null, t.mqtt);
    this.ha = new HaClient(t.ha);
    this.publisher = new Publisher({
      mqtt: this.mqtt, store: this.stores.published, version: opt.version,
      topics: () => ({ base: this.cfg.mqtt.baseTopic, prefix: this.cfg.mqtt.discoveryPrefix }),
      command: (device, c) => this.lox.command(c.uuid, c.cmd, c.pulse).then(() => { if (this.loxProblems.delete(device)) this.touch(LOX + device); }),
      failed: (device, e) => {
        log.warn(`${this.lox.structure?.byUuid.get(device)?.name ?? device}: command was not carried out: ${errText(e)}`);
        if (e instanceof LinkError && /forbidden|refused/.test(e.msg.code)) { this.loxProblems.set(device, e.msg); this.touch(LOX + device); }
      },
    });
    this.xml = new XmlLink({
      token: () => this.stores.secrets.data.urlToken,
      udpTarget: () => { const a = parseAddress(this.cfg.loxone.address); return a ? { host: a.host, port: this.cfg.xml.udpPort } : null; },
      trusted: () => this.trusted(),
      onCommand: (key) => this.commandArrived(key),
      ...(t.resendEvery ? { resendEvery: t.resendEvery } : {}),
    });
    this.wire();
    // Written once at the start, so that ids and the key for templates never change again.
    this.save();
    this.saveSecrets();
  }

  get cfg() { return this.stores.config.data; }
  readonly ctx: Ctx = { get: (u) => (u === undefined ? undefined : this.lox.states.get(u)), memory: this.memory };

  // --- Storage ----------------------------------------------------------------

  private storageFailed(e: unknown): void {
    const dir = e instanceof StorageError ? e.dir : this.opt.dir;
    log.error(e instanceof StorageError ? e.message : `Could not save: ${errText(e)}`);
    this.storage = { code: 'store.readOnly', params: { dir } };
    this.metaChanged();
  }
  save(): void {
    try { this.stores.config.save(); if (this.storage) { this.storage = null; this.metaChanged(); } } catch (e) { this.storageFailed(e); }
  }
  saveSecrets(): void {
    this.stores.hide();
    try { this.stores.secrets.save(); } catch (e) { this.storageFailed(e); }
  }

  // --- Start and stop ---------------------------------------------------------

  start(): void { this.applySettings(); }

  loxoneConfig(): LoxoneConfig | null {
    const c = this.cfg.loxone;
    return c.address ? { ...c, password: this.stores.secrets.data.loxonePassword } : null;
  }
  mqttConfig(): MqttConfig | null {
    const c = this.cfg.mqtt;
    // Without a Supervisor there is nothing automatic, whatever is stored (fresh Docker installation, backup of the app).
    return { mode: this.opt.access ? c.mode : 'manual', host: c.host, port: c.port, user: c.user, tls: c.tls, baseTopic: c.baseTopic, password: this.stores.secrets.data.mqttPassword, clientId: `loxonmqtt_${this.cfg.bridgeId}` };
  }
  haConfig(): HaConfig | null {
    const c = this.cfg.ha;
    if (c.mode === 'auto' && this.opt.haUrl && this.opt.access) return { url: this.opt.haUrl, token: this.opt.access.token, auto: true };
    return c.url ? { url: c.url, token: this.stores.secrets.data.haToken, auto: false } : null;
  }

  /** Brings all connections to the state of the settings; what has not changed keeps running. */
  applySettings(): void {
    this.readOwn();
    this.listen();
    this.lox.configure(this.loxoneConfig());
    this.mqtt.configure(this.mqttConfig());
    this.ha.configure(this.haConfig());
    this.xml.listen(this.opt.commandPort ?? this.cfg.xml.httpPort);
    this.findHosts();
    this.relink();
    this.publish();
    this.changedAll();
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const t of [this.timer, this.settleTimer]) if (t) clearTimeout(t);
    for (const d of this.direct.values()) d.point.close();
    // Every goodbye has a time limit; the container is killed after a few seconds anyway.
    const limit = (p: Promise<unknown>) => Promise.race([p.catch(() => {}), new Promise((r) => setTimeout(r, 3000).unref())]);
    this.publisher.setMiniserver(false);
    await limit(this.publisher.close());
    await Promise.all([limit(this.lox.close()), limit(this.mqtt.close()), limit(this.ha.close()), limit(this.xml.close())]);
  }

  private wire(): void {
    const { lox, ha, mqtt } = this;
    lox.on('health', () => this.changedAll());
    lox.on('up', (changed) => {
      if (changed || !this.loxDevices.size) this.describeLoxone();
      this.baseline('loxone');
      this.relink();
      this.xml.sendAll();
      if (this.settleTimer) clearTimeout(this.settleTimer);
      // The first values arrive right after the connection; only then the devices are shown as online.
      this.settleTimer = setTimeout(() => { this.settleTimer = null; this.describeLoxone(); this.publish(); this.publisher.setMiniserver(true); this.changedAll(); }, this.opt.tuning?.settle ?? 1000);
      this.changedAll();
    });
    lox.on('down', () => {
      if (this.settleTimer) clearTimeout(this.settleTimer);
      this.settleTimer = null;
      this.publisher.setMiniserver(false);
      for (const d of this.direct.values()) d.point.loxDown();
      this.changedAll();
    });
    lox.on('state', (uuid, _value, first) => {
      for (const d of this.directByState.get(uuid) ?? []) d.point.onLox(this.port(d.uuid)?.read() ?? null, first);
      for (const owner of this.stateOwners.get(uuid) ?? []) { this.publisher.touch(owner); this.touch(LOX + owner); }
      const shape = this.shapeOf.get(uuid);
      if (shape && !this.settleTimer) { this.describeBlock(shape); this.publish(); }
    });

    mqtt.on('health', () => this.changedAll());
    mqtt.on('up', () => this.publisher.resend());
    mqtt.on('down', () => { for (const [id] of this.own) if (this.isMqttItem(id)) this.deviceDown(id); this.changedAll(); });
    mqtt.on('message', (topic, payload, retained) => {
      if (this.publisher.onMessage(topic, payload, retained)) return;
      if (topic === `${this.cfg.mqtt.discoveryPrefix}/status` && payload === 'online' && !retained) {
        log.info('Home Assistant has started, sending all devices again');
        this.publisher.resend();
      }
      for (const [id, o] of this.own) {
        if (o.o.link.kind !== 'mqtt' || o.o.link.stateTopic !== topic) continue;
        this.heard.set(topic, payload);
        if (o.receive(payload)) { this.deviceState(id); this.touch(id); }
      }
    });

    ha.on('health', () => this.changedAll());
    ha.on('up', () => {
      this.describeHa();
      this.followRenamed();
      this.baseline('ha');
      this.relink();
      for (const id of Object.keys(this.cfg.links)) if (!this.isMqttItem(id)) this.deviceState(id, true);
      if (this.opt.mode === 'app') ha.addresses().then((a) => { this.haAddresses = a; this.findHosts(); }, () => {});
      this.changedAll();
    });
    ha.on('down', () => { for (const id of Object.keys(this.cfg.links)) if (!this.isMqttItem(id)) this.deviceDown(id); this.changedAll(); });
    ha.on('registry', () => {
      this.describeHa();
      const renamed = this.followRenamed();
      this.baseline('ha');
      this.relink();
      // Under the new name it may have reported a value before we knew it is the same device.
      for (const id of renamed) this.deviceState(id);
      this.changedAll();
    });
    ha.on('state', (eid) => {
      const before = this.haDevices.get(eid);
      this.describeEntity(eid);
      const now = this.haDevices.get(eid);
      if (!before && now) this.baseline('ha');
      // Right after a start a device may report only a part of its values.
      if (now && now !== before && kinds(now) !== kinds(before)) this.relink();
      this.touch(HA + eid);
      if (this.cfg.links[HA + eid]) this.deviceState(HA + eid);
      for (const [id, o] of this.own) if (o.o.link.kind === 'entity' && o.o.link.itemId === HA + eid) { this.deviceState(id); this.touch(id); }
    });
    this.xml.onHealth = () => this.metaChanged();
  }

  /** The Miniserver sends start-up values of its outputs when it boots; these are nobody's wish. */
  private trusted(): boolean {
    const t = this.opt.tuning ?? {};
    const now = Date.now();
    if (this.lox.online) return now - this.lox.upAt > (t.grace ?? 5000);
    return now - Math.max(this.lox.lostAt, this.startedAt) > (t.lostGrace ?? 300_000);
  }

  // --- Descriptions -----------------------------------------------------------

  private describeLoxone(): void {
    const s = this.lox.structure;
    if (!s) return;
    this.loxDevices = new Map();
    this.stateOwners = new Map();
    this.shapeOf = new Map();
    for (const c of s.controls) this.describeBlock(c.uuid);
    const own = (c: LoxControl, top: string): void => {
      for (const u of Object.values(c.states)) { const l = this.stateOwners.get(u) ?? []; if (!l.includes(top)) l.push(top); this.stateOwners.set(u, l); }
      for (const sub of c.subs) own(sub, top);
    };
    for (const c of s.controls) own(c, c.uuid);
    const strange = new Set(s.controls.filter((c) => !this.loxDevices.get(c.uuid)?.supported).map((c) => c.type));
    if (strange.size && this.strange !== [...strange].join()) log.info(`Only displayed, type not supported yet: ${[...strange].join(', ')}`);
    this.strange = [...strange].join();
  }
  private strange = '';

  private describeBlock(uuid: string): void {
    const c = this.lox.structure?.byUuid.get(uuid);
    if (!c) return;
    const d = describe(c, this.ctx);
    this.loxDevices.set(uuid, d);
    for (const u of d.shape) this.shapeOf.set(u, uuid);
  }

  describeHa(): void {
    for (const id of this.haDevices.keys()) if (!this.ha.states.has(id)) this.haDevices.delete(id);
    for (const id of this.ha.states.keys()) this.describeEntity(id);
  }

  private describeEntity(eid: string): void {
    const s = this.ha.states.get(eid);
    if (!s || isService(eid) || !this.ha.offered(eid, this.cfg.showDiagnostic || !!this.cfg.links[HA + eid])) { this.haDevices.delete(eid); return; }
    const old = this.haDevices.get(eid);
    const links = this.linksTo(eid);
    const saved = links.find((l) => l.options)?.options;
    const known = [old, ...links].flatMap((x) => x?.power ?? []);
    const power = known.length ? known.reduce((a, b) => a | b) : undefined;
    const d = describeEntity(s, this.ha.nameOf(s), { options: saved, power, channels: new Set([...channelNames(old), ...links.flatMap((l) => Object.keys(l.points))]) });
    // An unreachable device reports fewer properties; that must not take its values away.
    if (old && !isAvailable(s)) { this.haDevices.set(eid, { ...old, value: d.value }); return; }
    this.haDevices.set(eid, d);
    if (d.power !== undefined) for (const l of links) if (l.power !== d.power) { l.power = d.power; this.save(); }
    const now = d.category === 'select' || d.category === 'media' ? optionsOf(s) : undefined;
    if (!now?.length) return;
    const all = mergeOptions(saved, now);
    for (const l of links) if (JSON.stringify(l.options) !== JSON.stringify(all)) { l.options = all; this.save(); }
  }

  /** Everything that is connected with this entity: first itself, then the own points that use one of its values. */
  private linksTo(eid: string): Link[] {
    const own = Object.entries(this.cfg.own).filter(([, o]) => o.link.kind === 'entity' && !o.link.attr && o.link.itemId === HA + eid).map(([k]) => this.cfg.links[OWN + k]);
    return [this.cfg.links[HA + eid], ...own].filter((l) => l !== undefined);
  }

  private port(uuid: string) {
    const c = this.lox.structure?.byUuid.get(uuid);
    return c ? blockPort(c, this.ctx) : null;
  }

  /** An entity that got another id stays connected. */
  private followRenamed(): string[] {
    let changed = false;
    const renamed: string[] = [];
    for (const [id, l] of Object.entries(this.cfg.links)) {
      const own = this.cfg.own[id.slice(OWN.length)];
      const target = id.startsWith(HA) ? id : own?.link.kind === 'entity' ? own.link.itemId : '';
      if (!target.startsWith(HA)) continue;
      const eid = target.slice(HA.length);
      const e = this.ha.entities.get(eid);
      if (!l.ref) { if (e) { l.ref = e.id; changed = true; } continue; }
      if (e?.id === l.ref) continue;
      const now = this.ha.entityIdOfRef(l.ref);
      if (!now || now === eid) continue;
      log.info(`${eid} is called ${now} now`);
      renamed.push(own ? id : HA + now);
      if (own?.link.kind === 'entity') { own.link.itemId = HA + now; this.readOwn(); this.describeEntity(now); } else if (!this.cfg.links[HA + now]) {
        delete this.cfg.links[id];
        this.cfg.links[HA + now] = l;
        this.fresh.add(HA + now);
        this.describeEntity(now);
      }
      changed = true;
    }
    if (changed) this.save();
    return renamed;
  }

  // --- New devices --------------------------------------------------------------

  private seenIds(side: 'loxone' | 'ha'): Map<string, string> {
    if (side === 'loxone') return new Map([...this.loxDevices.keys()].map((u) => [u, LOX + u]));
    // The registry id survives renaming.
    return new Map([...this.haDevices].filter(([, d]) => d.supported).map(([e]) => [this.ha.entities.get(e)?.id ?? e, HA + e]));
  }

  /** The first list is "known"; whatever turns up later is new. */
  private baseline(side: 'loxone' | 'ha'): void {
    if (side === 'ha' && !this.ha.running) return;
    const all = this.seenIds(side);
    if (!all.size) return;
    const seen = this.cfg.seen[side];
    if (!seen) { this.cfg.seen[side] = [...all.keys()]; this.save(); return; }
    if (side === 'ha') return;
    const known = new Set(seen);
    const add = this.cfg.autoAdopt ? [...all.keys()].filter((u) => !known.has(u) && !this.cfg.selected[u]) : [];
    let adopted = 0;
    for (const u of add) {
      const d = this.loxDevices.get(u)!, c = this.lox.structure!.byUuid.get(u)!;
      if (!d.supported || d.sensitive || !d.entities.length || this.linkedBlocks.has(u)) continue;
      this.cfg.selected[u] = { name: c.name, room: c.room };
      this.cfg.seen.loxone!.push(u);
      this.fresh.add(LOX + u);
      adopted++;
    }
    if (adopted) { log.info(`Adopted ${adopted} new devices`); this.save(); }
  }

  unseen(): string[] {
    const out: string[] = [];
    for (const side of ['loxone', 'ha'] as const) {
      const seen = this.cfg.seen[side];
      if (!seen || (side === 'ha' && !this.ha.running)) continue;
      const known = new Set(seen);
      for (const [k, id] of this.seenIds(side)) if (!known.has(k)) out.push(id);
    }
    return out;
  }
  markSeen(keepTag = true): void {
    if (keepTag) for (const id of this.unseen()) this.fresh.add(id);
    for (const side of ['loxone', 'ha'] as const) {
      const seen = this.cfg.seen[side];
      if (seen) this.cfg.seen[side] = [...new Set([...seen, ...this.seenIds(side).keys()])];
    }
    this.save();
    this.changedAll();
  }

  // --- Ends on the side of Home Assistant -------------------------------------------

  isMqttItem(id: string): boolean { return id.startsWith(OWN) && this.cfg.own[id.slice(OWN.length)]?.link.kind === 'mqtt'; }

  /** The last message of every topic an own point listens to. */
  private heard = new Map<string, string>();

  readOwn(): void {
    const topics = new Set(Object.values(this.cfg.own).map((o) => (o.link.kind === 'mqtt' ? o.link.stateTopic : '')));
    for (const t of this.heard.keys()) if (!topics.has(t)) this.heard.delete(t);
    for (const id of this.own.keys()) if (!this.cfg.own[id.slice(OWN.length)]) this.own.delete(id);
    for (const [k, o] of Object.entries(this.cfg.own)) {
      const old = this.own.get(OWN + k);
      if (!old || JSON.stringify(old.o) !== JSON.stringify(o)) {
        const now = new OwnTopic(structuredClone(o));
        // The broker does not repeat a message for a topic we already hear.
        const last = o.link.kind === 'mqtt' ? this.heard.get(o.link.stateTopic) : undefined;
        if (last !== undefined) now.receive(last);
        this.own.set(OWN + k, now);
      }
    }
  }
  listen(): void {
    const topics = [this.publisher.commandFilter(), `${this.cfg.mqtt.discoveryPrefix}/status`];
    for (const o of this.own.values()) if (o.o.link.kind === 'mqtt' && o.o.link.stateTopic && o.o.direction !== 'fromLoxone') topics.push(o.o.link.stateTopic);
    this.mqtt.listen(topics);
  }

  private haEnds(eid: string): End[] {
    const state = () => this.ha.states.get(eid);
    return (this.haDevices.get(eid)?.channels ?? []).map((c): End => ({
      ch: c.ch, type: c.type, tol: c.tol, ...(c.unit ? { unit: c.unit } : {}), ...(c.min !== undefined ? { min: c.min } : {}), ...(c.max !== undefined ? { max: c.max } : {}),
      ...(c.read ? { read: () => { const s = state(); return this.ha.online && isAvailable(s) ? c.read!(s) : null; } } : {}),
      ...(c.write ? {
        write: async (v: V) => {
          const s = state();
          if (!isAvailable(s)) throw new LinkError({ code: 'item.unavailable' });
          const call = c.write!(v, s);
          if (!call) throw new LinkError({ code: 'cmd.invalid' });
          await this.ha.call(eid, call);
        },
      } : {}),
    }));
  }

  /** All values of a Home Assistant device or a freely defined input. */
  ends(id: string): End[] {
    if (id.startsWith(HA)) return this.haEnds(id.slice(HA.length));
    const t = this.own.get(id);
    if (!t) return [];
    const { o } = t, l = o.link;
    const strip = (e: End): End => ({ ...e, ...(o.unit ? { unit: o.unit } : {}), ...(o.direction === 'fromLoxone' ? { read: undefined } : {}), ...(o.direction === 'toLoxone' ? { write: undefined } : {}) }) as End;
    if (l.kind === 'entity' && l.attr) {
      const eid = l.itemId.slice(HA.length), name = l.attr;
      if (!this.haDevices.has(eid)) return [];
      return [strip({
        ch: typeChannel(o.type), type: o.type, tol: 0.0011,
        read: () => { const s = this.ha.states.get(eid); return this.ha.online && isAvailable(s) ? readAttribute(s, name, o.type) : null; },
      })];
    }
    if (l.kind === 'entity') return this.haEnds(l.itemId.slice(HA.length)).filter((e) => e.ch === l.ch).map(strip);
    return [strip({
      ch: typeChannel(o.type), type: o.type, tol: 0.0011,
      ...(l.stateTopic ? { read: () => (this.mqtt.online ? t.value : null) } : {}),
      ...(l.commandTopic ? { write: (v: V) => this.mqtt.publish(l.commandTopic, t.payload(v), false) } : {}),
    })];
  }

  // --- Links ------------------------------------------------------------------

  activeLinks(): [string, Link][] { return Object.entries(this.cfg.links).filter(([, l]) => !l.off); }

  /** Builds the running connections from the settings; existing ones keep their state. */
  relink(): void {
    this.linkedBlocks = new Map();
    this.xmlOf = new Map();
    const wanted = new Map<string, ActiveDirect>();
    const xml: Parameters<XmlLink['sync']>[0] = [];
    for (const [id, l] of this.activeLinks()) {
      const ends = new Map(this.ends(id).map((e) => [e.ch, e]));
      for (const [ch, p] of Object.entries(l.points)) {
        if (!p.active) continue;
        if (l.way === 'direct') {
          if (!p.uuid) continue;
          this.linkedBlocks.set(p.uuid, id);
          const e = ends.get(ch), port = this.port(p.uuid);
          if (!e || !port || port.type !== e.type) continue;
          const key = `${id}|${ch}|${p.uuid}|${e.type}|${e.read ? 'r' : ''}${e.write ? 'w' : ''}`;
          wanted.set(key, this.direct.get(key) ?? this.connect(id, l, e, p.uuid, port.stateUuid));
        } else {
          const e = ends.get(ch);
          const fail = () => this.touch(id);
          xml.push([p.key, {
            name: l.name, type: e?.type ?? 'analog', tol: e?.tol ?? 0, changed: fail,
            ...(e?.read ? { read: () => this.end(id, ch)?.read?.() ?? null } : {}),
            ...(e?.write ? { write: async (v: V) => { const w = this.end(id, ch)?.write; if (!w) throw new LinkError({ code: 'item.unavailable' }); await w(v); } } : {}),
          }]);
          this.xmlOf.set(id, [...(this.xmlOf.get(id) ?? []), [p.key, ch]]);
        }
      }
    }
    for (const [k, d] of this.direct) if (!wanted.has(k)) { d.point.close(); this.direct.delete(k); }
    this.directByState = new Map();
    for (const [k, d] of wanted) {
      const added = !this.direct.has(k);
      this.direct.set(k, d);
      this.directByState.set(d.stateUuid, [...(this.directByState.get(d.stateUuid) ?? []), d]);
      if (!added) continue;
      if (this.lox.online) d.point.onLox(this.port(d.uuid)?.read() ?? null, true);
      d.point.onHa(this.end(d.itemId, d.ch)?.read?.() ?? null);
    }
    this.xml.sync(xml);
  }

  end(id: string, ch: string): End | undefined { return this.ends(id).find((e) => e.ch === ch); }

  private connect(id: string, l: Link, e: End, uuid: string, stateUuid: string): ActiveDirect {
    const ch = e.ch;
    return {
      itemId: id, ch, uuid, stateUuid,
      point: new DirectPoint({
        name: l.name, type: e.type, tol: e.tol, readable: !!e.read, changed: () => this.touch(id),
        fit: (v) => this.port(uuid)?.fit(v) ?? v,
        writeLox: async (v) => { const p = this.port(uuid); if (p) { const c = p.write(v); await this.lox.command(c.uuid, c.cmd, c.pulse); } },
        ...(e.write ? { writeHa: async (v: V) => { const w = this.end(id, ch)?.write; if (!w) throw new LinkError({ code: 'item.unavailable' }); await w(v); } } : {}),
        ...(this.opt.tuning?.direct ? { timing: this.opt.tuning.direct } : {}),
      }),
    };
  }

  /** Another source for a running point: nothing of the old one counts any more, and Loxone gets the current value at once. */
  sourceChanged(id: string): void {
    for (const [k, d] of this.direct) if (d.itemId === id) { d.point.close(); this.direct.delete(k); }
    this.deviceDown(id);
    this.selectionChanged();
    this.deviceState(id, true);
  }

  /** A device has reported something: pass it on to Loxone. */
  private deviceState(id: string, all = false): void {
    for (const d of this.direct.values()) if (d.itemId === id) d.point.onHa(this.end(id, d.ch)?.read?.() ?? null);
    for (const [key, ch] of this.xmlOf.get(id) ?? []) {
      const v = this.end(id, ch)?.read?.() ?? null;
      if (v === null || (!all && this.xmlLast.get(key) === v)) continue;
      this.xmlLast.set(key, v);
      this.xml.send(key);
    }
  }
  private deviceDown(id: string): void {
    for (const d of this.direct.values()) if (d.itemId === id) d.point.haDown();
    for (const [key] of this.xmlOf.get(id) ?? []) this.xmlLast.delete(key);
  }

  private commandArrived(key: string): void {
    let changed = false;
    for (const e of this.cfg.exports) if (!e.confirmed && e.keys.includes(key)) { e.confirmed = true; changed = true; }
    if (changed) { this.save(); this.changedAll(); }
  }

  /** Shows the selected blocks in Home Assistant. */
  publish(): void {
    const s = this.lox.structure;
    if (!s) return;
    const chosen = Object.keys(this.cfg.selected);
    // An empty program is far more likely a hiccup or a missing right than a wish to delete everything.
    if (!s.controls.length && chosen.length) { log.warn('The Miniserver reports no blocks at all; the devices in Home Assistant stay as they are'); return; }
    const devices = (uuids: string[]) => uuids.flatMap((uuid) => {
      const c = s.byUuid.get(uuid), dev = this.loxDevices.get(uuid);
      return c && dev?.supported ? [{ uuid, name: c.name, room: c.room, type: c.type, dev }] : [];
    });
    const old = this.publisher.oldBlocks;
    if (old.length) {
      // Some blocks are only described completely with their first values. Without them old entities would be missed.
      if (!this.lox.online || this.settleTimer) return;
      this.publisher.takeOver(devices(old));
    }
    this.publisher.sync(devices(chosen.filter((uuid) => !this.linkedBlocks.has(uuid))));
  }

  /** After the selection or a link was changed. */
  selectionChanged(): void {
    this.save();
    this.readOwn();
    this.listen();
    this.describeHa();
    this.relink();
    this.publish();
    this.changedAll();
  }

  newLink(id: string, old?: Link): Link {
    const eid = id.startsWith(HA) ? id.slice(HA.length) : '';
    const own = this.own.get(id)?.o;
    const target = eid || (own?.link.kind === 'entity' ? own.link.itemId.slice(HA.length) : '');
    const s = target ? this.ha.states.get(target) : undefined;
    const ref = target ? this.ha.entities.get(target)?.id : undefined;
    const points: Record<string, LinkPoint> = { ...old?.points };
    for (const e of this.ends(id)) points[e.ch] ??= { active: false, key: newKey() };
    const options = old?.options ?? this.linksTo(target).find((l) => l.options && l !== this.cfg.links[id])?.options ?? (s ? optionsOf(s) : undefined);
    const power = this.haDevices.get(target)?.power ?? old?.power;
    return {
      way: 'xml', name: own?.name ?? (s ? this.ha.nameOf(s) : old?.name ?? id), room: own?.room ?? (target ? this.ha.roomOf(target) : old?.room ?? ''),
      points, ...(ref ? { ref } : old?.ref ? { ref: old.ref } : {}), ...(options ? { options } : {}), ...(power !== undefined ? { power } : {}),
    };
  }

  // --- Network address for templates ------------------------------------------------

  noteUiHost(host: string): void {
    if (this.opt.mode !== 'docker' || !/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('127.') || host === this.uiHost) return;
    this.uiHost = host;
    this.findHosts();
  }
  private findHosts(): void {
    const list = this.opt.mode === 'app' ? this.haAddresses : [this.uiHost, ...(this.opt.localAddresses?.() ?? [])];
    this.hostCandidates = [...new Set(list.filter(Boolean))];
    this.metaChanged();
  }
  bridgeHost(): string {
    const x = this.cfg.xml;
    if (x.bridgeHost) return x.bridgeHost;
    if (x.lastHost && (!this.hostCandidates.length || this.hostCandidates.includes(x.lastHost))) return x.lastHost;
    return this.hostCandidates[0] ?? '';
  }
  commandAddress(): string { const h = this.bridgeHost(); return h ? `http://${h}:${this.cfg.xml.httpPort}` : ''; }

  // --- Items for the UI ---------------------------------------------------------

  changedAll(): void { this.dirtyAll = true; this.metaChanged(); }
  metaChanged(): void { this.dirtyMeta = true; this.later(); }
  touch(id: string): void { this.dirty.add(id); this.later(); }
  private later(): void {
    if (this.timer || this.closed) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.opt.tuning?.flush ?? 200);
  }

  private build(id: string): Item | null {
    if (id.startsWith(LOX)) return this.loxItem(id.slice(LOX.length));
    if (id.startsWith(HA)) return this.haItem(id);
    return this.own.has(id) ? this.ownItem(id) : null;
  }

  private loxItem(uuid: string): Item | null {
    const id = LOX + uuid;
    const chosen = this.cfg.selected[uuid];
    const c = this.lox.structure?.byUuid.get(uuid), d = this.loxDevices.get(uuid);
    if (!c || !d || c.parent) {
      if (!chosen) return null;
      const gone = !!this.lox.structure;
      return { id, source: 'loxone', name: chosen.name, room: chosen.room, category: 'other', type: '', value: null, selected: true, direction: 'toHa', sensitive: false, isNew: false,
        status: gone ? 'problem' : 'waiting', ...(gone ? { problem: { code: 'item.gone' } } : {}) };
    }
    const linked = this.linkedBlocks.get(uuid);
    const base = {
      id, source: 'loxone' as const, name: c.name, room: c.room, category: d.category, type: c.type, value: d.value(), sensitive: d.sensitive,
      direction: Object.keys(d.commands).length ? 'both' as const : 'toHa' as const, isNew: this.isNew(id),
    };
    if (linked) return { ...base, selected: false, status: 'linked', linkedTo: linked };
    if (!d.supported) return { ...base, selected: false, direction: 'none', status: 'unsupported', problem: { code: 'item.unsupported', params: { type: c.type } } };
    const info: Msg | null = c.secured ? { code: 'item.secured' } : c.readOnly && !d.category.match(/sensor|binary|text/) ? { code: 'item.readOnly' } : null;
    // A protected push button has no state, so nothing of it would arrive in Home Assistant.
    if (info && !d.entities.length) {
      const problem: Msg = { code: 'item.nothingToShow' };
      return chosen ? { ...base, selected: true, direction: 'none', status: 'problem', problem } : { ...base, selected: false, direction: 'none', status: 'unsupported', problem };
    }
    if (!chosen) return { ...base, selected: false, status: 'off', ...(info ? { problem: info } : {}) };
    const p = this.loxProblems.get(uuid);
    const status: ItemStatus = p ? 'problem' : this.lox.online && this.mqtt.health.state === 'ok' ? 'ok' : 'waiting';
    return { ...base, selected: true, status, ...(p ?? info ? { problem: (p ?? info)! } : {}) };
  }

  private haItem(id: string): Item | null {
    const eid = id.slice(HA.length);
    const link = this.cfg.links[id]?.off ? undefined : this.cfg.links[id];
    const s = this.ha.states.get(eid), d = this.haDevices.get(eid);
    if (!s || !d) return link ? this.withLink({ id, source: 'ha', name: link.name, room: link.room, category: 'other', type: eid.split('.')[0]!, value: null, selected: true, direction: 'toLoxone', sensitive: false, status: 'waiting', isNew: false }, link) : null;
    const item: Item = {
      id, source: 'ha', name: this.ha.nameOf(s), room: this.ha.roomOf(eid), category: d.category, type: eid.split('.')[0]!, value: d.value, selected: false,
      direction: direction(d.channels), sensitive: d.sensitive, status: 'off', isNew: this.isNew(id),
    };
    if (link) return this.withLink(item, link);
    return d.supported ? item : { ...item, direction: 'none', status: 'unsupported', problem: { code: 'item.unsupported', params: { type: item.type } } };
  }

  ownGuarded(o: Parameters<typeof ownGuarded>[0]): boolean {
    // Not known (Home Assistant is away, entity gone): in doubt it is a lock.
    return ownGuarded(o, o.link.kind === 'entity' && this.haDevices.get(o.link.itemId.slice(HA.length))?.sensitive !== false);
  }

  /** A gate, door or alarm system of the Miniserver; not known: in doubt it is one. */
  blockGuarded(uuid: string): boolean { return this.loxDevices.get(uuid)?.sensitive !== false; }

  private ownItem(id: string): Item {
    const { o } = this.own.get(id)!;
    const target = o.link.kind === 'entity' && !o.link.attr ? this.haDevices.get(o.link.itemId.slice(HA.length)) : undefined;
    const e = this.ends(id)[0];
    const write = o.direction !== 'toLoxone';
    const item: Item = {
      id, source: 'own', name: o.name, room: o.room, type: o.link.kind === 'mqtt' ? 'mqtt' : 'entity',
      category: target?.category ?? (o.type === 'digital' ? (write ? 'switch' : 'binary') : o.type === 'analog' ? (write ? 'number' : 'sensor') : 'text'),
      value: e?.read ? pointValue(e.type, e.read(), e.unit) : null, selected: false,
      direction: o.direction === 'toLoxone' ? 'toLoxone' : o.direction === 'fromLoxone' ? 'toHa' : 'both', sensitive: this.ownGuarded(o), status: 'off', isNew: false,
    };
    const link = this.cfg.links[id];
    return link && !link.off ? this.withLink(item, link) : item;
  }

  private withLink(item: Item, link: Link): Item {
    const uuid = link.way === 'direct' ? Object.values(link.points).find((p) => p.active && p.uuid)?.uuid : undefined;
    const [status, problem] = this.linkStatus(item.id, link);
    return { ...item, selected: true, way: link.way, status, ...(problem ? { problem } : {}), ...(uuid ? { linkedTo: LOX + uuid } : {}) };
  }

  exportOf(key: string) { return this.cfg.exports.findLast((e) => e.keys.includes(key)); }

  linkStatus(id: string, l: Link): [ItemStatus, Msg?] {
    const active = Object.entries(l.points).filter(([, p]) => p.active);
    const own = this.own.get(id)?.o;
    const viaMqtt = own?.link.kind === 'mqtt';
    let noValue: Msg | undefined;
    const first = this.ends(id)[0], silent = !!first?.read && first.read() === null;
    if (own?.link.kind === 'mqtt' && this.mqtt.health.state === 'ok' && own.direction !== 'fromLoxone' && silent) noValue = { code: 'item.noMessage', params: { topic: own.link.stateTopic } };
    const eid = id.startsWith(HA) ? id.slice(HA.length) : own?.link.kind === 'entity' ? own.link.itemId.slice(HA.length) : '';
    if (!viaMqtt && this.ha.online && this.ha.running) {
      if (!this.haDevices.has(eid)) return ['problem', { code: 'item.gone' }];
      if (this.ha.states.get(eid)?.state === 'unavailable') return ['problem', { code: 'item.unavailable' }];
      if (own?.link.kind === 'entity' && own.link.attr && silent) noValue = { code: 'item.noAttribute', params: { name: own.link.attr } };
      else if (own?.link.kind === 'entity' && !own.link.attr && (!first || silent)) noValue = { code: 'item.noValue' };
    }
    if (l.way === 'direct') {
      if (this.lox.structure && active.some(([, p]) => p.uuid && !this.port(p.uuid))) return ['problem', { code: 'item.blockGone' }];
      for (const d of this.direct.values()) if (d.itemId === id && d.point.problem) return ['problem', d.point.problem];
    } else {
      for (const [, p] of active) { const x = this.xml.get(p.key)?.problem; if (x) return ['problem', x]; }
      const all = active.map(([ch, p]) => ({ p, e: this.exportOf(p.key), end: this.end(id, ch) }));
      if (all.some((x) => !x.e)) return ['waiting', { code: 'item.noExport' }];
      const address = this.commandAddress();
      if (all.some((x) => (x.end?.write && address && x.e!.address !== address) || (x.end?.read && x.e!.udpPort !== this.cfg.xml.udpPort))) return ['waiting', { code: 'export.changed' }];
      if (all.some((x) => !this.cfg.exports.some((e) => e.confirmed && e.keys.includes(x.p.key)))) return ['waiting', { code: 'item.noImport' }];
    }
    if (noValue) return ['waiting', noValue];
    return [this.lox.online && (viaMqtt ? this.mqtt.health.state === 'ok' : this.ha.online) ? 'ok' : 'waiting'];
  }

  private newSet = new Set<string>();
  private isNew(id: string): boolean { return this.newSet.has(id) || this.fresh.has(id); }
  notNew(id: string): void {
    this.fresh.delete(id);
    for (const side of ['loxone', 'ha'] as const) for (const [k, i] of this.seenIds(side)) if (i === id && this.cfg.seen[side] && !this.cfg.seen[side]!.includes(k)) this.cfg.seen[side]!.push(k);
  }

  flush(): void {
    if (this.dirtyAll) {
      this.newSet = new Set(this.unseen());
      const ids = new Set<string>([
        ...[...this.loxDevices.keys(), ...Object.keys(this.cfg.selected)].map((u) => LOX + u),
        ...[...this.haDevices.keys()].map((e) => HA + e), ...this.activeLinks().map(([id]) => id).filter((id) => id.startsWith(HA)), ...this.own.keys(), ...this.items.keys(),
      ]);
      this.dirty = ids;
    }
    const changed: Item[] = [], removed: string[] = [];
    for (const id of this.dirty) {
      const now = this.build(id), old = this.items.get(id);
      if (!now) { if (old) { this.items.delete(id); removed.push(id); } continue; }
      if (old && JSON.stringify(old) === JSON.stringify(now)) continue;
      this.items.set(id, now);
      changed.push(now);
      if (old?.status !== now.status) this.dirtyMeta = true;
    }
    this.dirty = new Set();
    this.dirtyAll = false;
    if (changed.length || removed.length) this.emit('live', { t: 'items', changed, removed });
    if (this.dirtyMeta || removed.length) {
      this.dirtyMeta = false;
      const meta = this.meta();
      const text = JSON.stringify(meta);
      if (text !== this.lastMeta) { this.lastMeta = text; this.emit('live', { t: 'meta', meta }); }
    }
  }

  settings(): Settings {
    const c = this.cfg, s = this.stores.secrets.data;
    return {
      lang: c.lang, autoAdopt: c.autoAdopt, showDiagnostic: c.showDiagnostic,
      loxone: { ...c.loxone, hasPassword: !!s.loxonePassword }, mqtt: { ...c.mqtt, hasPassword: !!s.mqttPassword }, ha: { ...c.ha, hasToken: !!s.haToken },
      xml: { bridgeHost: c.xml.bridgeHost, httpPort: c.xml.httpPort, udpPort: c.xml.udpPort },
    };
  }

  meta(): Meta {
    const items = [...this.items.values()];
    const bridge: PartHealth = this.storage ? { state: 'error', msg: this.storage } : this.xml.httpProblem ? { state: 'error', msg: this.xml.httpProblem } : { state: 'ok' };
    return {
      version: this.opt.version, mode: this.opt.mode, setupDone: this.cfg.setupDone,
      health: { loxone: this.lox.health, bridge, mqtt: this.mqtt.health, ha: this.ha.health },
      todos: this.todos(items), settings: this.settings(),
      exports: this.cfg.exports.map(({ keys: _k, address: _a, udpPort: _u, ...e }) => e),
      hostCandidates: this.hostCandidates,
      counts: { toHa: items.filter((i) => i.source === 'loxone' && i.selected).length, toLoxone: items.filter((i) => i.source !== 'loxone' && i.selected).length },
    };
  }

  private todos(items: Item[]): Todo[] {
    const out: Todo[] = [];
    const names = (l: { name: string }[]): string => l.slice(0, 3).map((i) => i.name).join(', ') + (l.length > 3 ? ' …' : '');
    if (this.storage) out.push({ kind: 'storage', level: 'error', msg: { code: 'todo.storage', params: this.storage.params ?? {} } });
    if (!this.cfg.setupDone) { out.push({ kind: 'setup', level: 'action', msg: { code: 'todo.setup' } }); return out; }
    for (const [part, h] of [['loxone', this.lox.health], ['mqtt', this.mqtt.health], ['ha', this.ha.health]] as const) {
      if (h.state === 'error' && h.msg) out.push({ kind: `fix-${part}`, level: 'error', msg: h.msg });
    }
    if (this.xml.httpProblem) out.push({ kind: 'problems', level: 'error', msg: this.xml.httpProblem });
    const waiting = items.filter((i) => i.selected && (i.problem?.code === 'item.noExport' || i.problem?.code === 'export.changed'));
    if (waiting.length) out.push({ kind: 'export', level: 'action', msg: { code: 'todo.export', params: { n: waiting.length, names: names(waiting) } } });
    const used = new Set(this.activeLinks().filter(([, l]) => l.way === 'xml').flatMap(([, l]) => Object.values(l.points).filter((p) => p.active).map((p) => p.key)));
    for (const e of this.cfg.exports) {
      // Only exports that still matter: their keys are in use and not contained in a newer or imported one.
      if (e.confirmed || !e.keys.some((k) => used.has(k) && this.exportOf(k) === e && !this.cfg.exports.some((x) => x.confirmed && x.keys.includes(k)))) continue;
      out.push({ kind: 'import', level: 'action', id: e.id, msg: { code: 'todo.import', params: { names: names(e.names.map((name) => ({ name }))) } } });
    }
    const bad = items.filter((i) => i.status === 'problem');
    if (bad.length) out.push({ kind: 'problems', level: 'error', msg: { code: 'todo.problems', params: { n: bad.length, names: names(bad) } } });
    if (!items.some((i) => i.selected) && items.length) out.push({ kind: 'choose', level: 'action', msg: { code: 'todo.choose' } });
    const news = this.unseen().length;
    if (news) out.push({ kind: 'new-devices', level: 'info', msg: { code: 'todo.newDevices', params: { n: news } } });
    if (this.opt.mode === 'docker' && !this.opt.hasUiPassword && !this.cfg.dismissed.includes('no-ui-password')) out.push({ kind: 'no-ui-password', level: 'info', msg: { code: 'todo.noPassword' } });
    return out;
  }
}

export function direction(ends: { read?: unknown; write?: unknown }[]): Item['direction'] {
  const r = ends.some((e) => e.read), w = ends.some((e) => e.write);
  return r && w ? 'both' : w ? 'toHa' : r ? 'toLoxone' : 'none';
}
export const toNumber = (v: unknown): number | null => num(v);

// Everything that must survive a restart. Each field is checked when it is read, so that a damaged
// or hand-edited file (or a restored backup) can never break the program.
import { randomBytes, randomUUID } from 'node:crypto';
import * as path from 'node:path';
import type { ExportInfo, OwnInput, Settings, Way } from './shared/types.ts';
import { hideSecret } from './util/log.ts';
import { JsonFile } from './util/store.ts';

export interface LinkPoint {
  active: boolean;
  /** Key in templates. Random, never derived from a name, and never changed again. */
  key: string;
  /** Block of the direct way. */
  uuid?: string;
}

export interface Link {
  way: Way;
  /** Not transferred at the moment; kept because the keys may still be in imported templates. */
  off?: true;
  name: string;
  room: string;
  points: Record<string, LinkPoint>;
  /** Registry id of the entity, to follow it when its entity id is changed. */
  ref?: string;
  /** Options of a selection in the order the numbers were given out. */
  options?: string[];
  /** Media player: see `Known` in mapping/ha.ts. It has to outlast a restart while the device is off. */
  power?: number;
}

export interface StoredExport extends ExportInfo {
  keys: string[];
  address: string;
  udpPort: number;
}

export interface Config {
  version: 1;
  lang: Settings['lang'];
  autoAdopt: boolean;
  showDiagnostic: boolean;
  setupDone: boolean;
  clientUuid: string;
  bridgeId: string;
  loxone: { address: string; user: string; ignoreCertificate: boolean };
  mqtt: { mode: 'auto' | 'manual'; host: string; port: number; user: string; tls: boolean; discoveryPrefix: string; baseTopic: string };
  ha: { mode: 'auto' | 'manual'; url: string };
  xml: { bridgeHost: string; httpPort: number; udpPort: number; lastHost: string };
  /** Loxone blocks that are transferred to Home Assistant, by UUID. */
  selected: Record<string, { name: string; room: string }>;
  /** Devices that are transferred to Loxone, by item id. */
  links: Record<string, Link>;
  own: Record<string, OwnInput>;
  /** Devices that are not new any more; null until the first list was read. */
  seen: { loxone: string[] | null; ha: string[] | null };
  exports: StoredExport[];
  exportCount: number;
  dismissed: string[];
}

export interface Secrets { loxonePassword: string; mqttPassword: string; haToken: string; urlToken: string }
/** `renamed`: blocks that Loxone2MQTT, the name before 0.3.0, had published; their old topics still have to be removed. */
export interface Published { topics: string[]; renamed?: { base: string; prefix: string; uuids: string[] } }

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const obj = (v: unknown): Raw => (isObj(v) ? v : {});
const str = (v: unknown, or = '', max = 500): string => (typeof v === 'string' ? v.slice(0, max) : or);
const bool = (v: unknown, or = false): boolean => (typeof v === 'boolean' ? v : or);
const one = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export const validPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 65535;
export const validTopic = (v: unknown): v is string => typeof v === 'string' && /^[\p{L}\p{N}_-]+(\/[\p{L}\p{N}_-]+)*$/u.test(v) && v.length <= 100;

/** Copies the entries of a map that `read` accepts; protects against special names such as __proto__. */
function map<T>(v: unknown, read: (x: Raw, k: string) => T | null): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, x] of Object.entries(obj(v))) {
    if (k === '__proto__' || !isObj(x)) continue;
    const r = read(x, k);
    if (r) out[k] = r;
  }
  return out;
}

export function newKey(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = randomBytes(8);
  // The first character is a letter, all keys have the same length: no key can be part of another one.
  return [...b].map((x, i) => chars[x % (i === 0 ? 24 : chars.length)]).join('');
}

function readOwn(o: Raw): OwnInput | null {
  const l = obj(o.link);
  const attr = l.kind === 'mqtt' ? '' : str(l.attr);
  const link: OwnInput['link'] = l.kind === 'mqtt'
    ? { kind: 'mqtt', stateTopic: str(l.stateTopic).trim(), commandTopic: str(l.commandTopic).trim(), path: str(l.path).trim() }
    : attr ? { kind: 'entity', itemId: str(l.itemId), ch: '', attr } : { kind: 'entity', itemId: str(l.itemId), ch: str(l.ch) };
  const name = str(o.name, '', 100).trim();
  if (!name) return null;
  return {
    name, room: str(o.room, '', 100).trim(), type: one(o.type, ['digital', 'analog', 'text'], 'digital'), unit: str(o.unit, '', 20).trim(),
    // Attributes can only be read.
    direction: attr ? 'toLoxone' : one(o.direction, ['toLoxone', 'fromLoxone', 'both'], 'both'), link,
  };
}
export const cleanOwn = (v: unknown): OwnInput | null => (isObj(v) ? readOwn(v) : null);

export function cleanConfig(v: unknown): Config {
  const r = obj(v);
  const lox = obj(r.loxone), mq = obj(r.mqtt), ha = obj(r.ha), xml = obj(r.xml), seen = obj(r.seen);
  const uuid = str(r.clientUuid);
  return {
    version: 1,
    lang: one(r.lang, ['auto', 'de', 'en'], 'auto'),
    autoAdopt: bool(r.autoAdopt), showDiagnostic: bool(r.showDiagnostic), setupDone: bool(r.setupDone),
    clientUuid: /^[0-9a-f-]{35,36}$/.test(uuid) ? uuid : loxoneUuid(),
    bridgeId: /^[0-9a-f]{8}$/.test(str(r.bridgeId)) ? str(r.bridgeId) : randomBytes(4).toString('hex'),
    loxone: { address: str(lox.address), user: str(lox.user), ignoreCertificate: bool(lox.ignoreCertificate) },
    mqtt: {
      mode: one(mq.mode, ['auto', 'manual'], 'auto'), host: str(mq.host), port: validPort(mq.port) ? mq.port : 1883, user: str(mq.user), tls: bool(mq.tls),
      discoveryPrefix: validTopic(mq.discoveryPrefix) ? mq.discoveryPrefix : 'homeassistant', baseTopic: validTopic(mq.baseTopic) ? mq.baseTopic : 'loxonmqtt',
    },
    ha: { mode: one(ha.mode, ['auto', 'manual'], 'auto'), url: str(ha.url) },
    xml: { bridgeHost: str(xml.bridgeHost), httpPort: validPort(xml.httpPort) ? xml.httpPort : 8098, udpPort: validPort(xml.udpPort) ? xml.udpPort : 7777, lastHost: str(xml.lastHost) },
    selected: map(r.selected, (x) => ({ name: str(x.name), room: str(x.room) })),
    links: map(r.links, (x): Link => ({
      way: one(x.way, ['direct', 'xml'], 'xml'), ...(x.off === true ? { off: true as const } : {}), name: str(x.name), room: str(x.room),
      points: map(x.points, (p): LinkPoint => ({
        active: bool(p.active), key: /^[a-z][a-z0-9]{7}$/.test(str(p.key)) ? str(p.key) : newKey(), ...(str(p.uuid) ? { uuid: str(p.uuid) } : {}),
      })),
      ...(str(x.ref) ? { ref: str(x.ref) } : {}), ...(Array.isArray(x.options) ? { options: list(x.options) } : {}), ...(typeof x.power === 'number' ? { power: x.power & 384 } : {}),
    })),
    own: map(r.own, readOwn),
    seen: { loxone: Array.isArray(seen.loxone) ? list(seen.loxone) : null, ha: Array.isArray(seen.ha) ? list(seen.ha) : null },
    exports: (Array.isArray(r.exports) ? r.exports : []).filter(isObj).filter((e) => /^[a-z0-9]{8}$/.test(str(e.id))).map((e): StoredExport => ({
      id: str(e.id), createdAt: Number(e.createdAt) || 0, scope: one(e.scope, ['new', 'all', 'one'], 'all'), confirmed: bool(e.confirmed), names: list(e.names),
      files: (Array.isArray(e.files) ? e.files : []).filter(isObj).map((f) => ({ name: str(f.name), kind: one(f.kind, ['in', 'out'], 'in'), count: Number(f.count) || 0 }))
        .filter((f) => /^[\w.-]+\.xml$/.test(f.name)),
      keys: list(e.keys), address: str(e.address), udpPort: validPort(e.udpPort) ? e.udpPort : 7777,
    })),
    exportCount: Math.max(0, Math.floor(Number(r.exportCount) || 0)),
    dismissed: list(r.dismissed),
  };
}

/** Loxone writes UUIDs with three dashes: 8-4-4-16. */
function loxoneUuid(): string {
  const h = randomUUID().replaceAll('-', '');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16)}`;
}

export class Stores {
  readonly config: JsonFile<Config>;
  readonly secrets: JsonFile<Secrets>;
  readonly published: JsonFile<Published>;
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
    this.config = new JsonFile<Config>(path.join(dir, 'config.json'), {} as Config);
    this.config.data = cleanConfig(this.config.data);
    this.secrets = new JsonFile<Secrets>(path.join(dir, 'secrets.json'), { loxonePassword: '', mqttPassword: '', haToken: '', urlToken: '' }, true);
    const s = this.secrets.data;
    for (const k of ['loxonePassword', 'mqttPassword', 'haToken', 'urlToken'] as const) s[k] = str(s[k], '', 5000);
    if (!/^[A-Za-z0-9_-]{32}$/.test(s.urlToken)) s.urlToken = randomBytes(24).toString('base64url');
    this.published = new JsonFile<Published>(path.join(dir, 'published.json'), { topics: [] });
    const p = this.published.data, old = obj(p.renamed);
    this.published.data = {
      topics: list(p.topics), ...(validTopic(old.base) && validTopic(old.prefix) ? { renamed: { base: old.base, prefix: old.prefix, uuids: list(old.uuids) } } : {}),
    };
    this.hide();
  }

  hide(): void { for (const v of Object.values(this.secrets.data)) hideSecret(v); }
}

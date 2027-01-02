import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import type { PartHealth } from '../shared/types.ts';
import type { HaState, ServiceCall } from '../mapping/ha.ts';
import { errText, hideSecret, logger } from '../util/log.ts';
import { LinkError, Supervisor, type Session } from '../util/supervisor.ts';

const log = logger('ha');
const MAX_PENDING = 256;

export interface HaConfig { url: string; token: string; /** Access given by the Supervisor. */ auto: boolean }
export interface HaTuning { pingEvery?: number; requestTimeout?: number; minDelay?: number; maxDelay?: number; attemptTimeout?: number; loginPause?: number; registryDelay?: number }

export interface HaEntity {
  id: string; entity_id: string; unique_id: string; platform: string; device_id: string | null; area_id: string | null;
  hidden_by: string | null; disabled_by: string | null; entity_category: string | null;
}
type Json = Record<string, unknown>;

/** http://host:8123 -> ws://host:8123/api/websocket; null if it is no address. */
export function haSocketUrl(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `http://${t}`);
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol) || !u.hostname) return null;
    u.protocol = u.protocol === 'https:' || u.protocol === 'wss:' ? 'wss:' : 'ws:';
    u.username = ''; u.password = ''; u.search = ''; u.hash = '';
    const p = u.pathname.replace(/\/+$/, '');
    u.pathname = /\/websocket$/.test(p) ? p : `${p}/api/websocket`;
    return u.toString();
  } catch { return null; }
}

class HaSession implements Session {
  readonly closed: Promise<LinkError>;
  version = '';
  onEvent: (type: string, data: Json) => void = () => {};
  private readonly ws: WebSocket;
  private readonly timeout: number;
  private readonly pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
  private nextId = 1;
  private pinger: NodeJS.Timeout | null = null;
  private end!: (e: LinkError) => void;
  private ended = false;

  private constructor(ws: WebSocket, timeout: number) {
    this.ws = ws;
    this.timeout = timeout;
    this.closed = new Promise((resolve) => { this.end = resolve; });
  }

  static open(cfg: HaConfig, signal: AbortSignal, t: HaTuning): Promise<HaSession> {
    const url = haSocketUrl(cfg.url);
    if (!cfg.url) return Promise.reject(new LinkError({ code: 'ha.noUrl' }, 'stop'));
    if (!url) return Promise.reject(new LinkError({ code: 'ha.badUrl' }, 'stop'));
    if (!cfg.token) return Promise.reject(new LinkError({ code: 'ha.badToken' }, 'stop'));
    hideSecret(cfg.token);
    const ws = new WebSocket(url, { maxPayload: 128 * 1024 * 1024, handshakeTimeout: t.attemptTimeout ?? 15_000 });
    const s = new HaSession(ws, t.requestTimeout ?? 15_000);
    signal.addEventListener('abort', () => s.destroy(), { once: true });
    return new Promise((resolve, reject) => {
      const fail = (e: LinkError) => { reject(e); s.finish(e); };
      ws.on('error', () => fail(new LinkError({ code: 'ha.unreachable' })));
      ws.on('close', () => fail(new LinkError({ code: 'ha.closed' })));
      ws.on('message', (raw) => {
        let list: Json[];
        try { const j: unknown = JSON.parse(String(raw)); list = (Array.isArray(j) ? j : [j]) as Json[]; } catch { return; }
        for (const m of list) {
          if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: cfg.token }));
          else if (m.type === 'auth_ok') { s.version = String(m.ha_version ?? ''); s.startPing(t.pingEvery ?? 10_000); resolve(s); }
          // The Supervisor answers the same way while Home Assistant is still starting.
          else if (m.type === 'auth_invalid') fail(new LinkError(cfg.auto ? { code: 'ha.unreachable' } : { code: 'ha.badToken' }, cfg.auto ? 'retry' : 'login'));
          else s.receive(m);
        }
      });
    });
  }

  private startPing(every: number): void {
    this.pinger = setInterval(() => {
      this.request({ type: 'ping' }, every).catch(() => this.finish(new LinkError({ code: 'ha.noAnswer' })));
    }, every);
  }

  private receive(m: Json): void {
    if (m.type === 'event') {
      const e = m.event as Json | undefined;
      this.onEvent(String(e?.event_type ?? ''), (e?.data ?? {}) as Json);
      return;
    }
    const p = this.pending.get(Number(m.id));
    if (!p) return;
    this.pending.delete(Number(m.id));
    clearTimeout(p.timer);
    if (m.type === 'pong' || m.success === true) p.resolve(m.result);
    else p.reject(new LinkError({ code: 'ha.refused', params: { reason: String((m.error as Json | undefined)?.message ?? 'error').slice(0, 200) } }));
  }

  request(msg: Json, timeout = this.timeout): Promise<unknown> {
    if (this.ended || this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new LinkError({ code: 'ha.offline' }));
    if (this.pending.size >= MAX_PENDING) return Promise.reject(new LinkError({ code: 'cmd.flood' }));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new LinkError({ code: 'ha.noAnswer' })); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ ...msg, id }));
    });
  }

  private finish(e: LinkError): void {
    if (this.ended) return;
    this.ended = true;
    if (this.pinger) clearInterval(this.pinger);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new LinkError({ code: 'ha.offline' })); }
    this.pending.clear();
    this.ws.terminate();
    this.end(e);
  }

  destroy(): void { this.finish(new LinkError({ code: 'ha.closed' })); }
}

export interface HaEvents {
  up: [];
  down: [];
  health: [PartHealth];
  state: [entityId: string];
  /** Names, rooms or the list of entities changed. */
  registry: [];
}

export class HaClient extends EventEmitter<HaEvents> {
  health: PartHealth = { state: 'unconfigured' };
  readonly states = new Map<string, HaState>();
  entities = new Map<string, HaEntity>();
  version = '';
  /** Home Assistant has finished starting; before that, devices may still be missing. */
  running = false;
  private devices = new Map<string, Json>();
  private areas = new Map<string, string>();
  private cfg: HaConfig | null = null;
  private sup: Supervisor<HaSession> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly tuning: HaTuning;

  constructor(tuning: HaTuning = {}) { super(); this.tuning = tuning; }

  get online(): boolean { return this.health.state === 'ok'; }
  private setHealth(h: PartHealth): void { this.health = h; this.emit('health', h); }

  async test(cfg: HaConfig): Promise<string> {
    const s = await HaSession.open(cfg, AbortSignal.timeout(this.tuning.attemptTimeout ?? 15_000), this.tuning);
    s.destroy();
    return s.version;
  }

  configure(cfg: HaConfig | null): void {
    if (this.sup && JSON.stringify(cfg) === JSON.stringify(this.cfg)) return;
    this.sup?.stop();
    this.sup = null;
    if (cfg?.url !== this.cfg?.url) { this.states.clear(); this.entities.clear(); }
    this.cfg = cfg;
    if (!cfg || !cfg.url) { this.setHealth({ state: 'unconfigured' }); return; }
    const t = this.tuning;
    this.sup = new Supervisor<HaSession>({
      log, open: (signal) => HaSession.open(cfg, signal, t), onUp: (s) => this.up(s),
      onDown: () => { this.running = false; this.emit('down'); },
      onHealth: (h) => { if (h.state !== 'ok') this.setHealth(h); },
      ...(t.attemptTimeout ? { attemptTimeout: t.attemptTimeout } : {}), ...(t.minDelay ? { minDelay: t.minDelay } : {}),
      ...(t.maxDelay ? { maxDelay: t.maxDelay } : {}), ...(t.loginPause ? { loginPause: t.loginPause } : {}),
    });
    this.sup.start();
  }

  retry(): void { this.sup?.restart(); }

  private async up(s: HaSession): Promise<void> {
    let ready = false;
    s.onEvent = (type, data) => {
      if (type === 'state_changed') {
        const id = String(data.entity_id ?? '');
        const n = data.new_state as HaState | null;
        if (n) this.states.set(id, { entity_id: id, state: String(n.state), attributes: n.attributes ?? {} });
        else this.states.delete(id);
        if (ready) this.emit('state', id);
      } else if (type === 'homeassistant_started') { this.running = true; this.emit('registry'); }
      else if (type.endsWith('_registry_updated')) this.reload(s);
    };
    // Subscribe first and read afterwards, so that no change falls into the gap.
    for (const event_type of ['state_changed', 'entity_registry_updated', 'device_registry_updated', 'area_registry_updated', 'homeassistant_started']) {
      await s.request({ type: 'subscribe_events', event_type });
    }
    const config = (await s.request({ type: 'get_config' })) as Json;
    this.running = config.state === undefined || config.state === 'RUNNING';
    await this.readRegistry(s);
    const all = (await s.request({ type: 'get_states' })) as HaState[];
    this.states.clear();
    for (const x of all) this.states.set(x.entity_id, { entity_id: x.entity_id, state: String(x.state), attributes: x.attributes ?? {} });
    ready = true;
    this.version = s.version;
    log.info(`Connected to Home Assistant ${s.version}, ${this.states.size} entities`);
    this.setHealth({ state: 'ok', detail: s.version, since: Date.now() });
    this.emit('up');
  }

  private async readRegistry(s: HaSession): Promise<void> {
    const [e, d, a] = (await Promise.all(['entity', 'device', 'area'].map((k) => s.request({ type: `config/${k}_registry/list` })))) as Json[][];
    this.entities = new Map((e as unknown as HaEntity[]).map((x) => [x.entity_id, x]));
    this.devices = new Map(d!.map((x) => [String(x.id), x]));
    this.areas = new Map(a!.map((x) => [String(x.area_id), String(x.name ?? '')]));
  }

  private reload(s: HaSession): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.readRegistry(s).then(() => { if (this.sup?.session === s) this.emit('registry'); }, (e) => log.warn(`Could not read the device list: ${errText(e)}`));
    }, this.tuning.registryDelay ?? 500);
  }

  roomOf(entityId: string): string {
    const e = this.entities.get(entityId);
    const area = e?.area_id ?? (e?.device_id ? (this.devices.get(e.device_id)?.area_id as string | null) : null);
    return area ? this.areas.get(area) ?? '' : '';
  }
  nameOf(s: HaState): string {
    const n = s.attributes.friendly_name;
    return typeof n === 'string' && n.trim() ? n.trim() : s.entity_id;
  }
  entityIdOfRef(ref: string): string | null {
    for (const e of this.entities.values()) if (e.id === ref) return e.entity_id;
    return null;
  }

  /** What may be offered to Loxone at all. Our own devices and those of another Loxone bridge would run in circles. */
  offered(entityId: string, diagnostic: boolean): boolean {
    const e = this.entities.get(entityId);
    if (!e) return true;
    if (e.platform === 'loxone' || (e.platform === 'mqtt' && /^(loxonmqtt|loxone2mqtt)_/.test(String(e.unique_id)))) return false;
    if (e.hidden_by || e.disabled_by) return false;
    // Home Assistant files every update and many trackers under settings or diagnostics, but people do want to see those.
    if (/^(update|device_tracker)\./.test(entityId)) return true;
    if (e.entity_category === 'config') return false;
    return diagnostic || e.entity_category !== 'diagnostic';
  }

  async call(entityId: string, c: ServiceCall): Promise<void> {
    const s = this.sup?.session;
    if (!s || !this.online) throw new LinkError({ code: 'ha.offline' });
    await s.request({ type: 'call_service', domain: c.domain, service: c.service, ...(c.data ? { service_data: c.data } : {}), target: { entity_id: entityId } });
  }

  /** IPv4 addresses of the machine Home Assistant runs on. */
  async addresses(): Promise<string[]> {
    const s = this.sup?.session;
    if (!s) return [];
    const r = (await s.request({ type: 'network' })) as { adapters?: { enabled?: boolean; default?: boolean; ipv4?: { address: string }[] }[] };
    return [...(r.adapters ?? [])].filter((a) => a.enabled !== false).sort((a, b) => Number(b.default === true) - Number(a.default === true)).flatMap((a) => (a.ipv4 ?? []).map((i) => i.address));
  }

  async close(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.sup?.stop();
    this.sup = null;
  }
}

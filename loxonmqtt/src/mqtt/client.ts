import { EventEmitter } from 'node:events';
import mqtt, { type MqttClient } from 'mqtt';
import type { PartHealth } from '../shared/types.ts';
import { errText, hideSecret, logger } from '../util/log.ts';
import { LinkError, Supervisor, type Session } from '../util/supervisor.ts';

const log = logger('mqtt');
/** Nobody sends a bigger command or status on purpose. */
export const MAX_PAYLOAD = 64 * 1024;

export interface MqttConfig {
  mode: 'auto' | 'manual'; host: string; port: number; user: string; password: string; tls: boolean;
  baseTopic: string; clientId: string;
}
export interface MqttTuning { minDelay?: number; maxDelay?: number; attemptTimeout?: number; subscribeRetry?: number; keepalive?: number; loginPause?: number }
/** How to reach the Supervisor of Home Assistant; only inside the app. */
export interface SupervisorAccess { url: string; token: string }

interface Broker { host: string; port: number; user: string; password: string; tls: boolean }

class MqttSession implements Session {
  readonly closed: Promise<LinkError>;
  readonly client: MqttClient;
  readonly broker: Broker;
  constructor(client: MqttClient, broker: Broker) {
    this.client = client;
    this.broker = broker;
    let last: LinkError | null = null;
    client.on('error', (e) => { last = explain(e); });
    this.closed = new Promise((resolve) => client.once('close', () => resolve(last ?? new LinkError({ code: 'mqtt.closed' }))));
  }
  destroy(): void { this.client.end(true); }
}

function explain(e: unknown): LinkError {
  const code = (e as { code?: unknown }).code;
  // 4/5: MQTT 3.1.1 "bad user name or password" and "not authorized".
  if (code === 4 || code === 5 || code === 134 || code === 135) return new LinkError({ code: 'mqtt.badLogin' }, 'login');
  if (['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'EAI_AGAIN'].includes(String(code))) return new LinkError({ code: 'mqtt.unreachable' });
  return new LinkError({ code: 'conn.failed', params: { reason: errText(e) } });
}

export interface MqttEvents {
  up: [];
  down: [];
  health: [PartHealth];
  message: [topic: string, payload: string, retained: boolean];
}

export class MqttLink extends EventEmitter<MqttEvents> {
  health: PartHealth = { state: 'unconfigured' };
  private sup: Supervisor<MqttSession> | null = null;
  private cfg: MqttConfig | null = null;
  private readonly topics = new Set<string>();
  private readonly accepted = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private readonly access: SupervisorAccess | null;
  private readonly tuning: MqttTuning;

  constructor(access: SupervisorAccess | null, tuning: MqttTuning = {}) {
    super();
    this.access = access;
    this.tuning = tuning;
  }

  /** Connected to the broker; `health` can still be an error if a subscription was refused. */
  get online(): boolean { return !!this.sup?.session; }

  private setHealth(h: PartHealth): void {
    this.health = h;
    this.emit('health', h);
  }

  private async broker(cfg: MqttConfig, signal: AbortSignal): Promise<Broker> {
    if (cfg.mode === 'manual') {
      if (!cfg.host) throw new LinkError({ code: 'mqtt.noHost' }, 'stop');
      return cfg;
    }
    if (!this.access) throw new LinkError({ code: 'mqtt.noHost' }, 'stop');
    // Asked again for every attempt, because the password can change when the broker is reinstalled.
    const r = await fetch(`${this.access.url}/services/mqtt`, { headers: { Authorization: `Bearer ${this.access.token}` }, signal }).catch(() => null);
    const d = r?.ok ? ((await r.json().catch(() => null)) as { data?: Record<string, unknown> } | null)?.data : null;
    if (!d || typeof d.host !== 'string') throw new LinkError({ code: 'mqtt.noService' });
    return { host: d.host, port: Number(d.port) || 1883, user: String(d.username ?? ''), password: String(d.password ?? ''), tls: d.ssl === true };
  }

  private async open(cfg: MqttConfig, signal: AbortSignal, probe = false): Promise<MqttSession> {
    const b = await this.broker(cfg, signal);
    hideSecret(b.password);
    if (signal.aborted) throw new LinkError({ code: 'conn.timeout' });
    const client = mqtt.connect({
      protocol: b.tls ? 'mqtts' : 'mqtt', host: b.host, port: b.port, protocolVersion: 4, clean: true, reconnectPeriod: 0,
      connectTimeout: this.tuning.attemptTimeout ?? 15_000, keepalive: this.tuning.keepalive ?? 20,
      clientId: probe ? `${cfg.clientId}_test` : cfg.clientId, resubscribe: false, queueQoSZero: false,
      ...(b.user ? { username: b.user, password: b.password } : {}),
      ...(probe ? {} : { will: { topic: `${cfg.baseTopic}/bridge/status`, payload: Buffer.from('offline'), qos: 1 as const, retain: true } }),
    });
    const s = new MqttSession(client, b);
    signal.addEventListener('abort', () => s.destroy(), { once: true });
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('error', (e) => reject(explain(e)));
      client.once('close', () => reject(new LinkError({ code: 'mqtt.unreachable' })));
    }).catch((e) => { s.destroy(); throw e; });
    return s;
  }

  async test(cfg: MqttConfig): Promise<void> {
    const s = await this.open(cfg, AbortSignal.timeout(this.tuning.attemptTimeout ?? 15_000), true);
    s.destroy();
  }

  configure(cfg: MqttConfig | null): void {
    if (this.sup && JSON.stringify(cfg) === JSON.stringify(this.cfg)) return;
    this.sup?.stop();
    this.sup = null;
    this.cfg = cfg;
    if (!cfg || (cfg.mode === 'manual' && !cfg.host)) { this.setHealth({ state: 'unconfigured' }); return; }
    const t = this.tuning;
    this.sup = new Supervisor<MqttSession>({
      log, open: (signal) => this.open(cfg, signal),
      onUp: (s) => this.up(s, cfg), onDown: () => this.down(),
      onHealth: (h) => { if (h.state !== 'ok') this.setHealth(h); },
      ...(t.attemptTimeout ? { attemptTimeout: t.attemptTimeout } : {}), ...(t.minDelay ? { minDelay: t.minDelay } : {}),
      ...(t.maxDelay ? { maxDelay: t.maxDelay } : {}), ...(t.loginPause ? { loginPause: t.loginPause } : {}),
    });
    this.sup.start();
  }

  retry(): void { this.sup?.restart(); }

  private async up(s: MqttSession, cfg: MqttConfig): Promise<void> {
    s.client.on('message', (topic, payload, packet) => {
      if (this.sup?.session !== s) return;
      if (payload.length > MAX_PAYLOAD) { log.warn(`Ignored a message of ${payload.length} bytes on ${topic}`); return; }
      this.emit('message', topic, payload.toString('utf8'), packet.retain === true);
    });
    this.accepted.clear();
    this.setHealth({ state: 'ok', detail: `${s.broker.host}:${s.broker.port}`, since: Date.now() });
    log.info(`Connected to the broker ${s.broker.host}:${s.broker.port}`);
    await s.client.publishAsync(`${cfg.baseTopic}/bridge/status`, 'online', { qos: 1, retain: true });
    this.emit('up');
    void this.subscribeAll();
  }

  private down(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.accepted.clear();
    this.emit('down');
  }

  /** Sets the complete list of topics we want to hear. */
  listen(topics: Iterable<string>): void {
    const next = new Set(topics);
    const s = this.sup?.session;
    for (const t of this.topics) if (!next.has(t)) {
      this.topics.delete(t);
      if (this.accepted.delete(t)) s?.client.unsubscribe(t, () => {});
    }
    for (const t of next) this.topics.add(t);
    void this.subscribeAll();
  }

  /** A broker may refuse a subscription without closing the connection; then commands would vanish silently. */
  private async subscribeAll(): Promise<void> {
    const s = this.sup?.session;
    if (!s) return;
    let refused = '';
    for (const t of [...this.topics]) {
      if (this.accepted.has(t)) continue;
      let ok = false;
      try {
        const g = await s.client.subscribeAsync(t, { qos: 1 });
        ok = g.length > 0 && g.every((x) => Number(x.qos) < 128);
      } catch { /* the library reports a refusal as an error as well */ }
      if (this.sup?.session !== s) return;
      if (ok) this.accepted.add(t); else if (this.topics.has(t)) refused = t;
    }
    if (refused) {
      log.error(`The broker refuses the subscription to ${refused}`);
      this.setHealth({ state: 'error', msg: { code: 'mqtt.noSubscribe', params: { topic: refused } }, since: Date.now() });
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.subscribeAll(), this.tuning.subscribeRetry ?? 30_000);
    } else if (this.health.state !== 'ok') {
      this.setHealth({ state: 'ok', detail: `${s.broker.host}:${s.broker.port}`, since: Date.now() });
    }
  }

  async publish(topic: string, payload: string, retain: boolean): Promise<void> {
    const s = this.sup?.session;
    if (!s) throw new LinkError({ code: 'mqtt.closed' });
    // A lost connection must not leave the caller waiting for an acknowledgement for ever.
    await Promise.race([s.client.publishAsync(topic, payload, { qos: 1, retain }), s.closed.then((e) => { throw e; })]);
  }

  async close(): Promise<void> {
    const s = this.sup?.session;
    if (s && this.cfg) {
      const done = s.client.publishAsync(`${this.cfg.baseTopic}/bridge/status`, 'offline', { qos: 1, retain: true });
      await Promise.race([done, new Promise((r) => setTimeout(r, 1000))]).catch(() => {});
      await Promise.race([s.client.endAsync(), new Promise((r) => setTimeout(r, 500))]).catch(() => {});
    }
    this.sup?.stop();
    this.sup = null;
  }
}

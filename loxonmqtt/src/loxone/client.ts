import { EventEmitter } from 'node:events';
import type { PartHealth } from '../shared/types.ts';
import { errText, hideSecret, logger } from '../util/log.ts';
import { LinkError, Supervisor } from '../util/supervisor.ts';
import { parseAddress, type StateEvent } from './protocol.ts';
import { LoxoneSession, type MiniserverInfo, type SessionOptions, type TokenInfo } from './session.ts';
import { parseStructure, type Structure } from './structure.ts';

const log = logger('loxone');

export interface LoxoneConfig { address: string; user: string; password: string; ignoreCertificate: boolean }

export interface LoxoneTuning {
  askAfter?: number; deadAfter?: number; requestTimeout?: number; attemptTimeout?: number;
  minDelay?: number; maxDelay?: number; loginPause?: number; structurePoll?: number;
}

interface Queued { uuid: string; cmd: string; pulse: boolean; resolve(): void; reject(e: unknown): void }

/** More waiting commands than this means that somebody floods us. */
export const MAX_COMMANDS = 256;
const MAX_COMMAND_LENGTH = 2000;

export interface LoxoneEvents {
  /** Connected and structure known; states follow. */
  up: [structureChanged: boolean];
  down: [];
  health: [PartHealth];
  /** `first` marks the first value of a state after a (re)connect. */
  state: [uuid: string, value: number | string, first: boolean];
}

export class LoxoneClient extends EventEmitter<LoxoneEvents> {
  structure: Structure | null = null;
  info: MiniserverInfo | null = null;
  health: PartHealth = { state: 'unconfigured' };
  weakPassword = false;
  readonly states = new Map<string, number | string>();
  private fresh = new Set<string>();
  private token: TokenInfo | null = null;
  private cfg: LoxoneConfig | null = null;
  private sup: Supervisor<LoxoneSession> | null = null;
  private poll: NodeJS.Timeout | null = null;
  private queue: Queued[] = [];
  private busy = false;
  private readonly clientUuid: string;
  private readonly tuning: LoxoneTuning;
  /** When the connection was last lost and last came back. */
  lostAt = 0;
  upAt = 0;

  constructor(clientUuid: string, tuning: LoxoneTuning = {}) {
    super();
    this.clientUuid = clientUuid;
    this.tuning = tuning;
  }

  get online(): boolean { return this.health.state === 'ok'; }

  private setHealth(h: PartHealth): void {
    this.health = h;
    this.emit('health', h);
  }

  private sessionOptions(cfg: LoxoneConfig): SessionOptions {
    const address = parseAddress(cfg.address);
    if (!address) throw new LinkError({ code: 'lox.badAddress' }, 'stop');
    if (!cfg.user || !cfg.password) throw new LinkError({ code: 'lox.noUser' }, 'stop');
    hideSecret(cfg.password);
    return {
      address, user: cfg.user, password: cfg.password, ignoreCertificate: cfg.ignoreCertificate,
      clientUuid: this.clientUuid, token: null, onToken: () => {},
      ...pick(this.tuning),
    };
  }

  /** Logs in once with other settings and logs out again; the running connection is not touched. */
  async test(cfg: LoxoneConfig): Promise<{ info: MiniserverInfo; structure: Structure }> {
    const o = this.sessionOptions(cfg);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.tuning.attemptTimeout ?? 20_000);
    try {
      const s = await LoxoneSession.open(o, ctl.signal);
      try {
        return { info: s.info, structure: parseStructure(await s.loadFile('data/LoxAPP3.json')) };
      } finally {
        await s.logout();
      }
    } finally {
      clearTimeout(timer);
    }
  }

  configure(cfg: LoxoneConfig | null): void {
    const changed = JSON.stringify(cfg) !== JSON.stringify(this.cfg);
    if (!changed && this.sup) return;
    if (cfg?.address !== this.cfg?.address) { this.structure = null; this.states.clear(); }
    this.cfg = cfg;
    this.token = null;
    this.sup?.stop();
    this.sup = null;
    if (!cfg || !cfg.address) { this.setHealth({ state: 'unconfigured' }); return; }
    this.sup = new Supervisor<LoxoneSession>({
      log,
      open: async (signal) => LoxoneSession.open(
        { ...this.sessionOptions(cfg), token: this.token, onToken: (t) => { this.token = t; if (t) this.weakPassword = t.unsecurePass; } },
        signal,
      ),
      onUp: (s) => this.up(s),
      onDown: () => this.down(),
      onHealth: (h) => { if (h.state !== 'ok') this.setHealth(h); },
      ...(this.tuning.attemptTimeout ? { attemptTimeout: this.tuning.attemptTimeout } : {}),
      ...(this.tuning.minDelay ? { minDelay: this.tuning.minDelay } : {}),
      ...(this.tuning.maxDelay ? { maxDelay: this.tuning.maxDelay } : {}),
      ...(this.tuning.loginPause ? { loginPause: this.tuning.loginPause } : {}),
    });
    this.sup.start();
  }

  retry(): void { this.sup?.restart(); }

  private async up(s: LoxoneSession): Promise<void> {
    this.info = s.info;
    const version = await s.request('jdev/sps/LoxAPPversion3');
    let changed = false;
    if (!this.structure || String(version.value) !== this.structure.lastModified) {
      this.structure = parseStructure(await s.loadFile('data/LoxAPP3.json'));
      changed = true;
      log.info(`Read the program: ${this.structure.controls.length} blocks`);
    }
    this.fresh.clear();
    s.onStates = (events) => this.receive(events);
    this.upAt = Date.now();
    this.setHealth({ state: 'ok', detail: [this.structure.name, s.info.version].filter(Boolean).join(' · '), since: Date.now() });
    this.emit('up', changed);
    const a = await s.request('jdev/sps/enablebinstatusupdate');
    if (a.code !== 200) throw new LinkError({ code: 'lox.answer', params: { code: a.code } });
    this.poll = setInterval(() => {
      s.request('jdev/sps/LoxAPPversion3').then((v) => {
        if (v.code === 200 && String(v.value) !== this.structure?.lastModified) {
          log.info('The program on the Miniserver has changed');
          this.sup?.restart();
        }
      }).catch(() => {});
    }, this.tuning.structurePoll ?? 60_000);
  }

  private down(): void {
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    if (this.upAt > this.lostAt) this.lostAt = Date.now();
    const waiting = this.queue;
    this.queue = [];
    for (const q of waiting) q.reject(new LinkError({ code: 'lox.offline' }));
    this.emit('down');
  }

  private receive(events: StateEvent[]): void {
    for (const [uuid, value] of events) {
      const first = !this.fresh.has(uuid);
      this.fresh.add(uuid);
      this.states.set(uuid, value);
      this.emit('state', uuid, value, first);
    }
  }

  /**
   * Sends a command to a block. Several absolute values for the same block that wait at the same
   * time are reduced to the newest; pulses are always delivered one by one.
   */
  command(uuid: string, cmd: string, pulse = false): Promise<void> {
    if (!this.online) return Promise.reject(new LinkError({ code: 'lox.offline' }));
    if (!cmd || cmd.length > MAX_COMMAND_LENGTH || /[\u0000-\u001f]/.test(cmd)) return Promise.reject(new LinkError({ code: 'cmd.invalid' }));
    return new Promise((resolve, reject) => {
      if (!pulse) {
        const group = commandGroup(cmd);
        const i = this.queue.findIndex((q) => !q.pulse && q.uuid === uuid && commandGroup(q.cmd) === group);
        if (i >= 0) this.queue.splice(i, 1)[0]!.resolve();
      }
      if (this.queue.length >= MAX_COMMANDS) return reject(new LinkError({ code: 'cmd.flood' }));
      this.queue.push({ uuid, cmd, pulse, resolve, reject });
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let q = this.queue.shift(); q; q = this.queue.shift()) {
        const s = this.sup?.session;
        if (!s) { q.reject(new LinkError({ code: 'lox.offline' })); continue; }
        try {
          const path = q.cmd.split('/').map(encodeURIComponent).join('/');
          const a = await s.request(`jdev/sps/io/${q.uuid}/${path}`);
          if (a.code === 200) q.resolve();
          else q.reject(new LinkError({ code: a.code === 403 ? 'cmd.forbidden' : 'cmd.refused', params: { code: a.code } }));
        } catch (e) {
          log.warn(`Command was not delivered: ${errText(e)}`);
          q.reject(e);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  async close(): Promise<void> {
    const s = this.sup?.session;
    if (s) {
      const ok = await s.logout();
      log.info(ok ? 'Logged out from the Miniserver' : 'The Miniserver did not confirm the logout');
    }
    this.sup?.stop();
    this.sup = null;
  }
}

/** "manualPosition/40" and "manualPosition/60" belong together, "on" and "42" as well. */
function commandGroup(cmd: string): string {
  const i = cmd.lastIndexOf('/');
  return i < 0 ? '' : cmd.slice(0, i);
}

function pick(t: LoxoneTuning): Partial<SessionOptions> {
  return {
    ...(t.askAfter ? { askAfter: t.askAfter } : {}),
    ...(t.deadAfter ? { deadAfter: t.deadAfter } : {}),
    ...(t.requestTimeout ? { requestTimeout: t.requestTimeout } : {}),
  };
}

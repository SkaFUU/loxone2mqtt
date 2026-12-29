import type { Msg, PartHealth } from '../shared/types.ts';
import { errText, type Logger } from './log.ts';

/**
 * Why a connection attempt or a running connection ended.
 *  retry:  try again soon (growing pause, at most `maxDelay`)
 *  pause:  the other side wants to be left alone for a while
 *  stop:   only a person can fix it
 */
export class LinkError extends Error {
  readonly msg: Msg;
  readonly kind: 'retry' | 'pause' | 'stop' | 'login';
  readonly pauseMs: number;
  constructor(msg: Msg, kind: 'retry' | 'pause' | 'stop' | 'login' = 'retry', pauseMs = 0) {
    super(msg.code + (msg.params ? ' ' + JSON.stringify(msg.params) : ''));
    this.msg = msg;
    this.kind = kind;
    this.pauseMs = pauseMs;
  }
}

export interface Session {
  /** Resolves or rejects when the running connection ends. */
  readonly closed: Promise<LinkError>;
  /** Ends the connection hard; must not throw and must be safe to call twice. */
  destroy(): void;
}

export interface SupervisorOptions<S extends Session> {
  log: Logger;
  /** Builds one connection. `signal` aborts when the attempt timed out or was replaced. */
  open(signal: AbortSignal): Promise<S>;
  onUp(session: S): void | Promise<void>;
  onDown(): void;
  onHealth(h: PartHealth): void;
  attemptTimeout?: number;
  minDelay?: number;
  maxDelay?: number;
  loginTries?: number;
  loginPause?: number;
}

/**
 * Keeps exactly one connection alive. Used for the Miniserver, the broker and Home Assistant,
 * so that the rules (timeout per attempt, hard close, capped pause, never give up) exist once.
 */
export class Supervisor<S extends Session> {
  private generation = 0;
  private timer: NodeJS.Timeout | null = null;
  private failures = 0;
  private refusals = 0;
  private abort: AbortController | null = null;
  private running = false;
  private upSince = 0;
  private readonly o: Required<SupervisorOptions<S>>;
  session: S | null = null;

  constructor(options: SupervisorOptions<S>) {
    this.o = { attemptTimeout: 20_000, minDelay: 1000, maxDelay: 30_000, loginTries: 3, loginPause: 3_600_000, ...options };
  }

  start(): void {
    this.running = true;
    this.failures = 0;
    this.refusals = 0;
    this.launch();
  }

  /** A person pressed "try again" or changed the settings: forget all pauses. */
  restart(): void { this.start(); }

  stop(): void {
    this.running = false;
    this.teardown();
    this.o.onHealth({ state: 'unconfigured' });
  }

  private teardown(): void {
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.abort?.abort();
    this.abort = null;
    const old = this.session;
    this.session = null;
    if (old) {
      old.destroy();
      this.o.onDown();
    }
  }

  private launch(): void {
    this.teardown();
    if (!this.running) return;
    const gen = this.generation;
    const abort = new AbortController();
    this.abort = abort;
    this.o.onHealth({ state: 'connecting' });
    let timeout: NodeJS.Timeout;
    const timedOut = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        reject(new LinkError({ code: 'conn.timeout' }));
        abort.abort();
      }, this.o.attemptTimeout);
    });
    const opening = this.o.open(abort.signal);
    // If the attempt loses against timeout or restart, its connection must still be closed.
    opening.then((s) => { if (gen !== this.generation || abort.signal.aborted) s.destroy(); }, () => {});
    Promise.race([opening, timedOut]).finally(() => clearTimeout(timeout)).then(
      async (s) => {
        if (gen !== this.generation) return;
        this.session = s;
        s.closed.then((why) => { if (gen === this.generation) this.lost(why); });
        try {
          await this.o.onUp(s);
          if (gen !== this.generation) return;
          this.upSince = Date.now();
          this.refusals = 0;
        } catch (e) {
          if (gen === this.generation) this.lost(e);
        }
      },
      (e) => { if (gen === this.generation) this.lost(e); },
    );
  }

  private lost(why: unknown): void {
    // Only a connection that held for a while resets the growing pause; otherwise a peer that
    // accepts and drops us at once would be called every second.
    if (this.session && this.upSince && Date.now() - this.upSince >= this.o.maxDelay) this.failures = 0;
    this.upSince = 0;
    this.teardown();
    if (!this.running) return;
    const e = why instanceof LinkError ? why : new LinkError({ code: 'conn.failed', params: { reason: errText(why) } });
    let delay = Math.min(this.o.minDelay * 2 ** Math.min(this.failures, 10), this.o.maxDelay);
    this.failures++;
    if (e.kind === 'stop') {
      this.o.log.error(`${e.message}: stopped, needs attention`);
      this.o.onHealth({ state: 'error', msg: e.msg });
      return;
    }
    if (e.kind === 'pause') delay = e.pauseMs;
    if (e.kind === 'login') {
      this.refusals++;
      if (this.refusals >= this.o.loginTries) {
        delay = this.o.loginPause;
        this.refusals = 0;
      } else delay = Math.max(delay, this.o.minDelay * 5);
    }
    this.o.log.warn(`${e.message}: next attempt in ${Math.round(delay / 100) / 10} s`);
    this.o.onHealth({ state: 'error', msg: e.msg, since: Date.now() });
    this.timer = setTimeout(() => this.launch(), delay);
  }
}

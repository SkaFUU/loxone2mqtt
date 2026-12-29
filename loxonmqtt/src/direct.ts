// Keeps one value of a device and one Loxone block equal. Rules:
//  - The real device (Home Assistant's side) decides: at start and after every reconnect Loxone follows it.
//  - A change in Loxone is passed on only if it is neither the first value nor the echo of our own command.
//  - Every command is checked; if the other side does not follow, that is shown instead of repeated for ever.
import type { Msg, PointType } from './shared/types.ts';
import type { V } from './mapping/common.ts';
import { errText, logger } from './util/log.ts';
import { LinkError } from './util/supervisor.ts';

const log = logger('direct');

export interface DirectEnds {
  name: string;
  type: PointType;
  /** Tolerance of the device side when it confirms a value. */
  tol: number;
  /** false: the device reports nothing, commands only. */
  readable: boolean;
  /** Missing: Loxone may only display the value. */
  writeHa?: (v: V) => Promise<void>;
  writeLox: (v: V) => Promise<void>;
  /** The value the block will show for a device value. */
  fit: (v: V) => V;
  changed: () => void;
  timing?: { lox?: number; ha?: number };
}

const near = (a: V | null, b: V | null, tol: number): boolean =>
  a !== null && b !== null && (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= tol : String(a) === String(b));
const same = (a: V | null, b: V | null): boolean => near(a, b, 0.0006);

/** An interrupted connection is reported by the connection itself, and a value that is not possible right now is no fault. */
export const isDeviceFault = (e: unknown): boolean => !(e instanceof LinkError && /offline|closed|cmd\.invalid|unavailable/.test(e.msg.code));

export class DirectPoint {
  problem: Msg | null = null;
  lastToLox = 0;
  lastToHa = 0;
  lastHa: V | null = null;
  lastLox: V | null = null;
  private pendLox: { v: V; timer: NodeJS.Timeout } | null = null;
  /** `until`: when the wait ends, known once the command is delivered. `due`: when all answers must have come, known once the device has reached the value. */
  private pendHa: { v: V; was: V | null; timer: NodeJS.Timeout | null; until: number | null; due: number | null } | null = null;
  private tries = 0;
  /** The block did not take the value after several tries; wait for a new one. */
  private settled = false;
  private writing = false;
  private next: V | null = null;
  /** Commands the device has not answered yet, oldest first. */
  private sent: { v: V; at: number }[] = [];
  private closed = false;
  private readonly o: DirectEnds;

  constructor(o: DirectEnds) { this.o = o; }

  get equal(): boolean | null {
    if (!this.o.readable || this.lastHa === null || this.lastLox === null) return null;
    return near(this.o.fit(this.lastHa), this.lastLox, Math.max(this.o.tol, 0.011));
  }

  private setProblem(m: Msg | null): void {
    if (this.problem?.code === m?.code) return;
    this.problem = m;
    if (m) log.warn(`${this.o.name}: ${m.code}`);
    this.o.changed();
  }

  /** Loxone follows. A command the device has refused stays visible until the device reacts again. */
  private loxFine(): void { if (this.problem?.code === 'item.notAccepted') this.setProblem(null); }

  onHa(v: V | null): void {
    if (v === null || !this.o.readable || this.closed) return;
    const changed = !same(v, this.lastHa);
    this.lastHa = v;
    if (this.pendHa) {
      // The device answers in the order of the commands, so this belongs to the oldest one that fits. Only the
      // answer to the newest one counts; what an older one brought about is already outdated.
      const i = changed || this.sent.length === 1 ? this.sent.findIndex((x) => near(v, x.v, this.o.tol)) : -1;
      if (i < 0) return;
      const newest = this.sent.at(-1)!.at, took = Date.now() - this.sent[i]!.at;
      this.sent.splice(0, i + 1);
      if (this.next !== null) return;
      if (!this.sent.length) { this.clearHa(); this.setProblem(null); return; }
      // Some devices only report where they ended up. If the other answers do not come in about the time this one took,
      // there are none, and the next report is a change at the device.
      if (this.pendHa.due === null && near(v, this.pendHa.v, this.o.tol)) { this.pendHa.due = newest + 2 * took + 500; this.arm(); }
      return;
    }
    if (!changed) return;
    this.settled = false;
    this.tries = 0;
    this.setProblem(null);
    this.push();
  }

  onLox(v: V | null, first: boolean): void {
    if (v === null || this.closed) return;
    const prev = this.lastLox;
    this.lastLox = v;
    if (this.o.type === 'pulse') {
      if (!first && prev !== null && !Number(prev) && Number(v)) this.writeHa(1);
      return;
    }
    if (first || prev === null) { this.settled = false; this.tries = 0; this.push(); return; }
    if (this.pendLox) {
      if (near(v, this.pendLox.v, 0.011)) { this.clearLox(); this.tries = 0; this.loxFine(); }
      return;
    }
    if (same(v, prev)) return;
    if (!this.o.readable) { this.writeHa(v); return; }
    if (this.lastHa === null) return;
    const now = this.pendHa ? this.pendHa.v : this.o.fit(this.lastHa);
    if (same(v, now)) { this.loxFine(); return; }
    if (this.o.writeHa) this.writeHa(v);
    else { this.settled = false; this.tries = 0; this.push(); }
  }

  /** Brings the block to the state of the device. */
  private push(): void {
    if (this.closed || this.o.type === 'pulse' || !this.o.readable || this.lastHa === null || this.lastLox === null) return;
    const t = this.o.fit(this.lastHa);
    if (this.pendLox && same(t, this.pendLox.v)) return;
    if (!this.pendLox && same(t, this.lastLox)) { this.loxFine(); return; }
    if (this.settled) return;
    this.clearLox();
    this.tries++;
    this.lastToLox = Date.now();
    const timer = setTimeout(() => this.loxTimeout(), this.o.timing?.lox ?? 3000);
    this.pendLox = { v: t, timer };
    this.o.writeLox(t).catch((e) => log.debug(`${this.o.name}: ${errText(e)}`));
  }

  private loxTimeout(): void {
    const p = this.pendLox;
    this.clearLox();
    if (!p || near(this.lastLox, p.v, 0.011)) { this.tries = 0; return; }
    if (this.tries < 3) this.push();
    else { this.settled = true; this.setProblem({ code: 'item.notAccepted' }); }
  }

  private writeHa(v: V): void {
    if (!this.o.writeHa) return;
    this.clearHa();
    this.lastToHa = Date.now();
    if (this.o.readable) this.pendHa = { v, was: this.lastHa, timer: null, until: null, due: null };
    this.next = v;
    if (!this.writing) void this.deliver();
  }

  /** One command at a time; of several waiting values only the newest is sent. */
  private async deliver(): Promise<void> {
    this.writing = true;
    try {
      while (this.next !== null && !this.closed) {
        const v = this.next;
        this.next = null;
        const cmd = { v, at: Date.now() };
        if (this.pendHa) this.sent = [...this.sent.slice(-50), cmd];
        try {
          await this.o.writeHa!(v);
          const p = this.pendHa;
          if (p && this.next === null) { p.until = Date.now() + (this.o.timing?.ha ?? 5000); this.arm(); }
          else if (!p) this.setProblem(null);
        } catch (e) {
          log.warn(`${this.o.name}: ${errText(e)}`);
          if (this.next !== null) { this.sent = this.sent.filter((x) => x !== cmd); continue; }
          this.sent = [];
          this.clearHa();
          this.refused(e);
        }
      }
    } finally { this.writing = false; }
  }

  private arm(): void {
    const p = this.pendHa;
    if (!p || p.until === null) return;
    if (p.timer) clearTimeout(p.timer);
    p.timer = setTimeout(() => this.haTimeout(), Math.max(0, Math.min(p.until, p.due ?? Infinity) - Date.now()));
  }

  private haTimeout(): void {
    const p = this.pendHa;
    this.sent = [];
    this.clearHa();
    if (!p) return;
    // It was there already, so there was nothing new to report.
    if (near(this.lastHa, p.v, this.o.tol)) { this.setProblem(null); this.push(); return; }
    // A blind on its way has moved but not arrived yet, or somebody switched the device after it had followed: no error.
    if (p.due !== null || !same(this.lastHa, p.was)) { this.settled = false; this.tries = 0; this.push(); }
    else this.refused();
  }

  private refused(e?: unknown): void {
    this.settled = false;
    this.tries = 0;
    this.push();
    if (isDeviceFault(e)) this.setProblem({ code: 'item.haNotAccepted' });
  }

  private clearLox(): void { if (this.pendLox) clearTimeout(this.pendLox.timer); this.pendLox = null; }
  private clearHa(): void { if (this.pendHa?.timer) clearTimeout(this.pendHa.timer); this.pendHa = null; }

  loxDown(): void { this.clearLox(); this.lastLox = null; this.settled = false; this.tries = 0; }
  haDown(): void { this.sent = []; this.clearHa(); this.next = null; this.lastHa = null; }
  close(): void { this.closed = true; this.clearLox(); this.clearHa(); this.next = null; }
}

// The way over templates: status by UDP to the Miniserver, commands by HTTP from the Miniserver.
import * as dgram from 'node:dgram';
import * as http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { Msg, PointType } from '../shared/types.ts';
import { num, round, type V } from '../mapping/common.ts';
import { isDeviceFault } from '../direct.ts';
import { errText, logger } from '../util/log.ts';

const log = logger('xml');

export interface XmlEnds {
  name: string;
  type: PointType;
  tol: number;
  read?: () => V | null;
  write?: (v: V) => Promise<void>;
  changed: () => void;
}

export interface XmlPoint extends XmlEnds {
  key: string;
  lastSent: number;
  lastCommand: number;
  problem: Msg | null;
  sent: { v: string; t: number }[];
  running: boolean;
  next: V | null;
  /** Presses of a button still to be passed on; each one counts. */
  presses: number;
}

export interface XmlOptions {
  token: () => string;
  udpTarget: () => { host: string; port: number } | null;
  /** Commands may be the start-up values of a Miniserver that has just restarted. */
  trusted: () => boolean;
  onCommand: (key: string) => void;
  resendEvery?: number;
  gap?: number;
}

export class XmlLink {
  httpProblem: Msg | null = null;
  onHealth: () => void = () => {};
  private points = new Map<string, XmlPoint>();
  private queue = new Set<string>();
  private socket: dgram.Socket | null = null;
  private server: http.Server | null = null;
  private port = 0;
  private bindTimer: NodeJS.Timeout | null = null;
  private sendTimer: NodeJS.Timeout | null = null;
  private readonly resend: NodeJS.Timeout;
  private lastUdpError = '';
  private closed = false;
  private readonly o: XmlOptions;

  constructor(o: XmlOptions) {
    this.o = o;
    this.resend = setInterval(() => this.sendAll(), o.resendEvery ?? 300_000);
  }

  get(key: string): XmlPoint | undefined { return this.points.get(key); }

  sync(list: [string, XmlEnds][]): void {
    const old = this.points;
    this.points = new Map(list.map(([key, e]) => {
      const p = old.get(key) ?? { key, lastSent: 0, lastCommand: 0, problem: null, sent: [], running: false, next: null, presses: 0, ...e };
      Object.assign(p, { read: undefined, write: undefined }, e);
      return [key, p];
    }));
    for (const [k] of list) if (!old.has(k)) this.send(k);
  }

  // --- Status to the Miniserver ---------------------------------------------

  /** UDP confirms nothing, therefore everything is repeated from time to time and after each reconnect. */
  sendAll(): void { for (const k of this.points.keys()) this.send(k); }

  send(key: string): void {
    const p = this.points.get(key);
    if (!p?.read || p.type === 'pulse' || p.type === 'text' || this.closed) return;
    this.queue.add(key);
    this.sendTimer ??= setTimeout(() => this.pump(), 0);
  }

  private pump(): void {
    this.sendTimer = null;
    const key = this.queue.values().next().value;
    if (key === undefined || this.closed) return;
    this.queue.delete(key);
    const p = this.points.get(key);
    const to = this.o.udpTarget();
    const v = p?.read?.() ?? null;
    const n = v === null ? null : num(v);
    if (p && to && n !== null) {
      const text = String(p.type === 'digital' ? (n ? 1 : 0) : round(n));
      this.udp().send(`${key}=${text}`, to.port, to.host, (e) => { if (e) this.udpError(e); });
      p.lastSent = Date.now();
      p.sent = [...p.sent.filter((s) => s.t > Date.now() - 500), { v: text, t: p.lastSent }];
    }
    // Paced: a burst of datagrams would be dropped somewhere on the way without a trace.
    if (this.queue.size) this.sendTimer = setTimeout(() => this.pump(), this.o.gap ?? 5);
  }

  private udp(): dgram.Socket {
    if (this.socket) return this.socket;
    const s = dgram.createSocket('udp4');
    s.on('error', (e) => { this.udpError(e); s.close(); if (this.socket === s) this.socket = null; });
    s.unref();
    this.socket = s;
    return s;
  }
  private udpError(e: Error): void {
    const t = errText(e);
    if (t !== this.lastUdpError) log.warn(`Status could not be sent: ${t}`);
    this.lastUdpError = t;
  }

  // --- Commands from the Miniserver -----------------------------------------

  listen(port: number): void {
    if (port === this.port && this.server) return;
    this.port = port;
    this.bind();
  }

  private bind(): void {
    if (this.bindTimer) clearTimeout(this.bindTimer);
    this.server?.close();
    this.server?.closeAllConnections();
    const port = this.port;
    const srv = http.createServer((req, res) => {
      const code = this.handle(req);
      req.resume();
      res.writeHead(code, { 'Content-Type': 'text/plain', 'Content-Length': 0, Connection: 'close' }).end();
    });
    srv.requestTimeout = 10_000;
    srv.headersTimeout = 10_000;
    srv.maxConnections = 100;
    srv.on('error', (e) => {
      if (this.server !== srv || this.closed) return;
      log.error(`Port ${port} for commands from Loxone cannot be opened: ${errText(e)}`);
      this.httpProblem = { code: 'http.portBusy', params: { port } };
      this.onHealth();
      this.bindTimer = setTimeout(() => this.bind(), 10_000);
    });
    srv.listen(port, () => { if (this.httpProblem) { this.httpProblem = null; this.onHealth(); } });
    this.server = srv;
  }

  /** The only thing this port can do: set a released value. Everything else gets the same "not found". */
  private handle(req: http.IncomingMessage): number {
    const m = /^\/c\/([A-Za-z0-9_-]{1,64})\/([a-z0-9]{8})\/([^/?#]{1,32})$/.exec(req.url ?? '');
    if (req.method !== 'GET' || !m || !equal(m[1]!, this.o.token())) return 404;
    const p = this.points.get(m[2]!);
    if (!p?.write) return 404;
    let raw = m[3]!;
    try { raw = decodeURIComponent(raw).trim(); } catch { return 400; }
    const n = /^[-+]?\d+([.,]\d+)?$/.test(raw) ? Number(raw.replace(',', '.')) : NaN;
    if (!Number.isFinite(n)) return 400;
    const first = !p.lastCommand;
    p.lastCommand = Date.now();
    this.o.onCommand(p.key);
    if (first) p.changed();
    return this.command(p, p.type === 'digital' ? (n ? 1 : 0) : round(n));
  }

  private command(p: XmlPoint, v: number): number {
    if (p.type === 'pulse') {
      if (!v) return 200;
      if (!this.o.trusted()) return 503;
      p.presses = Math.min(p.presses + 1, 10);
    } else {
      const now = p.next ?? num(p.read?.() ?? null);
      if (now !== null && Math.abs(Number(now) - v) <= p.tol) return 200;
      if (!this.o.trusted()) {
        log.info(`${p.name}: ignored a command while the Miniserver is (re)starting`);
        this.send(p.key);
        return 503;
      }
      // Loxone reacts to a status that is already outdated: not a wish of a person.
      const i = p.sent.findIndex((s) => Number(s.v) === v && s.t > Date.now() - 500);
      if (i >= 0 && i < p.sent.length - 1) return 200;
    }
    if (p.type !== 'pulse') p.next = v;
    if (!p.running) void this.deliver(p);
    return 200;
  }

  private async deliver(p: XmlPoint): Promise<void> {
    p.running = true;
    try {
      while ((p.next !== null || p.presses > 0) && p.write && !this.closed) {
        const v = p.next ?? 1;
        if (p.next === null) p.presses--;
        try {
          await p.write(v);
          if (p.problem) { p.problem = null; p.changed(); }
        } catch (e) {
          log.warn(`${p.name}: ${errText(e)}`);
          if (isDeviceFault(e)) p.problem = { code: 'item.haNotAccepted' };
          p.changed();
          this.send(p.key); // Loxone shows what is really the case.
        }
        if (p.next === v) p.next = null;
      }
    } finally { p.running = false; }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.resend);
    if (this.bindTimer) clearTimeout(this.bindTimer);
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.socket?.close();
    this.socket = null;
    const s = this.server;
    if (s) { s.closeAllConnections(); await new Promise<void>((r) => s.close(() => r())); }
  }
}

function equal(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

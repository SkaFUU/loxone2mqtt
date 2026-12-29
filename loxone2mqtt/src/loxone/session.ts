// One logged-in websocket connection to the Miniserver.
import { randomBytes } from 'node:crypto';
import * as http from 'node:http';
import * as https from 'node:https';
import type { Socket } from 'node:net';
import WebSocket from 'ws';
import { errText, hideSecret, logger } from '../util/log.ts';
import { LinkError, type Session } from '../util/supervisor.ts';
import {
  aesEncrypt, LOXONE_EPOCH, MAX_MESSAGE, MsgType, parseAnswer, parseHeader, parseTextTable, parseValueTable,
  passwordHash, readPublicKey, tokenHash, wrapSessionKey, type Answer, type Header, type MiniserverAddress, type StateEvent,
} from './protocol.ts';

const log = logger('loxone');

export interface TokenInfo { token: string; validUntil: number; acquiredAt: number; unsecurePass: boolean; hashAlg: string }

export interface SessionOptions {
  address: MiniserverAddress;
  user: string;
  password: string;
  ignoreCertificate: boolean;
  clientUuid: string;
  /** Token of an earlier connection; saves a login with the password. */
  token: TokenInfo | null;
  onToken(token: TokenInfo | null): void;
  /** Silence after which we ask for a sign of life, and after which we give up. */
  askAfter?: number;
  deadAfter?: number;
  requestTimeout?: number;
}

export interface MiniserverInfo { serial: string; version: string; local: boolean }

const PAUSE = { blocked: 3_600_000, slots: 300_000, update: 30_000 };

/** What the Miniserver's close codes and answer codes mean for a person. */
export function explainClose(code: number, reason: string): LinkError {
  if (reason.includes('pwdChangeRequired')) return new LinkError({ code: 'lox.pwdChange' }, 'stop');
  switch (code) {
    case 4003: return new LinkError({ code: 'lox.blocked' }, 'pause', PAUSE.blocked);
    case 4004:
    case 4005: return new LinkError({ code: 'lox.userChanged' });
    case 4006: return new LinkError({ code: 'lox.userDisabled' }, 'stop');
    case 4007: return new LinkError({ code: 'lox.updating' }, 'pause', PAUSE.update);
    case 4008: return new LinkError({ code: 'lox.noSlots' }, 'pause', PAUSE.slots);
    default: return new LinkError({ code: 'lox.closed', params: { code } });
  }
}

export function explainLogin(a: Answer): LinkError {
  if (a.reason === 'pwdChangeRequired') return new LinkError({ code: 'lox.pwdChange' }, 'stop');
  if (a.code >= 460 && a.code <= 467) return new LinkError({ code: 'lox.mfa' }, 'stop');
  switch (a.code) {
    case 401: return new LinkError({ code: 'lox.badLogin' }, 'login');
    case 403: return new LinkError({ code: 'lox.blocked' }, 'pause', PAUSE.blocked);
    case 423: return new LinkError({ code: 'lox.userDisabled' }, 'stop');
    case 503: return new LinkError({ code: 'lox.starting' });
    case 901: return new LinkError({ code: 'lox.noSlots' }, 'pause', PAUSE.slots);
    default: return new LinkError({ code: 'lox.answer', params: { code: a.code } });
  }
}

function get(o: SessionOptions, path: string, signal: AbortSignal): Promise<string> {
  const { host, port, tls } = o.address;
  return new Promise((resolve, reject) => {
    const req = (tls ? https : http).get(
      { host: host.replace(/^\[|\]$/g, ''), port, path: `/${path}`, signal, agent: false, timeout: 8000, ...(tls ? { rejectUnauthorized: !o.ignoreCertificate } : {}) },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => {
          body += d;
          if (body.length > 100_000) req.destroy(new Error('answer too long'));
        });
        res.on('end', () => {
          if (res.statusCode === 200) return resolve(body);
          if (res.statusCode === 503) return reject(new LinkError({ code: 'lox.starting' }));
          if (res.statusCode === 901) return reject(new LinkError({ code: 'lox.noSlots' }, 'pause', PAUSE.slots));
          reject(new LinkError({ code: 'lox.notMiniserver' }));
        });
        res.on('error', reject);
      });
    req.on('timeout', () => req.destroy(new LinkError({ code: 'conn.timeout' })));
    req.on('error', reject);
  });
}

export async function readInfo(o: SessionOptions, signal: AbortSignal): Promise<MiniserverInfo> {
  let body: string;
  try {
    body = await get(o, 'jdev/cfg/api', signal);
  } catch (e) {
    if (e instanceof LinkError) throw e;
    const code = (e as { code?: string }).code ?? '';
    if (/CERT|SIGNED|ALTNAME|TLS/i.test(code)) throw new LinkError({ code: 'lox.certificate' });
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') throw new LinkError({ code: 'lox.unknownName', params: { host: o.address.host } });
    throw new LinkError({ code: 'lox.unreachable', params: { host: o.address.host } });
  }
  const a = parseAnswer(body);
  // The value is JSON written with single quotes.
  const text = typeof a?.value === 'string' ? a.value : '';
  const serial = /'snr'\s*:\s*'([^']+)'/.exec(text)?.[1];
  if (!serial) throw new LinkError({ code: 'lox.notMiniserver' });
  if (/'hasEventSlots'\s*:\s*false/.test(text)) throw new LinkError({ code: 'lox.noSlots' }, 'pause', PAUSE.slots);
  return { serial, version: /'version'\s*:\s*'([^']+)'/.exec(text)?.[1] ?? '', local: !/'local'\s*:\s*false/.test(text) };
}

interface Pending {
  cmd: string;
  label: string;
  file: boolean;
  resolve(a: string): void;
  reject(e: unknown): void;
  timeout: number;
}

export class LoxoneSession implements Session {
  readonly closed: Promise<LinkError>;
  info: MiniserverInfo = { serial: '', version: '', local: true };
  onStates: (events: StateEvent[]) => void = () => {};
  private readonly ws: WebSocket;
  private readonly o: SessionOptions;
  private finish!: (e: LinkError) => void;
  private done = false;
  private header: Header | null = null;
  private lastSign = Date.now();
  private watch: NodeJS.Timeout | null = null;
  private refresh: NodeJS.Timeout | null = null;
  private queue: Pending[] = [];
  private current: { p: Pending; timer: NodeJS.Timeout } | null = null;
  private aes: { key: Buffer; iv: Buffer; salt: string; uses: number } | null = null;
  private socket: Socket | null = null;

  private constructor(ws: WebSocket, o: SessionOptions) {
    this.ws = ws;
    this.o = o;
    this.closed = new Promise((r) => { this.finish = r; });
  }

  static async open(o: SessionOptions, signal: AbortSignal): Promise<LoxoneSession> {
    const info = await readInfo(o, signal);
    const keyAnswer = parseAnswer(await get(o, 'jdev/sys/getPublicKey', signal));
    if (!keyAnswer || keyAnswer.code !== 200) throw new LinkError({ code: 'lox.answer', params: { code: keyAnswer?.code ?? 0 } });
    const { host, port, tls } = o.address;
    const ws = new WebSocket(`${tls ? 'wss' : 'ws'}://${host}:${port}/ws/rfc6455`, 'remotecontrol', {
      handshakeTimeout: 10_000,
      maxPayload: MAX_MESSAGE,
      perMessageDeflate: false,
      ...(tls ? { rejectUnauthorized: !o.ignoreCertificate } : {}),
    });
    const s = new LoxoneSession(ws, o);
    s.info = info;
    const onAbort = () => s.end(new LinkError({ code: 'conn.timeout' }));
    signal.addEventListener('abort', onAbort, { once: true });
    s.listen();
    try {
      await Promise.race([
        new Promise<void>((ok) => ws.once('open', () => ok())),
        s.closed.then((e) => { throw e; }),
      ]);
      await s.login(readPublicKey(String(keyAnswer.value)));
      return s;
    } catch (e) {
      s.end(e instanceof LinkError ? e : new LinkError({ code: 'conn.failed', params: { reason: errText(e) } }));
      // A close code explains more than the request that failed because of it.
      const closed = await s.closed;
      throw e instanceof LinkError && e.kind !== 'retry' ? e : closed;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  private listen(): void {
    const ws = this.ws;
    ws.on('upgrade', (res) => { this.socket = res.socket; });
    // Counts every byte, so that a large message on a slow line is not mistaken for silence.
    // Not before 'open': an earlier listener would swallow what came along with the handshake.
    ws.on('open', () => { this.socket?.on('data', () => { this.lastSign = Date.now(); }); });
    ws.on('message', (data, isBinary) => {
      this.lastSign = Date.now();
      try { this.receive(data as Buffer, isBinary); } catch (e) {
        // One unreadable message is no reason to lose the connection.
        log.warn(`Skipped an unreadable message: ${errText(e)}`);
        this.header = null;
      }
    });
    ws.on('close', (code, reason) => this.end(explainClose(code, reason.toString('utf8'))));
    ws.on('error', (e) => this.end(new LinkError({ code: 'conn.failed', params: { reason: errText(e) } })));
    const askAfter = this.o.askAfter ?? 4000;
    const deadAfter = this.o.deadAfter ?? 12_000;
    this.watch = setInterval(() => {
      const silent = Date.now() - this.lastSign;
      if (silent >= deadAfter) this.end(new LinkError({ code: 'lox.silent' }));
      else if (silent >= askAfter && ws.readyState === WebSocket.OPEN) ws.send('keepalive', () => {});
    }, Math.max(20, Math.min(1000, askAfter / 2)));
  }

  private receive(data: Buffer, isBinary: boolean): void {
    if (isBinary && data.length === 8 && !(this.header && this.header.length === 8)) {
      const h = parseHeader(data);
      if (h) {
        if (h.length > MAX_MESSAGE) return this.end(new LinkError({ code: 'lox.tooLarge' }));
        if (h.type === MsgType.outOfService) return this.end(new LinkError({ code: 'lox.starting' }));
        this.header = h.type === MsgType.keepalive || h.estimated ? null : h;
        return;
      }
    }
    const h = this.header;
    this.header = null;
    if (!h) {
      // Without a header only an answer in text form makes sense.
      if (!isBinary) this.answer(data.toString('utf8'));
      return;
    }
    if (h.length !== data.length) throw new Error(`message has ${data.length} bytes, announced were ${h.length}`);
    switch (h.type) {
      case MsgType.text:
      case MsgType.binary: this.answer(data.toString('utf8')); break;
      case MsgType.values: this.onStates(parseValueTable(data)); break;
      case MsgType.texts: this.onStates(parseTextTable(data)); break;
      default: break; // daytimer and weather tables are not used
    }
  }

  private answer(text: string): void {
    const cur = this.current;
    if (!cur) return;
    if (cur.p.file) {
      // The structure file is a plain document; an LL answer here is an error message.
      const a = text.length < 2000 ? parseAnswer(text) : null;
      if (a && a.code !== 200) {
        this.next();
        cur.p.reject(new LinkError({ code: 'lox.answer', params: { code: a.code } }));
        return;
      }
    }
    this.next();
    cur.p.resolve(text);
  }

  private next(): void {
    if (this.current) clearTimeout(this.current.timer);
    this.current = null;
    const p = this.queue.shift();
    if (!p || this.done) return;
    const timer = setTimeout(() => {
      // A late answer would be taken for the answer to the next request, so start afresh.
      this.end(new LinkError({ code: 'lox.noAnswer', params: { what: p.label } }));
    }, p.timeout);
    this.current = { p, timer };
    // A failed send is always followed by 'close', and only that one knows the reason.
    this.ws.send(p.cmd, () => {});
  }

  private send(cmd: string, label: string, file = false, timeout = this.o.requestTimeout ?? 10_000): Promise<string> {
    if (this.done) return Promise.reject(new LinkError({ code: 'lox.offline' }));
    return new Promise((resolve, reject) => {
      this.queue.push({ cmd, label, file, resolve, reject, timeout });
      if (!this.current) this.next();
    });
  }

  async request(cmd: string, encrypted = false, label = cmd.split('/').slice(0, 3).join('/')): Promise<Answer> {
    let wire = cmd;
    if (encrypted && this.aes) {
      const a = this.aes;
      let inner = `salt/${a.salt}/${cmd}`;
      if (a.uses++ > 20) {
        const nextSalt = randomBytes(8).toString('hex');
        inner = `nextSalt/${a.salt}/${nextSalt}/${cmd}`;
        a.salt = nextSalt;
        a.uses = 0;
      }
      wire = `jdev/sys/enc/${encodeURIComponent(aesEncrypt(inner, a.key, a.iv))}`;
    }
    // A login with a code by e-mail can take up to 15 seconds to answer.
    const text = await this.send(wire, label, false, cmd.includes('/getjwt/') ? 16_000 : undefined);
    const a = parseAnswer(text);
    if (!a) throw new Error(`unreadable answer to ${label}`);
    return a;
  }

  loadFile(name: string): Promise<string> { return this.send(name, name, true, 60_000); }

  // --- Login ---------------------------------------------------------------

  private async login(pub: ReturnType<typeof readPublicKey>): Promise<void> {
    const key = randomBytes(32);
    const iv = randomBytes(16);
    const kx = await this.request(`jdev/sys/keyexchange/${wrapSessionKey(pub, key, iv)}`, false, 'keyexchange');
    if (kx.code !== 200) throw explainLogin(kx.code === 401 ? { ...kx, code: 0 } : kx);
    this.aes = { key, iv, salt: randomBytes(8).toString('hex'), uses: 0 };

    const old = this.o.token;
    if (old) {
      const h = tokenHash(old.token, await this.key(), old.hashAlg);
      const a = await this.request(`authwithtoken/${h}/${encodeURIComponent(this.o.user)}`, true, 'authwithtoken');
      if (a.code === 200) { this.scheduleRefresh(old); return; }
      this.o.onToken(null);
      if (a.code !== 401 && a.code !== 478 && a.code !== 400) throw explainLogin(a);
      if (a.reason) throw explainLogin(a);
      log.info('The saved login is no longer valid, logging in with the password');
      // The Miniserver closes the connection after a refusal; the next attempt uses the password.
      throw new LinkError({ code: 'lox.tokenExpired' });
    }

    const user = encodeURIComponent(this.o.user);
    const k = await this.request(`jdev/sys/getkey2/${user}`, false, 'getkey2');
    if (k.code !== 200) throw explainLogin(k);
    const v = k.value as { key?: string; salt?: string; hashAlg?: string };
    const hash = passwordHash(this.o.user, this.o.password, String(v.key), String(v.salt), v.hashAlg);
    const a = await this.request(`jdev/sys/getjwt/${hash}/${user}/4/${this.o.clientUuid}/loxone2mqtt`, true, 'getjwt');
    if (a.code !== 200) throw explainLogin(a);
    this.acceptToken(a, v.hashAlg ?? 'SHA1');
  }

  private acceptToken(a: Answer, hashAlg: string): void {
    const v = a.value as { token?: string; validUntil?: number; unsecurePass?: boolean };
    if (!v?.token) throw new LinkError({ code: 'lox.answer', params: { code: a.code } });
    hideSecret(v.token);
    const t: TokenInfo = { token: v.token, validUntil: Number(v.validUntil) || 0, acquiredAt: Date.now(), unsecurePass: v.unsecurePass === true, hashAlg };
    this.o.token = t;
    this.o.onToken(t);
    this.scheduleRefresh(t);
  }

  private async key(): Promise<string> {
    const a = await this.request('jdev/sys/getkey', false, 'getkey');
    if (a.code !== 200) throw explainLogin(a);
    return String(a.value);
  }

  private scheduleRefresh(t: TokenInfo): void {
    if (this.refresh) clearTimeout(this.refresh);
    // Renew at half time. If the clock of the Miniserver is wrong, a day is a safe guess.
    const life = (t.validUntil + LOXONE_EPOCH) * 1000 - t.acquiredAt;
    const half = life > 0 ? life / 2 : 86_400_000;
    const wait = Math.min(Math.max(t.acquiredAt + half - Date.now(), 1000), 86_400_000);
    this.refresh = setTimeout(() => {
      this.renewing = this.renew().catch((e) => log.warn(`Could not renew the login: ${errText(e)}`));
    }, wait);
  }

  private renewing: Promise<void> | null = null;

  private async renew(): Promise<void> {
    const t = this.o.token;
    if (!t || this.done) return;
    const a = await this.request(`jdev/sys/refreshjwt/${tokenHash(t.token, await this.key(), t.hashAlg)}/${encodeURIComponent(this.o.user)}`, true, 'refreshjwt');
    if (a.code === 200) {
      this.acceptToken(a, t.hashAlg);
      log.info('Login renewed');
      return;
    }
    this.o.token = null;
    this.o.onToken(null);
    this.end(new LinkError({ code: 'lox.tokenExpired' }));
  }

  /** Clean goodbye: the token must not stay valid on the Miniserver. */
  async logout(limitMs = 2000): Promise<boolean> {
    if (!this.o.token || this.done) { this.destroy(); return false; }
    if (this.refresh) clearTimeout(this.refresh);
    const kill = (async () => {
      // A renewal under way replaces the token; the new one has to go.
      await this.renewing;
      const t = this.o.token;
      if (!t) return false;
      const a = await this.request(`jdev/sys/killtoken/${tokenHash(t.token, await this.key(), t.hashAlg)}/${encodeURIComponent(this.o.user)}`, true, 'killtoken');
      return a.code === 200 || a.code === 401;
    })().catch(() => false);
    let timer: NodeJS.Timeout;
    const ok = await Promise.race([kill, new Promise<boolean>((r) => { timer = setTimeout(() => r(false), limitMs); })]);
    clearTimeout(timer!);
    this.o.onToken(null);
    this.destroy();
    return ok;
  }

  // --- End -----------------------------------------------------------------

  private end(why: LinkError): void {
    if (this.done) return;
    this.done = true;
    if (this.watch) clearInterval(this.watch);
    if (this.refresh) clearTimeout(this.refresh);
    const waiting = this.current ? [this.current.p, ...this.queue] : this.queue;
    if (this.current) clearTimeout(this.current.timer);
    this.current = null;
    this.queue = [];
    this.finish(why);
    for (const p of waiting) p.reject(why);
    // Hard close: a half-open socket would keep one of the few slots of the Miniserver.
    try { this.ws.terminate(); } catch { /* not connected yet */ }
    this.socket?.destroy();
  }

  destroy(): void { this.end(new LinkError({ code: 'lox.offline' })); }
}

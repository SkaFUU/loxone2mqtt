// Serves the web UI and its interface. All URLs are relative, so it works behind Home Assistant's Ingress.
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type { LiveMessage } from './shared/types.ts';
import { Actions, errorMsg } from './actions.ts';
import type { Bridge } from './app.ts';
import { errText, logger } from './util/log.ts';

const log = logger('web');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const MAX_BODY = 8 * 1024 * 1024;
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache',
};

export interface WebOptions {
  bridge: Bridge;
  port: number;
  uiDir: string;
  /** Plain Docker only; inside Home Assistant the Ingress takes care of the login. */
  password?: string;
  /** Addresses that may use the UI at all; Home Assistant's Ingress in the app. */
  allow?: string[];
}

const hash = (s: string) => createHash('sha256').update(s).digest();

export class Web {
  readonly server: http.Server;
  readonly actions: Actions;
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  private readonly beat: NodeJS.Timeout;
  private readonly o: WebOptions;
  private readonly files = new Map<string, Buffer>();

  constructor(o: WebOptions) {
    this.o = o;
    this.actions = new Actions(o.bridge);
    try { for (const f of fs.readdirSync(o.uiDir)) this.files.set(f, fs.readFileSync(path.join(o.uiDir, f))); } catch (e) { log.error(`The web UI is missing: ${errText(e)}`); }
    this.server = http.createServer((req, res) => {
      this.serve(req, res).catch((e) => {
        log.warn(`Request failed: ${errText(e)}`);
        if (!res.headersSent) res.writeHead(500, HEADERS);
        res.end();
      });
    });
    this.server.requestTimeout = 60_000;
    this.server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => socket.destroy());
      const ok = this.allowed(req) && this.loggedIn(req) && this.pathOf(req) === '/api/live' && this.sameOrigin(req);
      if (!ok) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.connected(ws));
    });
    o.bridge.on('live', this.send);
    // Keeps the way through proxies open and lets the browser notice a dead connection.
    this.beat = setInterval(() => { for (const c of this.wss.clients) if (c.readyState === c.OPEN) c.send(''); }, 15_000);
  }

  listen(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.o.port, () => {
        this.server.off('error', reject);
        this.server.on('error', (e) => log.error(errText(e)));
        resolve((this.server.address() as { port: number }).port);
      });
    });
  }

  private readonly send = (m: LiveMessage): void => {
    if (!this.wss.clients.size) return;
    const text = JSON.stringify(m);
    for (const c of this.wss.clients) {
      if (c.readyState !== c.OPEN) continue;
      // A browser that does not keep up reconnects and gets a fresh copy.
      if (c.bufferedAmount > 20 * 1024 * 1024) c.terminate(); else c.send(text);
    }
  };

  private connected(ws: WebSocket): void {
    ws.on('error', () => ws.terminate());
    const { bridge } = this.o;
    bridge.flush();
    ws.send(JSON.stringify({ t: 'snapshot', data: { meta: bridge.meta(), items: [...bridge.items.values()] } } satisfies LiveMessage));
  }

  private pathOf(req: http.IncomingMessage): string {
    try { return decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname).replace(/\/{2,}/g, '/'); } catch { return ''; }
  }
  private allowed(req: http.IncomingMessage): boolean {
    const from = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    return !this.o.allow || this.o.allow.includes(from);
  }
  private loggedIn(req: http.IncomingMessage): boolean {
    if (!this.o.password) return true;
    const m = /^Basic (.+)$/i.exec(req.headers.authorization ?? '');
    const given = m ? Buffer.from(m[1]!, 'base64').toString('utf8') : '';
    return !!m && timingSafeEqual(hash(given.slice(given.indexOf(':') + 1)), hash(this.o.password));
  }
  /** Another web page in the same browser must not listen in. */
  private sameOrigin(req: http.IncomingMessage): boolean {
    if (this.o.allow || !req.headers.origin) return true;
    try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
  }

  private async serve(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const p = this.pathOf(req);
    const end = (code: number, body: string | Buffer = '', more: http.OutgoingHttpHeaders = {}) => { req.resume(); res.writeHead(code, { ...HEADERS, ...more }).end(body); };
    if (p === '/healthz') return end(200, 'ok');
    if (!this.allowed(req)) return end(403);
    if (!this.loggedIn(req)) return end(401, '', { 'WWW-Authenticate': 'Basic realm="Loxone2MQTT", charset="UTF-8"' });
    if (req.method === 'POST' && p.startsWith('/api/')) return this.api(req, p.slice(5), end);
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(405);
    const x = /^\/api\/export\/([a-z0-9]{8})\/([\w.-]+)$/.exec(p);
    if (x) {
      const body = this.actions.file(x[1]!, x[2]!);
      return body === null ? end(404) : end(200, body, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${x[2]}"`, 'Cache-Control': 'no-store' });
    }
    const name = p === '/' || p === '' ? 'index.html' : p.slice(1);
    const f = this.files.get(name);
    if (!f) return end(404);
    if (name === 'index.html') this.o.bridge.noteUiHost((req.headers.host ?? '').replace(/:\d+$/, ''));
    end(200, f, { 'Content-Type': TYPES[path.extname(name)] ?? 'application/octet-stream' });
  }

  private async api(req: http.IncomingMessage, action: string, end: (code: number, body?: string, h?: http.OutgoingHttpHeaders) => void): Promise<void> {
    // Browsers send this header to other origins only after asking, and we never agree.
    if (req.headers['x-l2m'] !== '1') return end(403);
    const json = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    const parts: Buffer[] = [];
    let size = 0;
    for await (const c of req as AsyncIterable<Buffer>) {
      size += c.length;
      if (size > MAX_BODY) return end(413, '', { Connection: 'close' });
      parts.push(c);
    }
    let body: unknown;
    try { body = size ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}; } catch { return end(400); }
    const lang = /^\s*de\b/i.test(req.headers['accept-language'] ?? '') ? 'de' : 'en';
    try {
      const data = await this.actions.run(action, body, { lang });
      end(200, JSON.stringify({ ok: true, data }), json);
    } catch (e) {
      end(200, JSON.stringify({ ok: false, error: errorMsg(this.o.bridge, e) }), json);
    }
  }

  async close(): Promise<void> {
    clearInterval(this.beat);
    this.o.bridge.off('live', this.send);
    for (const c of this.wss.clients) c.terminate();
    this.server.closeAllConnections();
    await new Promise<void>((r) => { this.server.close(() => r()); });
  }
}

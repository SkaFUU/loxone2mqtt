// A simulated Miniserver: real login handshake, real encryption, binary state tables, and a
// small "program" that reacts to commands. It never talks to anything but the tests.
import { createDecipheriv, createHash, createHmac, generateKeyPairSync, privateDecrypt, constants, randomBytes } from 'node:crypto';
import * as dgram from 'node:dgram';
import * as http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { buildHeader, buildTextTable, buildValueTable, LOXONE_EPOCH } from '../../src/loxone/protocol.ts';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

export interface SimControl {
  uuid: string; name: string; type: string; room?: string; cat?: string;
  details?: Record<string, unknown>; states?: Record<string, number | string>;
  subs?: SimControl[]; secured?: boolean; restrictions?: number;
}

export interface SimFaults {
  /** Accept the TCP connection but never answer. */
  hang?: boolean;
  /** Stop sending anything, connection stays open. */
  silent?: boolean;
  /** Close code sent right after the websocket opened. */
  closeOnOpen?: number;
  /** Answer code for getjwt instead of a token. */
  loginCode?: number;
  loginReason?: string;
  /** HTTP status for every request, e.g. 503 while booting. */
  httpStatus?: number;
}

interface Client { ws: WebSocket; aes?: { key: Buffer; iv: Buffer }; salt?: string; key?: string; authed: boolean; updates: boolean }

/** Virtual UDP input and virtual output, created from an imported XML template. */
export interface SimUdpInput { title: string; check: string; analog: boolean; value: number | null; hits: number }
export interface SimHttpOutput { title: string; address: string; on: string; off: string; analog: boolean }

export class SimMiniserver {
  port = 0;
  udpPort = 0;
  user = 'bridge';
  password = 'geheim-ÄÖ#1';
  serial = '504F94000001';
  name = 'Musterhaus';
  tokenLife = 28 * 86400;
  controls: SimControl[] = [];
  rooms: Record<string, string> = {};
  cats: Record<string, string> = {};
  lastModified = '2026-12-01 10:00:00';
  faults: SimFaults = {};
  /** Everything that arrived via jdev/sps/io, as "uuid/command". */
  received: string[] = [];
  logins = 0;
  tokenLogins = 0;
  killed: string[] = [];
  tokens = new Set<string>();
  wsOpened = 0;
  udpInputs: SimUdpInput[] = [];
  httpOutputs: SimHttpOutput[] = [];
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private udp: dgram.Socket | null = null;
  private sockets = new Set<Socket>();
  private clients = new Set<Client>();

  get openConnections(): number { return this.clients.size; }

  async start(port = this.port): Promise<void> {
    const server = http.createServer((req, res) => {
      if (this.faults.hang) return;
      if (this.faults.httpStatus) { res.writeHead(this.faults.httpStatus).end(); return; }
      const path = decodeURIComponent((req.url ?? '').slice(1));
      const ll = (value: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ LL: { control: path.replace(/^j/, ''), value, Code: '200' } }));
      if (path === 'jdev/cfg/api') return ll(`{'snr': '50:4F:94:00:00:01', 'version':'17.3.11.27', 'hasEventSlots':true, 'local':true}`);
      if (path === 'jdev/sys/getPublicKey') return ll(`-----BEGIN CERTIFICATE-----${publicPem}-----END CERTIFICATE-----`);
      res.writeHead(404).end();
    });
    server.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
    const wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
      if (this.faults.hang) return;
      if (this.faults.httpStatus) { socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws));
    });
    await new Promise<void>((r, j) => { server.once('error', j); server.listen(port, '127.0.0.1', r); });
    this.server = server;
    this.wss = wss;
    this.port = (server.address() as AddressInfo).port;
    const udp = dgram.createSocket('udp4');
    udp.on('message', (m) => this.onUdp(m.toString('utf8')));
    await new Promise<void>((r) => udp.bind(this.udpPort, '127.0.0.1', r));
    this.udp = udp;
    this.udpPort = udp.address().port;
  }

  /** Power cut: everything is gone at once. */
  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.clients.clear();
    for (const s of this.sockets) s.destroy();
    this.wss?.close();
    this.udp?.close();
    this.udp = null;
    if (server) await new Promise<void>((r) => server.close(() => r()));
  }

  dropAll(code?: number, reason = ''): void {
    for (const c of [...this.clients]) { if (code) c.ws.close(code, reason); else c.ws.terminate(); }
  }

  private accept(ws: WebSocket): void {
    this.wsOpened++;
    const c: Client = { ws, authed: false, updates: false };
    this.clients.add(c);
    ws.on('close', () => this.clients.delete(c));
    ws.on('error', () => {});
    if (this.faults.closeOnOpen) { ws.close(this.faults.closeOnOpen); return; }
    ws.on('message', (d) => { if (!this.faults.silent) this.handle(c, d.toString()); });
  }

  private text(c: Client, body: string): void {
    const b = Buffer.from(body, 'utf8');
    c.ws.send(buildHeader(0, b.length));
    c.ws.send(body);
  }

  private reply(c: Client, control: string, value: unknown, code = 200, reason?: string): void {
    this.text(c, JSON.stringify({ LL: { control: control.replace(/^j/, ''), value, code: String(code), ...(reason ? { reason } : {}) } }));
  }

  private handle(c: Client, raw: string): void {
    if (raw === 'keepalive') { c.ws.send(buildHeader(6, 0)); return; }
    let cmd = raw;
    let encrypted = false;
    if (cmd.startsWith('jdev/sys/keyexchange/')) {
      const clear = privateDecrypt({ key: keys.privateKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(cmd.slice(21), 'base64')).toString();
      const [k, iv] = clear.split(':') as [string, string];
      c.aes = { key: Buffer.from(k, 'hex'), iv: Buffer.from(iv, 'hex') };
      return this.reply(c, 'jdev/sys/keyexchange', 'ok');
    }
    if (cmd.startsWith('jdev/sys/enc/')) {
      if (!c.aes) return this.reply(c, cmd, '', 400);
      const d = createDecipheriv('aes-256-cbc', c.aes.key, c.aes.iv).setAutoPadding(false);
      const plain = Buffer.concat([d.update(Buffer.from(decodeURIComponent(cmd.slice(13)), 'base64')), d.final()]).toString('utf8').split('\0')[0]!;
      const parts = plain.split('/');
      if (parts[0] === 'salt') { c.salt = parts[1]; cmd = parts.slice(2).join('/'); }
      else if (parts[0] === 'nextSalt' && parts[1] === c.salt) { c.salt = parts[2]; cmd = parts.slice(3).join('/'); }
      else return this.reply(c, cmd, '', 401);
      encrypted = true;
    }
    this.execute(c, cmd, encrypted);
  }

  private hash(value: string, key: string): string {
    return createHmac('sha256', Buffer.from(key, 'hex')).update(value).digest('hex');
  }

  private findToken(c: Client, hash: string): string | undefined {
    const k = c.key;
    c.key = undefined;
    return k ? [...this.tokens].find((t) => this.hash(t, k) === hash) : undefined;
  }

  private refuse(c: Client, cmd: string, code: number, reason?: string, value: unknown = ''): void {
    this.reply(c, cmd, value, code, reason);
    c.ws.close();
  }

  private execute(c: Client, cmd: string, encrypted: boolean): void {
    const p = cmd.split('/');
    if (p[1] === 'sys' && (p[2] === 'getkey' || p[2] === 'getkey2')) {
      c.key = randomBytes(20).toString('hex');
      return this.reply(c, cmd, p[2] === 'getkey' ? c.key : { key: c.key, salt: 'a1b2c3', hashAlg: 'SHA256' });
    }
    const newToken = () => {
      const token = `jwt.${randomBytes(12).toString('hex')}`;
      this.tokens.add(token);
      return { token, validUntil: Math.round(Date.now() / 1000 - LOXONE_EPOCH + this.tokenLife), tokenRights: 1668, unsecurePass: false, key: randomBytes(8).toString('hex') };
    };
    if (p[2] === 'getjwt') {
      if (!encrypted) return this.reply(c, cmd, '', 400);
      this.logins++;
      if (this.faults.loginCode) return this.refuse(c, cmd, this.faults.loginCode, this.faults.loginReason, { otp: { mail: 'sent', to: 'a***@example.com', length: 6 } });
      const pw = createHash('sha256').update(`${this.password}:a1b2c3`).digest('hex').toUpperCase();
      const ok = c.key && this.hash(`${this.user}:${pw}`, c.key) === p[3] && decodeURIComponent(p[4]!) === this.user;
      c.key = undefined;
      if (!ok) return this.refuse(c, cmd, 401);
      c.authed = true;
      return this.reply(c, cmd, newToken());
    }
    if (p[0] === 'authwithtoken') {
      if (!this.findToken(c, p[1]!)) return this.refuse(c, cmd, 401);
      this.tokenLogins++;
      c.authed = true;
      return this.reply(c, cmd, { validUntil: 1, tokenRights: 1668 });
    }
    if (!c.authed) return this.refuse(c, cmd, 400);
    if (p[2] === 'refreshjwt') {
      const t = this.findToken(c, p[3]!);
      if (!t) return this.reply(c, cmd, '', 401);
      this.tokens.delete(t);
      return this.reply(c, cmd, newToken());
    }
    if (p[2] === 'killtoken') {
      const t = this.findToken(c, p[3]!);
      if (!t) return this.reply(c, cmd, '', 401);
      this.tokens.delete(t);
      this.killed.push(t);
      return this.reply(c, cmd, '');
    }
    if (cmd === 'jdev/sps/LoxAPPversion3') return this.reply(c, cmd, this.lastModified);
    if (cmd === 'data/LoxAPP3.json') return this.text(c, JSON.stringify(this.structure()));
    if (cmd === 'jdev/sps/enablebinstatusupdate') {
      this.reply(c, cmd, '1');
      c.updates = true;
      const all: [string, number | string][] = [];
      for (const x of this.flat()) for (const [n, v] of Object.entries(x.states ?? {})) all.push([this.stateUuid(x, n), v]);
      this.sendStates([c], all);
      return;
    }
    if (cmd.startsWith('jdev/sps/io/')) return this.io(c, cmd, p);
    this.reply(c, cmd, '', 404);
  }

  private io(c: Client, cmd: string, p: string[]): void {
    // Sub-controls have a slash in their UUID.
    const x = this.flat().filter((k) => cmd.startsWith(`jdev/sps/io/${k.uuid}/`)).sort((a, b) => b.uuid.length - a.uuid.length)[0];
    if (!x) return this.reply(c, cmd, '', 404);
    if (x.secured) return this.reply(c, cmd, '', 403);
    const command = decodeURIComponent(cmd.slice(12 + x.uuid.length + 1));
    this.received.push(`${x.uuid}/${command}`);
    this.reply(c, `jdev/sps/io/${p[3]}`, '1');
    this.apply(x, command);
  }

  /** The behaviour of the blocks, as described in Loxone's structure file document. */
  apply(x: SimControl, cmd: string): void {
    const s = x.states ?? {};
    const [verb, arg] = cmd.split('/') as [string, string | undefined];
    const num = Number(verb);
    switch (x.type) {
      case 'Switch':
        if (verb === 'on') this.set(x, 'active', 1);
        if (verb === 'off') this.set(x, 'active', 0);
        break;
      case 'Pushbutton':
        if (verb === 'pulse' || verb === 'on') this.set(x, 'active', 1);
        if (verb === 'pulse' || verb === 'off') setTimeout(() => this.set(x, 'active', 0), 20);
        break;
      case 'Dimmer':
      case 'EIBDimmer':
        if (verb === 'on') this.set(x, 'position', 100);
        else if (verb === 'off') this.set(x, 'position', 0);
        else if (Number.isFinite(num)) this.set(x, 'position', num);
        break;
      case 'Slider':
      case 'UpDownAnalog':
      case 'LeftRightAnalog':
      case 'ValueSelector':
        if (Number.isFinite(num)) this.set(x, 'value', num);
        break;
      case 'TextInput': this.set(x, 'text', cmd); break;
      case 'Radio': this.set(x, 'activeOutput', verb === 'reset' ? 0 : num); break;
      case 'ColorPickerV2': this.set(x, 'color', cmd); break;
      case 'LightControllerV2':
        if (verb === 'changeTo') this.set(x, 'activeMoods', JSON.stringify([Number(arg)]));
        break;
      case 'Jalousie':
        if (verb === 'FullDown') this.set(x, 'position', 1);
        if (verb === 'FullUp') this.set(x, 'position', 0);
        if (verb === 'manualPosition') this.set(x, 'position', Number(arg) / 100);
        if (verb === 'manualLamelle') this.set(x, 'shadePosition', Number(arg) / 100);
        break;
      case 'Gate':
        if (verb === 'open') this.set(x, 'position', 1);
        if (verb === 'close') this.set(x, 'position', 0);
        break;
      case 'IRoomControllerV2':
        if (verb === 'setManualTemperature' || verb === 'setComfortTemperature') this.set(x, 'tempTarget', Number(arg));
        if (verb === 'setOperatingMode') this.set(x, 'operatingMode', Number(arg));
        break;
      default: void s;
    }
  }

  find(name: string): SimControl {
    const x = this.flat().find((k) => k.name === name || k.uuid === name);
    if (!x) throw new Error(`no block ${name}`);
    return x;
  }

  /** The program (or a person in the Loxone app) changes a state. */
  set(x: SimControl | string, state: string, value: number | string): void {
    const ctl = typeof x === 'string' ? this.find(x) : x;
    ctl.states ??= {};
    if (ctl.states[state] === value) return;
    ctl.states[state] = value;
    this.sendStates([...this.clients].filter((c) => c.updates), [[this.stateUuid(ctl, state), value]]);
  }

  private sendStates(to: Client[], events: [string, number | string][]): void {
    const nums = events.filter((e): e is [string, number] => typeof e[1] === 'number');
    const texts = events.filter((e): e is [string, string] => typeof e[1] === 'string');
    for (const c of to) {
      if (this.faults.silent) continue;
      if (nums.length) { const b = buildValueTable(nums); c.ws.send(buildHeader(2, b.length, true)); c.ws.send(buildHeader(2, b.length)); c.ws.send(b); }
      if (texts.length) { const b = buildTextTable(texts); c.ws.send(buildHeader(3, b.length)); c.ws.send(b); }
    }
  }

  /** Sends bytes no parser can like. */
  sendGarbage(): void {
    for (const c of this.clients) {
      c.ws.send(buildHeader(2, 999));
      c.ws.send(randomBytes(40));
      c.ws.send(buildHeader(3, 40));
      const b = Buffer.alloc(40);
      b.writeUInt32LE(0xffffff, 32);
      c.ws.send(b);
    }
  }

  private flat(list = this.controls): SimControl[] { return list.flatMap((c) => [c, ...this.flat(c.subs ?? [])]); }

  stateUuid(x: SimControl, state: string): string {
    const h = createHash('md5').update(`${x.uuid}:${state}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 32)}`;
  }

  structure(): object {
    const ctl = (x: SimControl): object => ({
      name: x.name, type: x.type, uuidAction: x.uuid,
      room: Object.keys(this.rooms).find((k) => this.rooms[k] === x.room) ?? '',
      cat: Object.keys(this.cats).find((k) => this.cats[k] === x.cat) ?? '',
      isSecured: x.secured === true,
      ...(x.restrictions ? { restrictions: x.restrictions } : {}),
      details: x.details ?? {},
      states: Object.fromEntries(Object.keys(x.states ?? {}).map((n) => [n, this.stateUuid(x, n)])),
      ...(x.subs ? { subControls: Object.fromEntries(x.subs.map((s) => [s.uuid, ctl(s)])) } : {}),
    });
    return {
      lastModified: this.lastModified,
      msInfo: { serialNr: this.serial, msName: this.name, miniserverType: 2 },
      rooms: Object.fromEntries(Object.entries(this.rooms).map(([k, name]) => [k, { name, uuid: k }])),
      cats: Object.fromEntries(Object.entries(this.cats).map(([k, name]) => [k, { name, uuid: k }])),
      controls: Object.fromEntries(this.controls.map((c) => [c.uuid, ctl(c)])),
    };
  }

  // --- What Loxone Config does with an imported template ---------------------

  importTemplate(xml: string): void {
    const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([A-Za-z]+)="([^"]*)"/g)].map((m) => [m[1]!, unescapeXml(m[2]!)]));
    const root = /<(VirtualInUdp|VirtualOut) [^>]*>/.exec(xml);
    if (!root) throw new Error('unknown template');
    const r = attrs(root[0]);
    for (const m of xml.matchAll(/<(VirtualInUdpCmd|VirtualOutCmd) [^>]*>/g)) {
      const a = attrs(m[0]);
      if (m[1] === 'VirtualInUdpCmd') this.udpInputs.push({ title: a.Title!, check: a.Check!, analog: a.Analog === 'true', value: null, hits: 0 });
      else this.httpOutputs.push({ title: a.Title!, address: r.Address!, on: a.CmdOn!, off: a.CmdOff!, analog: a.Analog === 'true' });
    }
  }

  private onUdp(msg: string): void {
    for (const i of this.udpInputs) {
      const at = i.check.indexOf('\\v');
      const prefix = i.check.slice(0, at);
      const pos = msg.indexOf(prefix);
      if (pos < 0) continue;
      const m = /^-?\d+(\.\d+)?/.exec(msg.slice(pos + prefix.length));
      if (m) { i.value = Number(m[0]); i.hits++; }
    }
  }

  /** Drives a virtual output like a wire in the program would. */
  async output(title: string, value: number): Promise<number> {
    const o = this.httpOutputs.find((x) => x.title === title);
    if (!o) throw new Error(`no output ${title}`);
    const path = o.analog ? o.on.replace('<v>', String(value)) : value ? o.on : o.off;
    if (!path) return 0;
    const res = await fetch(o.address + path, { signal: AbortSignal.timeout(3000) });
    await res.arrayBuffer();
    return res.status;
  }
}

export function unescapeXml(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
}

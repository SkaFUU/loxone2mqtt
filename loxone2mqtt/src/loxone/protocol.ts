// Wire format of the Miniserver websocket, written from Loxone's document
// "Communicating with the Miniserver" (16.0 and 17.3).
import { constants, createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, publicEncrypt, type KeyObject } from 'node:crypto';

export const MsgType = { text: 0, binary: 1, values: 2, texts: 3, daytimer: 4, outOfService: 5, keepalive: 6, weather: 7 } as const;

export interface Header { type: number; estimated: boolean; length: number }

/** Largest message we are willing to accept; a structure file of a big house stays far below. */
export const MAX_MESSAGE = 16 * 1024 * 1024;

export function parseHeader(b: Buffer): Header | null {
  if (b.length !== 8 || b[0] !== 0x03) return null;
  return { type: b[1]!, estimated: (b[2]! & 1) === 1, length: b.readUInt32LE(4) };
}

export function buildHeader(type: number, length: number, estimated = false): Buffer {
  const b = Buffer.alloc(8);
  b[0] = 0x03;
  b[1] = type;
  b[2] = estimated ? 1 : 0;
  b.writeUInt32LE(length, 4);
  return b;
}

const hex = (n: number, w: number) => n.toString(16).padStart(w, '0');

export function readUuid(b: Buffer, o: number): string {
  return `${hex(b.readUInt32LE(o), 8)}-${hex(b.readUInt16LE(o + 4), 4)}-${hex(b.readUInt16LE(o + 6), 4)}-${b.toString('hex', o + 8, o + 16)}`;
}

export function writeUuid(uuid: string): Buffer {
  const [a, b, c, d] = uuid.split('-') as [string, string, string, string];
  const out = Buffer.alloc(16);
  out.writeUInt32LE(parseInt(a, 16), 0);
  out.writeUInt16LE(parseInt(b, 16), 4);
  out.writeUInt16LE(parseInt(c, 16), 6);
  Buffer.from(d, 'hex').copy(out, 8);
  return out;
}

export type StateEvent = [uuid: string, value: number | string];

export function parseValueTable(b: Buffer): StateEvent[] {
  const out: StateEvent[] = [];
  for (let o = 0; o + 24 <= b.length; o += 24) out.push([readUuid(b, o), b.readDoubleLE(o + 16)]);
  return out;
}

export function parseTextTable(b: Buffer): StateEvent[] {
  const out: StateEvent[] = [];
  let o = 0;
  while (o + 36 <= b.length) {
    const uuid = readUuid(b, o);
    const len = b.readUInt32LE(o + 32);
    if (o + 36 + len > b.length) throw new Error('text state is cut off');
    out.push([uuid, b.toString('utf8', o + 36, o + 36 + len)]);
    o += 36 + Math.ceil(len / 4) * 4;
  }
  return out;
}

export function buildValueTable(events: [string, number][]): Buffer {
  return Buffer.concat(events.map(([u, v]) => {
    const d = Buffer.alloc(8);
    d.writeDoubleLE(v);
    return Buffer.concat([writeUuid(u), d]);
  }));
}

export function buildTextTable(events: [string, string][]): Buffer {
  return Buffer.concat(events.map(([u, v]) => {
    const text = Buffer.from(v, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32LE(text.length);
    return Buffer.concat([writeUuid(u), Buffer.alloc(16), len, text, Buffer.alloc((4 - (text.length % 4)) % 4)]);
  }));
}

export interface Answer { control: string; code: number; value: unknown; reason?: string }

/** Answers come as {"LL":{"control":…,"value":…,"Code":"200"}}; the case of "code" varies. */
export function parseAnswer(text: string): Answer | null {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return null; }
  const ll = (doc as { LL?: Record<string, unknown> } | null)?.LL;
  if (!ll || typeof ll !== 'object') return null;
  const code = Number(ll.Code ?? ll.code ?? 0);
  return {
    control: String(ll.control ?? ''),
    code: Number.isFinite(code) ? code : 0,
    value: ll.value,
    ...(ll.reason ? { reason: String(ll.reason) } : {}),
  };
}

// --- Encryption -----------------------------------------------------------

/** The Miniserver labels its bare public key as "CERTIFICATE". */
export function readPublicKey(pem: string): KeyObject {
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  return createPublicKey({ key: Buffer.from(body, 'base64'), format: 'der', type: 'spki' });
}

export function wrapSessionKey(pub: KeyObject, key: Buffer, iv: Buffer): string {
  return publicEncrypt({ key: pub, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(`${key.toString('hex')}:${iv.toString('hex')}`)).toString('base64');
}

export function aesEncrypt(text: string, key: Buffer, iv: Buffer): string {
  const raw = Buffer.from(text + '\0', 'utf8');
  const padded = Buffer.concat([raw, Buffer.alloc((16 - (raw.length % 16)) % 16)]);
  const c = createCipheriv('aes-256-cbc', key, iv).setAutoPadding(false);
  return Buffer.concat([c.update(padded), c.final()]).toString('base64');
}

export function aesDecrypt(b64: string, key: Buffer, iv: Buffer): string {
  const d = createDecipheriv('aes-256-cbc', key, iv).setAutoPadding(false);
  const raw = Buffer.concat([d.update(Buffer.from(b64, 'base64')), d.final()]);
  const end = raw.indexOf(0);
  return raw.toString('utf8', 0, end < 0 ? raw.length : end);
}

function algorithm(name: string | undefined): 'sha1' | 'sha256' {
  return name?.toUpperCase() === 'SHA256' ? 'sha256' : 'sha1';
}

export function passwordHash(user: string, password: string, key: string, salt: string, hashAlg?: string): string {
  const alg = algorithm(hashAlg);
  const pw = createHash(alg).update(`${password}:${salt}`).digest('hex').toUpperCase();
  return createHmac(alg, Buffer.from(key, 'hex')).update(`${user}:${pw}`).digest('hex');
}

export function tokenHash(token: string, key: string, hashAlg?: string): string {
  return createHmac(algorithm(hashAlg), Buffer.from(key, 'hex')).update(token).digest('hex');
}

/** The Miniserver counts seconds from 1 January 2009. */
export const LOXONE_EPOCH = Date.UTC(2009, 0, 1) / 1000;

// --- Address --------------------------------------------------------------

export interface MiniserverAddress { host: string; port: number; tls: boolean }

/** Accepts what people paste: "192.168.1.10", "http://192.168.1.10/", "https://name:8443/x". */
export function parseAddress(input: string): MiniserverAddress | null {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;
  const m = /^(?:(https?|wss?):\/\/)?(.+)$/i.exec(raw);
  if (!m) return null;
  const scheme = m[1]?.toLowerCase();
  if (!scheme && /^[a-z]+:\/\//i.test(raw)) return null;
  const tls = scheme === 'https' || scheme === 'wss';
  let u: URL;
  try { u = new URL(`${tls ? 'https' : 'http'}://${m[2]}`); } catch { return null; }
  if (!u.hostname) return null;
  return { host: u.hostname, port: u.port ? Number(u.port) : tls ? 443 : 80, tls };
}

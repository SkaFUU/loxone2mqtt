// Reading and writing values of freely chosen MQTT topics.
import type { OwnInput } from './shared/types.ts';
import { num, round, type V } from './mapping/common.ts';

const PAIRS: [string, string][] = [['ON', 'OFF'], ['on', 'off'], ['On', 'Off'], ['true', 'false'], ['True', 'False'], ['TRUE', 'FALSE'], ['1', '0'], ['open', 'closed'], ['yes', 'no'], ['online', 'offline']];

function pick(payload: string, path: string): string | null {
  if (!path) return payload;
  try {
    let v: unknown = JSON.parse(payload);
    for (const k of path.split('.')) {
      if (!v || typeof v !== 'object' || !Object.hasOwn(v, k)) return null;
      v = (v as Record<string, unknown>)[k];
    }
    return v === null || typeof v === 'object' ? null : String(v);
  } catch { return null; }
}

/** A number with a unit, such as "21.5 °C" or "3 m3". Dates, addresses and "21,5" are none: half of them would be a wrong value. */
const WITH_UNIT = /^([-+]?\d+(?:\.\d+)?)\s*[^\d\s.,:;+\-/][^\d\s]*[23]?$/;
export const pairOf = (s: string): [string, string] | undefined => PAIRS.find((x) => x.includes(s));

/** A value that arrived as text, as the type somebody chose for it; null = does not fit. */
export function readAs(type: OwnInput['type'], s: string): V | null {
  if (type === 'text') return s;
  // "21.5 °C" is a number for a person, so it is one here.
  if (type === 'analog') { const n = num(s) ?? num(WITH_UNIT.exec(s)?.[1]); return n === null ? null : round(n); }
  const p = pairOf(s);
  if (p) return p[0] === s ? 1 : 0;
  const n = num(s);
  return n === null ? null : n ? 1 : 0;
}

/** One freely defined value; remembers how on and off are written, to answer in the same way. */
export class OwnTopic {
  value: V | null = null;
  /** The last message, to read it again after the point was edited. */
  raw: string | null = null;
  private words: [string, string] = ['ON', 'OFF'];
  readonly o: OwnInput;
  constructor(o: OwnInput) { this.o = o; }

  receive(payload: string): boolean {
    if (this.o.link.kind !== 'mqtt') return false;
    this.raw = payload;
    const s = pick(payload, this.o.link.path)?.trim();
    if (s === undefined) return false;
    const v = readAs(this.o.type, s);
    if (v === null) return false;
    if (this.o.type === 'digital') this.words = pairOf(s) ?? this.words;
    this.value = v;
    return true;
  }

  payload(v: V): string {
    if (this.o.type === 'digital') return this.words[Number(v) ? 0 : 1];
    return String(this.o.type === 'analog' ? round(Number(v)) : v);
  }
}

export const isPlainTopic = (t: string): boolean => t.length > 0 && t.length <= 300 && !/[#+\u0000-\u001f]/.test(t) && !t.startsWith('$');

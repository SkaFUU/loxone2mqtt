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

/** One freely defined value; remembers how on and off are written, to answer in the same way. */
export class OwnTopic {
  value: V | null = null;
  private words: [string, string] = ['ON', 'OFF'];
  readonly o: OwnInput;
  constructor(o: OwnInput) { this.o = o; }

  receive(payload: string): boolean {
    if (this.o.link.kind !== 'mqtt') return false;
    const s = pick(payload, this.o.link.path)?.trim();
    if (s === undefined) return false;
    if (this.o.type === 'text') { this.value = s; return true; }
    if (this.o.type === 'analog') {
      // "21.5 °C" is a number for a person, so it is one here.
      const n = num(s) ?? num(/^[-+]?\d+(?:\.\d+)?/.exec(s)?.[0]);
      if (n === null) return false;
      this.value = round(n);
      return true;
    }
    const p = PAIRS.find((x) => x.includes(s));
    if (p) { this.words = p; this.value = p[0] === s ? 1 : 0; return true; }
    const n = num(s);
    if (n === null) return false;
    this.value = n ? 1 : 0;
    return true;
  }

  payload(v: V): string {
    if (this.o.type === 'digital') return this.words[Number(v) ? 0 : 1];
    return String(this.o.type === 'analog' ? round(Number(v)) : v);
  }
}

export const isPlainTopic = (t: string): boolean => t.length > 0 && t.length <= 300 && !/[#+\u0000-\u001f]/.test(t) && !t.startsWith('$');

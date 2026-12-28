// Which Loxone blocks can take part in a direct connection, and how they are read and written.
import type { PointType } from '../shared/types.ts';
import type { LoxControl } from '../loxone/structure.ts';
import { clamp, num, round, type V } from './common.ts';
import type { Ctx, LoxCommand } from './loxone.ts';

export interface BlockPort {
  type: PointType;
  /** State that carries the value. */
  stateUuid: string;
  read(): V | null;
  write(v: V): LoxCommand;
  /** The value the block will show after `v` was written (its limits and steps). */
  fit(v: V): V;
}

const same = (v: V): V => v;

const PORTS: Record<string, [PointType, string]> = {
  Switch: ['digital', 'active'], Pushbutton: ['pulse', 'active'], TextInput: ['text', 'text'],
  Slider: ['analog', 'value'], UpDownAnalog: ['analog', 'value'], LeftRightAnalog: ['analog', 'value'], ValueSelector: ['analog', 'value'],
  Dimmer: ['analog', 'position'], EIBDimmer: ['analog', 'position'],
};

export function blockPort(c: LoxControl, x: Ctx): BlockPort | null {
  const p = Object.hasOwn(PORTS, c.type) ? PORTS[c.type]! : null;
  const stateUuid = p && c.states[p[1]];
  if (!p || !stateUuid || c.secured || c.readOnly) return null;
  const [type] = p;
  const raw = () => x.get(stateUuid);
  if (type === 'text') return { type, stateUuid, read: () => { const v = raw(); return v === undefined ? null : String(v); }, write: (v) => ({ uuid: c.uuid, cmd: String(v) }), fit: same };
  if (type === 'digital') return { type, stateUuid, read: () => { const v = num(raw()); return v === null ? null : v ? 1 : 0; }, write: (v) => ({ uuid: c.uuid, cmd: v ? 'on' : 'off' }), fit: (v) => (Number(v) ? 1 : 0) };
  if (type === 'pulse') return { type, stateUuid, read: () => num(raw()), write: () => ({ uuid: c.uuid, cmd: 'pulse', pulse: true }), fit: same };
  const limit = (k: string, or: number) => num(c.details[k]) ?? num(x.get(c.states[k])) ?? or;
  const fit = (v: V) => {
    const min = limit('min', 0), max = Math.max(limit('max', 100), min), step = limit('step', 0);
    const n = clamp(Number(v), min, max);
    return round(step > 0 ? clamp(min + Math.round((n - min) / step) * step, min, max) : n);
  };
  return { type, stateUuid, read: () => num(raw()), write: (v) => ({ uuid: c.uuid, cmd: String(fit(v)) }), fit };
}

const words = (s: string): Set<string> => new Set(s.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !['vi', 'va', 'ha', 'der', 'die', 'das', 'the', 'taste', 'button', 'input', 'eingang'].includes(w)));

/** 0..100: how well a block fits by name and room; 50 and more is worth a suggestion. */
export function similarity(name: string, room: string, block: { name: string; room: string }): number {
  const r = room.toLocaleLowerCase();
  const a = words(name), b = words(block.name);
  for (const w of words(room)) { a.delete(w); b.delete(w); }
  const sameRoom = !!r && (r === block.room.toLocaleLowerCase() || block.name.toLocaleLowerCase().includes(r));
  const hits = [...a].filter((w) => b.has(w) || [...b].some((o) => Math.min(o.length, w.length) > 3 && (o.includes(w) || w.includes(o)))).length;
  const part = a.size && b.size ? hits / Math.max(Math.min(a.size, b.size), 1) : 0;
  const strict = a.size && b.size ? hits / Math.max(a.size, b.size) : 0;
  return Math.round(part * 35 + strict * 35 + (sameRoom ? 30 : 0));
}

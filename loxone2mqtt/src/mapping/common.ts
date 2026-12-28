import type { ItemValue, PointType } from '../shared/types.ts';

/** On/off travels as 1 and 0, texts as strings; null means "not known right now". */
export type V = number | string;

export const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
export const round = (v: number, decimals = 3): number => Number(v.toFixed(decimals));

/**
 * Things that open a house or guard it. They are left out of "select all" and confirmed one by one.
 * Deliberately generous: a harmless device that asks once more is better than an open gate.
 */
const GUARD = [
  /t(ü|ue)r(?![km])/i,
  /(^|[^a-zäöüß])tor(e|en|antrieb|öffner|steuerung)?($|[^a-zäöüß])/i,
  /(garagen|garten|hof|einfahrts?|schiebe|roll|sektional|eingangs|haupt)tor/i,
  /(^|[^e])schl(o|ö)(ss|ß)/i,
  /riegel|schranke|alarm|einbruch|scharf/i,
  /\b(front|back|garage)? ?doors?\b|\bgates?\b|\b(un)?lock(ed|s)?\b|\bgarage\b.*\bopen|\bbarrier\b|\bburglar/i,
];
export const looksGuarded = (name: string): boolean => GUARD.some((r) => r.test(name));

export function pointValue(type: PointType, v: V | null, unit = ''): ItemValue | null {
  if (v === null || type === 'pulse') return null;
  if (type === 'digital') return { on: Number(v) !== 0 };
  if (type === 'text') return { text: String(v) };
  return { num: Number(v), ...(unit ? { unit } : {}) };
}

export const UNIT_CLASS: Record<string, string> = {
  '°C': 'temperature', '°F': 'temperature', 'W': 'power', 'kW': 'power', 'Wh': 'energy', 'kWh': 'energy', 'MWh': 'energy', 'V': 'voltage', 'A': 'current',
  'lx': 'illuminance', 'Lx': 'illuminance', 'ppm': 'carbon_dioxide', 'hPa': 'pressure', 'mbar': 'pressure', 'km/h': 'wind_speed', 'm/s': 'wind_speed', 'Hz': 'frequency',
};

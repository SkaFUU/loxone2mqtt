import type { Category, ItemValue, OwnInput, PointType } from '../shared/types.ts';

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
const DRIVE = '(antrieb|motor|öffner|oeffner|steuerung|taster|taste|schalter|kontakt|relais|aktor|impuls|flügel|fluegel)';
const DRIVE_EN = '(opener|button|relay|switch|trigger|control|contact|drive)';
const GUARD = [
  /t(ü|ue)r(?!kis|kei|m(e[ns]?\b|chen))/i,
  new RegExp(`(^|[^a-zäöüß])tor(e|en|s)?${DRIVE}?($|[^a-zäöüß])`, 'i'),
  /(garagen|garten|hof|einfahrts?|schiebe|roll|sektional|eingangs|haupt)tor/i,
  // "Garagentaster", "Garage Motor", "Garage 2 Taster", "Taster Garage"; but not "Garage Lichtschalter".
  new RegExp(`garagen?[\\s_./-]*((\\d+|links|rechts|left|right)[\\s_./-]*)?(${DRIVE}|${DRIVE_EN})`, 'i'),
  new RegExp(`(^|[^a-zäöüß])(${DRIVE}|${DRIVE_EN})[\\s_./-]+garage`, 'i'),
  /(^|[^a-zäöüß])tor(süd|sued|nord|ost|west|links|rechts|hinten|vorne?|oben|unten|mitte)/i,
  /(garage|(ein|aus|zu)fahrt|hof|driveway).*(öffn|oeffn|schlie|open|close|[^a-zäöüß](auf|zu)($|[^a-zäöüß]))|(öffn|oeffn|schlie|open|close).*(garage|(ein|aus|zu)fahrt|hof|driveway)/i,
  /(eingang|entrance).*(öffn|oeffn|summer|open|buzz)|(öffn|oeffn|summer|open|buzz).*(eingang|entrance)/i,
  /t(ö|oe)r(l|chen)\b/i,
  /(^|[^e])schl(o|ö|oe)(ss|ß)/i,
  /öffner|oeffner|pforte|riegel|schranke|alarm|einbruch|scharf/i,
  /\b(front|back|garage)? ?doors?\b|\bgates?\b|\b(un)?lock(ed|s)?\b|\bbarrier\b|\bburglar/i,
  // Water, gas, noise. "Ventilator" and "Ventilation" only move air.
  /ventil(?!at|ier)|valve|siren/i,
];

/** Places that have a gate. Whatever is named after them may be its drive, unless the name says what else it is. */
const PLACE = /garage|(ein|aus|zu)fahrt|driveway|(^|[^a-zäöüß])(innen|vor|hinter)?hof/i;
const HARMLESS = new RegExp('licht|lampe|leucht(?!et)|strahler|spot|light|lamp|(^|[^a-zäöüß])(led|fan|pv)($|[^a-zäöüß])|steckdose|socket|plug|outlet|heiz|heat|boiler|temp|klima|feucht|humid|'
  + 'lüft|lueft|ventil(?=at|ier)|pumpe|pump|wässer|waesser|irrigation|sprinkler|brunnen|kamera|camera|rauch|smoke|kühl|kuehl|gefrier|fridge|freezer|kompressor|wallbox|(^|[^l])lade|charg|'
  + 'jalousie|raffstore|markise|fenster|window|musik|music|radio|audio', 'i');

/** "Kellertor", "Haustor", "Autotor": a gate. "Motor", "Sektor", "Transistor", "Raffstore": none. */
function compoundGate(name: string): boolean {
  // No lookbehind here: this also runs in the browser, and older ones reject the whole script because of it.
  for (const m of name.matchAll(new RegExp(`([a-zäöüß]+?)tor(e|en|s)?${DRIVE}?(?![a-zäöüß])`, 'gi'))) {
    const before = m[1]!.toLowerCase(), many = /^en?$/i.test(m[2] ?? '');
    if (/(auto|haus|bau|fahrts|gangs)$/.test(before)) return true;
    if (/[aiouc]$|[aeiou]k$|[ie]s$|(^|[^p])p$|^(kon|men|kan)$/.test(before)) continue;
    // Raffstore, Storen: blinds.
    if (/s$/.test(before) && (many || /(^|ff)s$/.test(before))) continue;
    return true;
  }
  return false;
}
const guardedName = (name: string): boolean => GUARD.some((r) => r.test(name)) || compoundGate(name);
/** Also with the words of "TorSüd" apart. */
const apart = (s: string): string => s.replace(/([a-zäöüß])([A-ZÄÖÜ])/g, '$1 $2');
/** `technical` is an entity id or a topic: it counts too, but what the name says about the kind of device goes first. */
export function looksGuarded(name: string, technical = ''): boolean {
  const tech = technical.replace(/[._/-]+/g, ' '), all = `${name} ${tech}`;
  if (guardedName(all) || guardedName(apart(all))) return true;
  if (PLACE.test(apart(name))) return !HARMLESS.test(name);
  return PLACE.test(tech) && !HARMLESS.test(all);
}
/** Lights, heating, players and robots are named after their place without a further word. */
const KIND: Partial<Record<Category, string>> = { light: 'light', climate: 'heating', media: 'audio', robot: 'pump' };
/** A thermostat is often called "radiator valve"; it only sets a temperature. */
const noValve = (category: Category, s: string): string => (category === 'climate' ? s.replace(/ventil|valve/gi, ' ') : s);
export const guardedDevice = (category: Category, name: string, technical = ''): boolean =>
  looksGuarded(Object.hasOwn(KIND, category) ? `${noValve(category, name)} ${KIND[category]}` : name, noValve(category, technical));

type OwnPoint = Pick<OwnInput, 'name' | 'direction' | 'link'>;
const entityValue = (l: { itemId: string; ch: string; attr?: string }): string => `${l.itemId} ${l.ch} ${l.attr ?? ''}`;
/** A freely defined point that lets Loxone operate a door, gate, lock or alarm system. */
export function ownGuarded(o: OwnPoint, targetGuarded: boolean): boolean {
  if (o.direction === 'toLoxone') return false;
  return targetGuarded || looksGuarded(o.name, o.link.kind === 'mqtt' ? o.link.commandTopic : '');
}
/** Changing a running point needs a confirmation if it guards something now and did not before, or if it operates something else. */
export function ownNeedsConfirm(before: OwnPoint | undefined, now: OwnPoint, guarded: (o: OwnPoint) => boolean): boolean {
  const target = ({ link: l }: OwnPoint) => (l.kind === 'entity' ? entityValue(l) : l.commandTopic.trim());
  return guarded(now) && (!before || !guarded(before) || before.link.kind !== now.link.kind || target(before) !== target(now));
}

/** Something else than before would drive the block it is directly connected to. */
export function ownDrivesOther(before: OwnPoint | undefined, now: OwnPoint): boolean {
  const source = ({ link: l }: OwnPoint) => (l.kind === 'entity' ? entityValue(l) : `${l.stateTopic.trim()} ${l.path.trim()}`);
  if (now.direction === 'fromLoxone') return false;
  return !before || before.direction === 'fromLoxone' || before.link.kind !== now.link.kind || source(before) !== source(now);
}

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

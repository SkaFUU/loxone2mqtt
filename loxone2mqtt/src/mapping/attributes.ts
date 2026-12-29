// Attributes of Home Assistant entities: extra values next to the state, e.g. the battery level of a sensor.
import type { AttributeInfo, OwnInput } from '../shared/types.ts';
import { pairOf, readAs } from '../own.ts';
import { num, pointValue, type V } from './common.ts';
import type { HaState } from './ha.ts';

/** They describe the entity for the user interface of Home Assistant and are no values. */
const HIDDEN = /^(friendly_name|icon|entity_picture.*|supported_features|supported_color_modes|device_class|state_class|unit_of_measurement|.*_unit|attribution|restored|assumed_state|editable|id|code_format)$/;
/** Names of attributes that may hold something nobody else should see; in doubt they are left out. */
const SECRET = /token|passw|passphrase|passcode|pwd|kennwort|geheim|schl(ü|ue)ssel|secret|credential|cookie|jwt|bearer|authoriz|authenti|oauth|session|webhook|(^|_)(pass|pin|puk|psk|otp|auth)\d*(_|$)|(key|pw|pin|psk|code)s?\d*(_|$)/;
/** These look like a secret and are plain values. */
const HARMLESS = /(weather|wmo|error|fault|status|state|condition|event|reason|warning|country|postal|post|zip|language|colou?r|mode|bar)_?code|spin(?=s?(_|$))|session_(energy|power|charge|k?wh|distance|duration|time|minutes|hours|start(ed)?|end(ed)?|costs?|price|count|state|status)(?=_|$)/g;
/** An address with a login in it. */
const SIGNED = /:\/\/[^/\s]*:[^/\s]*@|[?&][^=&]*(token|auth|key|sig|passw|pwd)[^=&]*=/i;
const isSecret = (name: string): boolean => SECRET.test(name.replace(/([a-z0-9])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, (_, a, b, c) => (c ? `${c}_` : `${a}_${b}`)).replace(/[^\p{L}\p{N}]+/gu, '_').toLowerCase().replace(HARMLESS, ''));
const UNITS: [RegExp, string][] = [[/(^|_)temp(erature)?($|_)|dew_point/, '°C'], [/humidity|battery(_level)?$|percent|position$|cloud_coverage/, '%']];

/** Lists and nested values do not fit into one input. */
function plain(s: HaState, name: string): string | null {
  const v = Object.hasOwn(s.attributes, name) && !isSecret(name) ? s.attributes[name] : null;
  if (typeof v === 'string' && SIGNED.test(v)) return null;
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).trim() : null;
}
export function readAttribute(s: HaState, name: string, type: OwnInput['type']): V | null {
  const v = plain(s, name);
  return v === null || v === '' ? null : readAs(type, v);
}

function unitOf(s: HaState, name: string): string {
  // Weather names its units: temperature_unit, wind_speed_unit. The others are only a suggestion.
  const own = s.attributes[`${name}_unit`];
  if (typeof own === 'string') return own;
  const known = UNITS.find(([r]) => r.test(name))?.[1] ?? '';
  const temperature = s.attributes.temperature_unit;
  return known === '°C' && typeof temperature === 'string' ? temperature : known;
}

export function attributesOf(s: HaState): AttributeInfo[] {
  return Object.keys(s.attributes).filter((n) => n.length <= 200 && !HIDDEN.test(n)).sort().flatMap((name): AttributeInfo[] => {
    const v = plain(s, name);
    if (v === null || v === '') return [];
    const type = num(v) !== null && readAs('analog', v) !== null ? 'analog' : pairOf(v) ? 'digital' : 'text';
    const unit = type === 'analog' ? unitOf(s, name) : '';
    return [{ name, type, unit, value: pointValue(type, readAs(type, v), unit)! }];
  });
}

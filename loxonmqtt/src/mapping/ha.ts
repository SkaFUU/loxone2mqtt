// The one place that knows which values a Home Assistant entity offers to Loxone.
// To support another domain, add an entry to DOMAINS at the end of this file.
import type { Category, ItemValue, PointType } from '../shared/types.ts';
import { clamp, guardedDevice, num, round, type V } from './common.ts';

export interface HaState { entity_id: string; state: string; attributes: Record<string, unknown> }
export interface ServiceCall { domain: string; service: string; data?: Record<string, unknown> }

export interface Channel {
  ch: string; type: PointType; unit?: string; min?: number; max?: number;
  /** Differences up to this are the same value (rounding on the way). */
  tol: number;
  read?: (s: HaState) => V | null;
  /** null = not possible right now, e.g. colour of a lamp that is off. */
  write?: (v: V, s: HaState) => ServiceCall | null;
}

export interface HaDevice { category: Category; sensitive: boolean; channels: Channel[]; value: ItemValue | null }

interface Part { category: Category; channels: Channel[]; value?: (s: HaState) => ItemValue | null; sensitive?: boolean }
type Describe = (s: HaState, options?: string[]) => Part;

const DEAD = new Set(['unavailable', 'unknown', '']);
export const isAvailable = (s: HaState | undefined): s is HaState => !!s && s.state !== 'unavailable' && s.state !== '';
const attr = (s: HaState, k: string): number | null => num(s.attributes[k]);
const features = (s: HaState): number => attr(s, 'supported_features') ?? 0;
const live = (f: (s: HaState) => V | null) => (s: HaState): V | null => (DEAD.has(s.state) ? null : f(s));
const is = (...states: string[]) => live((s) => (states.includes(s.state) ? 1 : 0));

const digital = (ch: string, read: (s: HaState) => V | null, write?: Channel['write']): Channel => ({ ch, type: 'digital', tol: 0, read, ...(write ? { write } : {}) });
const pulse = (ch: string, domain: string, service: string): Channel => ({ ch, type: 'pulse', tol: 0, write: () => ({ domain, service }) });
const toggle = (domain: string): Channel => digital('on', is('on'), (v) => ({ domain, service: v ? 'turn_on' : 'turn_off' }));
const onValue = (s: HaState): ItemValue => ({ on: s.state === 'on' });
const pct = (ch: string, read: (s: HaState) => number | null, write?: Channel['write']): Channel => ({ ch, type: 'analog', unit: '%', min: 0, max: 100, tol: 1, read: live(read), ...(write ? { write } : {}) });

const simpleSwitch = (domain: string): Describe => () => ({ category: 'switch', channels: [toggle(domain)], value: onValue });
const press = (domain: string, service: string, category: Category): Describe => () => ({ category, channels: [pulse('press', domain, service)], value: () => null });

const light: Describe = (s) => {
  const modes = Array.isArray(s.attributes.supported_color_modes) ? (s.attributes.supported_color_modes as string[]) : [];
  const level = (x: HaState): number => (x.state === 'on' ? Math.max(1, Math.round(((attr(x, 'brightness') ?? 255) / 255) * 100)) : 0);
  const dims = modes.some((m) => m !== 'onoff');
  return {
    category: 'light',
    channels: [
      toggle('light'),
      ...(dims ? [pct('brightness', level, (v) => (Number(v) <= 0 ? { domain: 'light', service: 'turn_off' } : { domain: 'light', service: 'turn_on', data: { brightness_pct: clamp(Math.round(Number(v)), 1, 100) } }))] : []),
      ...(modes.includes('color_temp') ? [{
        ch: 'colorTemp', type: 'analog' as const, unit: 'K', min: attr(s, 'min_color_temp_kelvin') ?? 2000, max: attr(s, 'max_color_temp_kelvin') ?? 6500, tol: 50,
        read: live((x) => attr(x, 'color_temp_kelvin')),
        // Setting a colour would switch the lamp on; nobody asked for that.
        write: (v: V, x: HaState) => (x.state === 'on' ? { domain: 'light', service: 'turn_on', data: { color_temp_kelvin: Math.round(Number(v)) } } : null),
      }] : []),
    ],
    value: (x) => ({ on: x.state === 'on', ...(dims && x.state === 'on' ? { num: level(x), unit: '%' } : {}) }),
  };
};

const cover: Describe = (s) => {
  const f = features(s);
  const cls = String(s.attributes.device_class ?? '');
  return {
    category: 'cover', sensitive: ['garage', 'gate', 'door'].includes(cls),
    channels: [
      ...(f & 4 || attr(s, 'current_position') !== null ? [pct('position', (x) => attr(x, 'current_position'), f & 4 ? (v) => ({ domain: 'cover', service: 'set_cover_position', data: { position: Math.round(clamp(Number(v), 0, 100)) } }) : undefined)] : []),
      ...(f & 128 ? [pct('tilt', (x) => attr(x, 'current_tilt_position'), (v) => ({ domain: 'cover', service: 'set_cover_tilt_position', data: { tilt_position: Math.round(clamp(Number(v), 0, 100)) } }))] : []),
      digital('closed', is('closed')),
      ...(f & 1 ? [pulse('open', 'cover', 'open_cover')] : []), ...(f & 2 ? [pulse('close', 'cover', 'close_cover')] : []), ...(f & 8 ? [pulse('stop', 'cover', 'stop_cover')] : []),
    ],
    value: (x) => { const p = attr(x, 'current_position'); return { code: x.state, ...(p !== null && p > 0 && p < 100 ? { num: p, unit: '%' } : {}) }; },
  };
};

const climate: Describe = (s) => {
  const f = features(s);
  const unit = '°C';
  const temp = (k: string) => live((x) => attr(x, k));
  const modes = Array.isArray(s.attributes.hvac_modes) ? (s.attributes.hvac_modes as string[]) : [];
  return {
    category: 'climate',
    channels: [
      { ch: 'current', type: 'analog', unit, tol: 0.051, read: temp('current_temperature') },
      ...(f & 1 ? [{ ch: 'target', type: 'analog' as const, unit, min: attr(s, 'min_temp') ?? 5, max: attr(s, 'max_temp') ?? 35, tol: 0.051, read: temp('temperature'), write: (v: V): ServiceCall => ({ domain: 'climate', service: 'set_temperature', data: { temperature: round(Number(v), 1) } }) }] : []),
      ...(f & 384 ? [digital('on', live((x) => (x.state === 'off' ? 0 : 1)), (v) => ({ domain: 'climate', service: v ? 'turn_on' : 'turn_off' }))] : []),
      digital('heating', live((x) => (x.attributes.hvac_action === 'heating' ? 1 : 0))),
      ...(attr(s, 'current_humidity') !== null ? [pct('humidity', (x) => attr(x, 'current_humidity'))] : []),
      { ch: 'mode', type: 'text', tol: 0, read: live((x) => x.state), write: (v) => (modes.includes(String(v)) ? { domain: 'climate', service: 'set_hvac_mode', data: { hvac_mode: String(v) } } : null) },
    ],
    value: (x) => { const c = attr(x, 'current_temperature'); return c === null ? { code: x.state === 'off' ? 'idle' : 'active' } : { num: c, unit }; },
  };
};

const sensor: Describe = (s) => {
  const unit = typeof s.attributes.unit_of_measurement === 'string' ? s.attributes.unit_of_measurement : '';
  const analog = !!unit || !!s.attributes.state_class || (num(s.state) !== null && !s.attributes.device_class);
  return analog
    ? { category: 'sensor', channels: [{ ch: 'value', type: 'analog', unit, tol: 0, read: live((x) => num(x.state)) }], value: (x) => { const v = num(x.state); return v === null ? null : { num: v, unit }; } }
    : { category: 'sensor', channels: [{ ch: 'value', type: 'text', tol: 0, read: live((x) => x.state) }], value: (x) => ({ text: x.state }) };
};

const OPENINGS = new Set(['door', 'window', 'garage_door', 'opening']);
const binary: Describe = (s) => {
  const opening = OPENINGS.has(String(s.attributes.device_class ?? ''));
  return { category: 'binary', channels: [digital('on', is('on'))], value: (x) => (opening ? { code: x.state === 'on' ? 'open' : 'closed' } : onValue(x)) };
};

const numberDomain = (domain: string): Describe => (s) => {
  const unit = typeof s.attributes.unit_of_measurement === 'string' ? s.attributes.unit_of_measurement : '';
  const min = attr(s, 'min') ?? 0, max = attr(s, 'max') ?? 100;
  return {
    category: 'number',
    channels: [{ ch: 'value', type: 'analog', unit, min, max, tol: 0.0011, read: live((x) => num(x.state)), write: (v) => ({ domain, service: 'set_value', data: { value: round(clamp(Number(v), min, max)) } }) }],
    value: (x) => { const v = num(x.state); return v === null ? null : { num: v, unit }; },
  };
};

const select = (domain: string): Describe => (s, saved) => {
  const now = Array.isArray(s.attributes.options) ? (s.attributes.options as string[]) : [];
  // Numbers that were given out once keep their meaning; new options are appended.
  const options = saved ? [...saved, ...now.filter((o) => !saved.includes(o))] : now;
  const set = (o: string | undefined): ServiceCall | null => (o !== undefined && now.includes(o) ? { domain, service: 'select_option', data: { option: o } } : null);
  return {
    category: 'select',
    channels: [
      { ch: 'index', type: 'analog', min: 1, max: Math.max(1, options.length), tol: 0, read: live((x) => { const i = options.indexOf(x.state); return i < 0 ? null : i + 1; }), write: (v) => set(options[Math.round(Number(v)) - 1]) },
      { ch: 'option', type: 'text', tol: 0, read: live((x) => x.state), write: (v) => set(String(v)) },
    ],
    value: (x) => ({ text: x.state }),
  };
};

const textDomain = (domain: string): Describe => () => ({
  category: 'text', channels: [{ ch: 'text', type: 'text', tol: 0, read: (s) => (s.state === 'unavailable' || s.state === 'unknown' ? null : s.state), write: (v) => ({ domain, service: 'set_value', data: { value: String(v) } }) }],
  value: (x) => ({ text: x.state }),
});

const fan: Describe = (s) => ({
  category: 'switch',
  channels: [toggle('fan'), ...(features(s) & 1 ? [pct('speed', (x) => (x.state === 'on' ? attr(x, 'percentage') ?? 100 : 0), (v) => ({ domain: 'fan', service: 'set_percentage', data: { percentage: Math.round(clamp(Number(v), 0, 100)) } }))] : [])],
  value: (x) => { const p = attr(x, 'percentage'); return { on: x.state === 'on', ...(x.state === 'on' && p !== null ? { num: p, unit: '%' } : {}) }; },
});

const lock: Describe = () => ({
  category: 'lock', sensitive: true,
  channels: [digital('lock', live((s) => (s.state === 'locked' ? 1 : 0)), (v) => ({ domain: 'lock', service: v ? 'lock' : 'unlock' }))],
  value: (x) => ({ code: x.state === 'locked' ? 'locked' : 'unlocked' }),
});

const alarm: Describe = (s) => ({
  category: 'alarm', sensitive: true,
  // With a code we could arm but never disarm, so such a system is only displayed.
  channels: [
    digital('armed', live((x) => (x.state.startsWith('armed') || x.state === 'triggered' || x.state === 'pending' ? 1 : 0)), s.attributes.code_format ? undefined : (v) => ({ domain: 'alarm_control_panel', service: v ? 'alarm_arm_away' : 'alarm_disarm' })),
    digital('triggered', is('triggered')),
  ],
  value: (x) => ({ code: x.state === 'triggered' ? 'triggered' : x.state === 'disarmed' ? 'disarmed' : 'armed' }),
});

const weather: Describe = (s) => {
  const value = (ch: string, key: string, unit: string): Channel[] => (attr(s, key) === null ? [] : [{ ch, type: 'analog', unit, tol: 0, read: live((x) => attr(x, key)) }]);
  const unit = (key: string, usual: string): string => (typeof s.attributes[key] === 'string' ? s.attributes[key] : usual);
  const degrees = unit('temperature_unit', '°C');
  return {
    category: 'weather',
    channels: [
      ...value('temperature', 'temperature', degrees), ...value('humidity', 'humidity', '%'),
      ...value('pressure', 'pressure', unit('pressure_unit', 'hPa')), ...value('windSpeed', 'wind_speed', unit('wind_speed_unit', 'km/h')),
      { ch: 'condition', type: 'text', tol: 0, read: live((x) => x.state) },
    ],
    value: (x) => { const t = attr(x, 'temperature'); return t === null ? { text: x.state } : { num: t, unit: degrees }; },
  };
};

const DOMAINS: Record<string, Describe> = {
  switch: simpleSwitch('switch'), input_boolean: simpleSwitch('input_boolean'), light, cover, climate, sensor, binary_sensor: binary,
  button: press('button', 'press', 'button'), input_button: press('input_button', 'press', 'button'), scene: press('scene', 'turn_on', 'scene'), script: press('script', 'turn_on', 'button'),
  number: numberDomain('number'), input_number: numberDomain('input_number'), select: select('select'), input_select: select('input_select'),
  text: textDomain('text'), input_text: textDomain('input_text'), fan, lock, alarm_control_panel: alarm, weather,
};

export const domainOf = (entityId: string): string => entityId.slice(0, entityId.indexOf('.'));
export const isKnownDomain = (entityId: string): boolean => Object.hasOwn(DOMAINS, domainOf(entityId));

export function describeEntity(s: HaState, name: string, savedOptions?: string[]): HaDevice {
  const p = DOMAINS[domainOf(s.entity_id)]!(s, savedOptions);
  const writable = p.channels.some((c) => c.write);
  return {
    category: p.category, channels: p.channels, sensitive: p.sensitive === true || (writable && guardedDevice(p.category, name, s.entity_id.slice(s.entity_id.indexOf('.') + 1))),
    value: s.state === 'unavailable' ? { code: 'unavailable' } : s.state === 'unknown' ? null : p.value?.(s) ?? null,
  };
}

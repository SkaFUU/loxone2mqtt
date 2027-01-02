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

/** Not supported = only displayed: there is nothing that could be transferred. */
export interface HaDevice { category: Category; supported: boolean; sensitive: boolean; channels: Channel[]; value: ItemValue | null; power?: number | undefined }

/** What is known from before. Some devices report fewer abilities while they are off. */
export interface Known {
  /** Choices in the order of the numbers that were given out. */
  options?: string[] | undefined;
  /** Values this device has offered already; the name with "!" stands for "and Loxone could set it". */
  channels?: ReadonlySet<string>;
  /** Media player: which of switching on (128) and off (256) it has ever offered. */
  power?: number | undefined;
}

interface Part { category: Category; channels: Channel[]; value?: (s: HaState) => ItemValue | null; sensitive?: boolean; power?: number | undefined }
type Describe = (s: HaState, known: Known) => Part;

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

/** The choices a device offers right now. */
export function optionsOf(s: HaState): string[] | undefined {
  const list = s.attributes[domainOf(s.entity_id) === 'media_player' ? 'source_list' : 'options'];
  return Array.isArray(list) ? list.map(String) : undefined;
}
/** Numbers that were given out once keep their meaning; new options are appended. */
export const mergeOptions = (saved: string[] | undefined, now: string[]): string[] => (saved ? [...saved, ...now.filter((o) => !saved.includes(o))] : now);

const select = (domain: string): Describe => (s, { options: saved }) => {
  const now = optionsOf(s) ?? [];
  const options = mergeOptions(saved, now);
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

/** Loxone never gets an empty text, so without this sign the last title would stay there. */
const NOTHING = '-';
/** A title from outside as one short line; control characters would be refused on the way to Loxone. */
const line = (s: string): string => [...s.replace(/[\u0000-\u001f\u007f\s]+|\p{Cs}/gu, ' ').trim()].slice(0, 200).join('') || NOTHING;

/** TV, amplifier, speaker. */
const media: Describe = (s, known) => {
  const f = features(s);
  const had = (ch: string): boolean => !!known.channels?.has(ch);
  const off = (x: HaState): boolean => x.state === 'off' || x.state === 'standby';
  const call = (service: string, data?: Record<string, unknown>): ServiceCall => ({ domain: 'media_player', service, ...(data ? { data } : {}) });
  const key = (ch: string, flag: number, service: string): Channel[] => (f & flag || had(ch) ? [pulse(ch, 'media_player', service)] : []);
  const now = optionsOf(s) ?? [];
  const sources = mergeOptions(known.options, now);
  // Without a list, for example while it is off, the device itself decides whether it knows the source.
  const choose = (o: string | undefined): ServiceCall | null => (o !== undefined && (now.length ? now : sources).includes(o) ? call('select_source', { source: o }) : null);
  const source = (x: HaState): string | null => (typeof x.attributes.source === 'string' ? x.attributes.source : null);
  // A player that is off and reports no ability at all tells nothing about whether it can be switched.
  const power = f ? (known.power ?? 0) | (f & 384) : known.power;
  const switchable = power !== undefined ? power > 0 : had('on!') || off(s) || DEAD.has(s.state);
  const can = (x: HaState, bit: number): boolean => !!((features(x) || (power ?? 384)) & bit);
  return {
    category: 'media', power,
    channels: [
      // Many TVs can be switched off but not on again.
      digital('on', live((x) => (off(x) ? 0 : 1)), switchable ? (v, x) => (can(x, v ? 128 : 256) ? call(v ? 'turn_on' : 'turn_off') : null) : undefined),
      ...(f & 4 || had('volume') ? [pct('volume', (x) => { const v = attr(x, 'volume_level'); return v === null ? null : Math.round(clamp(v, 0, 1) * 100); }, (v) => call('volume_set', { volume_level: round(clamp(Number(v), 0, 100) / 100, 2) }))] : []),
      ...key('volumeUp', 4 | 1024, 'volume_up'), ...key('volumeDown', 4 | 1024, 'volume_down'),
      ...(f & 8 || had('mute') ? [digital('mute', live((x) => (typeof x.attributes.is_volume_muted === 'boolean' ? Number(x.attributes.is_volume_muted) : null)), (v) => call('volume_mute', { is_volume_muted: !!Number(v) }))] : []),
      digital('playing', is('playing', 'buffering')),
      ...key('play', 16384, 'media_play'), ...key('pause', 1, 'media_pause'), ...key('stop', 4096, 'media_stop'),
      ...key('previous', 16, 'media_previous_track'), ...key('next', 32, 'media_next_track'),
      ...((f & 2048 && sources.length) || had('source') ? [
        { ch: 'source', type: 'analog' as const, min: 1, max: Math.max(1, sources.length), tol: 0, read: live((x: HaState) => { const i = sources.indexOf(source(x) ?? ''); return i < 0 ? null : i + 1; }), write: (v: V) => choose(sources[Math.round(Number(v)) - 1]) },
        { ch: 'sourceName', type: 'text' as const, tol: 0, read: live(source), write: (v: V) => choose(String(v)) },
      ] : []),
      { ch: 'title', type: 'text', tol: 0, read: live((x) => (off(x) || x.state === 'idle' ? NOTHING : line([x.attributes.media_artist, x.attributes.media_title].filter((a) => typeof a === 'string' && a).join(' – ')))) },
    ],
    value: (x) => ({ code: off(x) ? 'off' : x.state === 'playing' || x.state === 'buffering' ? 'playing' : x.state === 'paused' ? 'paused' : x.state === 'idle' ? 'idle' : 'on' }),
  };
};

/** Robots that do their round and return to their station. */
const robot = (domain: string, busy: string, bits: { start: number; pause: number; stop: number; dock: number; locate: number }, services: { start: string; dock: string }): Describe => (s) => {
  const f = features(s);
  const key = (ch: string, flag: number, service: string): Channel[] => (f & flag ? [pulse(ch, domain, service)] : []);
  return {
    category: 'robot',
    channels: [
      digital('working', is(busy)), digital('docked', is('docked')), digital('error', is('error')),
      ...(attr(s, 'battery_level') !== null ? [pct('battery', (x) => attr(x, 'battery_level'))] : []),
      ...key('start', bits.start, services.start), ...key('pause', bits.pause, 'pause'), ...key('stop', bits.stop, 'stop'), ...key('dock', bits.dock, services.dock), ...key('locate', bits.locate, 'locate'),
    ],
    value: (x) => (['docked', 'returning', 'paused', 'idle', 'error', busy].includes(x.state) ? { code: x.state } : { text: x.state }),
  };
};

const valve: Describe = (s) => {
  const f = features(s), both = (f & 3) === 3;
  const service = (name: string, data?: Record<string, unknown>): ServiceCall => ({ domain: 'valve', service: name, ...(data ? { data } : {}) });
  return {
    category: 'valve', sensitive: true,
    channels: [
      // While it moves, the value says where it is going, like the wish that Loxone has sent.
      digital('isOpen', is('open', 'opening'), both ? (v) => service(v ? 'open_valve' : 'close_valve') : undefined),
      ...(f & 4 || attr(s, 'current_position') !== null ? [pct('position', (x) => attr(x, 'current_position'), f & 4 ? (v) => service('set_valve_position', { position: Math.round(clamp(Number(v), 0, 100)) }) : undefined)] : []),
      ...(!both && f & 1 ? [pulse('open', 'valve', 'open_valve')] : []), ...(!both && f & 2 ? [pulse('close', 'valve', 'close_valve')] : []),
      ...(f & 8 ? [pulse('stop', 'valve', 'stop_valve')] : []),
    ],
    value: (x) => { const p = attr(x, 'current_position'); return { code: x.state, ...(p !== null && p > 0 && p < 100 ? { num: p, unit: '%' } : {}) }; },
  };
};

const waterHeater: Describe = (s) => {
  const f = features(s), unit = '°C';
  const temp = (k: string) => live((x) => attr(x, k));
  const modes = Array.isArray(s.attributes.operation_list) ? (s.attributes.operation_list as string[]) : [];
  return {
    category: 'climate',
    channels: [
      { ch: 'current', type: 'analog', unit, tol: 0.051, read: temp('current_temperature') },
      ...(f & 1 ? [{ ch: 'target', type: 'analog' as const, unit, min: attr(s, 'min_temp') ?? 30, max: attr(s, 'max_temp') ?? 80, tol: 0.051, read: temp('temperature'), write: (v: V): ServiceCall => ({ domain: 'water_heater', service: 'set_temperature', data: { temperature: round(Number(v), 1) } }) }] : []),
      digital('on', live((x) => (x.state === 'off' ? 0 : 1)), f & 8 ? (v) => ({ domain: 'water_heater', service: v ? 'turn_on' : 'turn_off' }) : undefined),
      { ch: 'mode', type: 'text', tol: 0, read: live((x) => x.state), ...(f & 2 ? { write: (v: V) => (modes.includes(String(v)) ? { domain: 'water_heater', service: 'set_operation_mode', data: { operation_mode: String(v) } } : null) } : {}) },
    ],
    value: (x) => { const c = attr(x, 'current_temperature'); return c === null ? { on: x.state !== 'off' } : { num: c, unit }; },
  };
};

const humidifier: Describe = (s) => {
  const min = attr(s, 'min_humidity') ?? 0, max = attr(s, 'max_humidity') ?? 100;
  return {
    category: 'climate',
    channels: [
      toggle('humidifier'),
      { ...pct('targetHumidity', (x) => attr(x, 'humidity'), (v) => ({ domain: 'humidifier', service: 'set_humidity', data: { humidity: Math.round(clamp(Number(v), min, max)) } })), min, max },
      ...(attr(s, 'current_humidity') !== null ? [pct('humidity', (x) => attr(x, 'current_humidity'))] : []),
    ],
    value: (x) => { const h = attr(x, 'current_humidity'); return h === null ? onValue(x) : { num: h, unit: '%' }; },
  };
};

const siren: Describe = (s) => {
  const f = features(s);
  return { category: 'switch', sensitive: true, channels: [(f & 3) === 3 ? toggle('siren') : digital('on', is('on')), ...((f & 3) === 2 ? [pulse('turnOff', 'siren', 'turn_off')] : []), ...((f & 3) === 1 ? [pulse('turnOn', 'siren', 'turn_on')] : [])], value: onValue };
};

const timer: Describe = () => ({
  category: 'timer',
  channels: [digital('running', is('active')), pulse('start', 'timer', 'start'), pulse('pause', 'timer', 'pause'), pulse('cancel', 'timer', 'cancel')],
  value: (x) => ({ code: x.state }),
});

const counter: Describe = (s) => {
  const min = attr(s, 'minimum'), max = attr(s, 'maximum');
  const limits = min !== null && max !== null ? { min, max } : {};
  return {
    category: 'number',
    channels: [
      { ch: 'value', type: 'analog', ...limits, tol: 0, read: live((x) => num(x.state)), write: (v) => ({ domain: 'counter', service: 'set_value', data: { value: Math.round(clamp(Number(v), min ?? -Infinity, max ?? Infinity)) } }) },
      pulse('increment', 'counter', 'increment'), pulse('decrement', 'counter', 'decrement'), pulse('reset', 'counter', 'reset'),
    ],
    value: (x) => { const v = num(x.state); return v === null ? null : { num: v }; },
  };
};

/** People and the phones that stand for them. */
const presence: Describe = () => ({
  category: 'presence',
  channels: [digital('home', is('home')), { ch: 'zone', type: 'text', tol: 0, read: live((x) => x.state) }],
  value: (x) => (x.state === 'home' ? { code: 'home' } : x.state === 'not_home' ? { code: 'away' } : { text: x.state }),
});

const count: Describe = () => ({
  category: 'sensor', channels: [{ ch: 'value', type: 'analog', tol: 0, read: live((x) => num(x.state)) }],
  value: (x) => { const v = num(x.state); return v === null ? null : { num: v }; },
});

const calendar: Describe = () => ({
  category: 'binary',
  channels: [digital('on', is('on')), { ch: 'event', type: 'text', tol: 0, read: live((x) => (x.state === 'on' && typeof x.attributes.message === 'string' ? line(x.attributes.message) : NOTHING)) }],
  value: onValue,
});

const sun: Describe = () => ({
  category: 'weather',
  channels: [
    digital('sunUp', is('above_horizon')),
    { ch: 'elevation', type: 'analog', unit: '°', tol: 0, read: live((x) => attr(x, 'elevation')) }, { ch: 'azimuth', type: 'analog', unit: '°', tol: 0, read: live((x) => attr(x, 'azimuth')) },
  ],
  value: (x) => { const e = attr(x, 'elevation'); return e === null ? null : { num: e, unit: '°' }; },
});

const DATE = String.raw`\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])`, TIME = String.raw`([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?`;
/** Date and time travel as text, the way Home Assistant writes them: 2027-01-31, 07:30:00. */
const moment = (domain: string): Describe => (s) => {
  const helper = domain === 'input_datetime';
  const kind = !helper ? domain : s.attributes.has_date === false ? 'time' : s.attributes.has_time === false ? 'date' : 'datetime';
  const valid = new RegExp(`^${kind === 'date' ? DATE : kind === 'time' ? TIME : `${DATE}[ T]${TIME}`}$`);
  return {
    category: 'text',
    channels: [{
      ch: 'text', type: 'text', tol: 0, read: live((x) => x.state),
      // A "datetime" entity answers in world time; what Loxone had sent would come back as another text.
      ...(domain === 'datetime' ? {} : { write: (v: V) => (valid.test(String(v).trim()) ? { domain, service: helper ? 'set_datetime' : 'set_value', data: { [kind]: String(v).trim() } } : null) }),
    }],
    value: (x) => ({ text: x.state }),
  };
};

/** Groups made in the configuration file. Only members that are harmless to switch together can be switched. */
const group: Describe = (s) => {
  const members = Array.isArray(s.attributes.entity_id) ? s.attributes.entity_id.map(String) : [];
  const only = (...domains: string[]): boolean => members.length > 0 && members.every((m) => domains.includes(domainOf(m)));
  const switchable = only('light', 'fan', 'switch', 'input_boolean');
  return {
    category: switchable ? 'switch' : 'binary',
    // Behind a switch there can be anything, also a gate; its name is not known here.
    sensitive: switchable && !only('light', 'fan'),
    channels: [digital('on', is('on', 'open', 'home', 'unlocked', 'problem'), switchable ? (v) => ({ domain: 'homeassistant', service: v ? 'turn_on' : 'turn_off' }) : undefined)],
    value: (x) => (x.state === 'on' || x.state === 'off' ? onValue(x) : x.state === 'not_home' ? { code: 'away' } : ['home', 'open', 'closed', 'locked', 'unlocked'].includes(x.state) ? { code: x.state } : { text: x.state }),
  };
};

const readOnly = (ch: string): Describe => () => ({ category: 'binary', channels: [digital(ch, is('on'))], value: onValue });

const DOMAINS: Record<string, Describe> = {
  media_player: media, valve, water_heater: waterHeater, humidifier, siren, remote: simpleSwitch('remote'), automation: simpleSwitch('automation'),
  vacuum: robot('vacuum', 'cleaning', { start: 8192, pause: 4, stop: 8, dock: 16, locate: 512 }, { start: 'start', dock: 'return_to_base' }),
  lawn_mower: robot('lawn_mower', 'mowing', { start: 1, pause: 2, stop: 0, dock: 4, locate: 0 }, { start: 'start_mowing', dock: 'dock' }),
  timer, counter, person: presence, device_tracker: presence, zone: count, todo: count, calendar, schedule: readOnly('on'), update: readOnly('update'), sun,
  input_datetime: moment('input_datetime'), date: moment('date'), time: moment('time'), datetime: moment('datetime'), group,
  switch: simpleSwitch('switch'), input_boolean: simpleSwitch('input_boolean'), light, cover, climate, sensor, binary_sensor: binary,
  button: press('button', 'press', 'button'), input_button: press('input_button', 'press', 'button'), scene: press('scene', 'turn_on', 'scene'), script: press('script', 'turn_on', 'button'),
  number: numberDomain('number'), input_number: numberDomain('input_number'), select: select('select'), input_select: select('input_select'),
  text: textDomain('text'), input_text: textDomain('input_text'), fan, lock, alarm_control_panel: alarm, weather,
};

/** Parts of Home Assistant that are no devices at all; showing them would only make the list longer. */
const SERVICES = new Set(['ai_task', 'conversation', 'notify', 'persistent_notification', 'stt', 'tts', 'wake_word']);

export function domainOf(entityId: string): string { return entityId.slice(0, entityId.indexOf('.')); }
export const isService = (entityId: string): boolean => SERVICES.has(domainOf(entityId));

/** The values of a device, as they are needed in `Known` the next time. */
export const channelNames = (d: HaDevice | undefined): string[] => (d?.channels ?? []).flatMap((c) => (c.write ? [c.ch, `${c.ch}!`] : [c.ch]));

export function describeEntity(s: HaState, name: string, known: Known = {}): HaDevice {
  const domain = domainOf(s.entity_id);
  const p: Part = Object.hasOwn(DOMAINS, domain) ? DOMAINS[domain]!(s, known) : { category: 'other', channels: [], value: () => null };
  const writable = p.channels.some((c) => c.write);
  return {
    category: p.category, supported: p.channels.length > 0, channels: p.channels, power: p.power,
    sensitive: p.sensitive === true || (writable && guardedDevice(p.category, name, s.entity_id.slice(s.entity_id.indexOf('.') + 1))),
    value: s.state === 'unavailable' ? { code: 'unavailable' } : s.state === 'unknown' ? null : p.value?.(s) ?? null,
  };
}

// The one place that knows how a Loxone block looks in Home Assistant.
// To support another block type, add an entry to TYPES at the end of this file.
import type { Category, ItemValue, PointType } from '../shared/types.ts';
import { parseFormat, type LoxControl } from '../loxone/structure.ts';
import { clamp, guardedDevice, num, round, UNIT_CLASS, type V } from './common.ts';

export interface LoxCommand { uuid: string; cmd: string; pulse?: boolean }

/** One MQTT entity. In `config`, "~" stands for the topic of the device. */
export interface Entity { component: string; key: string; name?: string; config: Record<string, unknown> }

export interface LoxPoint {
  ch: string; type: PointType; unit?: string; min?: number; max?: number;
  read?: () => V | null;
  write?: (v: number) => LoxCommand[];
}

export interface LoxDevice {
  category: Category;
  supported: boolean;
  /** Opens or guards the house. */
  sensitive: boolean;
  entities: Entity[];
  /** Topic name -> current payload; null = not known yet. */
  states: Record<string, () => string | null>;
  /** Topic name -> what a payload from Home Assistant does; null = not understood. */
  commands: Record<string, (payload: string) => LoxCommand[] | null>;
  points: LoxPoint[];
  value: () => ItemValue | null;
  /** State UUIDs that change the description itself, such as the list of moods. */
  shape: string[];
}

export interface Ctx {
  get(stateUuid: string | undefined): V | undefined;
  /** Small memory per block, e.g. the last colour before a lamp was switched off. */
  memory: Map<string, string>;
}

type Part = Partial<LoxDevice>;
type Describe = (c: LoxControl, x: Ctx) => Part;

const state = (c: LoxControl, x: Ctx, name: string): number | null => num(x.get(c.states[name]));
const text = (c: LoxControl, x: Ctx, name: string): string => String(x.get(c.states[name]) ?? '');
const onOff = (v: number | null): string | null => (v === null ? null : v ? 'ON' : 'OFF');
const show = (v: number | null): string | null => (v === null ? null : String(round(v)));
const parse = (p: string): Record<string, unknown> | null => {
  try { const j: unknown = JSON.parse(p); return j && typeof j === 'object' ? (j as Record<string, unknown>) : null; } catch { return null; }
};
const numeric = (p: string): number | null => num(p.trim());
/** Topic names allow only simple characters. */
export const slug = (s: string): string => s.replace(/[^A-Za-z0-9]+/g, '_');

// --- Simple blocks ----------------------------------------------------------

const switchBlock: Describe = (c, x) => {
  const on = () => state(c, x, 'active');
  const set = (v: number): LoxCommand[] => [{ uuid: c.uuid, cmd: v ? 'on' : 'off' }];
  return {
    category: 'switch',
    entities: [{ component: 'switch', key: '', config: { state_topic: '~/on', command_topic: '~/on/set' } }],
    states: { on: () => onOff(on()) },
    commands: { on: (p) => (p === 'ON' ? set(1) : p === 'OFF' ? set(0) : null) },
    points: [{ ch: 'on', type: 'digital', read: on, write: set }],
    value: () => { const v = on(); return v === null ? null : { on: v !== 0 }; },
  };
};

const pushbutton: Describe = (c, x) => {
  const press = (): LoxCommand[] => [{ uuid: c.uuid, cmd: 'pulse', pulse: true }];
  return {
    category: 'button',
    entities: [{ component: 'button', key: '', config: { command_topic: '~/press/set' } }],
    commands: { press: (p) => (p === 'PRESS' ? press() : null) },
    points: [{ ch: 'press', type: 'pulse', write: press }],
    value: () => ({ code: state(c, x, 'active') ? 'active' : 'idle' }),
  };
};

const analogBlock: Describe = (c, x) => {
  const { unit } = parseFormat(c.details.format);
  const limit = (k: string, or: number) => num(c.details[k]) ?? state(c, x, k) ?? or;
  const min = limit('min', 0), max = Math.max(limit('max', 100), min + 0.001), step = Math.max(limit('step', 1), 0.001);
  const read = () => state(c, x, 'value');
  const set = (v: number): LoxCommand[] => [{ uuid: c.uuid, cmd: String(round(clamp(v, min, max))) }];
  return {
    category: 'number',
    entities: [{ component: 'number', key: '', config: { state_topic: '~/value', command_topic: '~/value/set', min, max, step, mode: 'auto', ...(unit ? { unit_of_measurement: unit } : {}) } }],
    states: { value: () => show(read()) },
    commands: { value: (p) => { const v = numeric(p); return v === null ? null : set(v); } },
    points: [{ ch: 'value', type: 'analog', unit, min, max, read, write: set }],
    value: () => { const v = read(); return v === null ? null : { num: v, unit }; },
    shape: ['min', 'max', 'step'].map((k) => c.states[k]).filter((u) => u !== undefined),
  };
};

const infoAnalog: Describe = (c, x) => sensors(c, x, [['value', 'value', c.details.format, '']]);
const meter: Describe = (c, x) => sensors(c, x, [['actual', 'actual', c.details.actualFormat, ''], ['total', 'total', c.details.totalFormat, 'Total']]);

function sensors(c: LoxControl, x: Ctx, list: [string, string, unknown, string][]): Part {
  const all = list.filter(([, s]) => c.states[s]).map(([key, s, format, name], i) => ({ key: i ? key : '', topic: key, name, ...parseFormat(format), read: () => state(c, x, s) }));
  return {
    category: 'sensor',
    entities: all.map((e) => {
      const cls = UNIT_CLASS[e.unit];
      return {
        component: 'sensor', key: e.key, ...(e.name && e.key ? { name: e.name } : {}),
        config: {
          state_topic: `~/${e.topic}`, state_class: cls === 'energy' ? 'total' : 'measurement', suggested_display_precision: e.decimals,
          ...(e.unit ? { unit_of_measurement: e.unit === 'Lx' ? 'lx' : e.unit } : {}), ...(cls ? { device_class: cls } : {}),
        },
      };
    }),
    states: Object.fromEntries(all.map((e) => [e.topic, () => show(e.read())])),
    points: all.map((e) => ({ ch: 'value', type: 'analog' as const, unit: e.unit, read: e.read })).slice(0, 1),
    value: () => { const v = all[0]?.read() ?? null; return v === null ? null : { num: round(v, all[0]!.decimals), unit: all[0]!.unit }; },
  };
}

const infoDigital: Describe = (c, x) => {
  const words = (c.details.text ?? {}) as { on?: unknown; off?: unknown };
  const on = () => state(c, x, 'active');
  // Only claim to be a window or door if the text proves what "on" means; contacts are wired both ways.
  const open = /\b(offen|open|auf|geöffnet|gekippt)\b/i.test(String(words.on ?? ''));
  const cls = open && /fenster|window/i.test(c.name) ? 'window' : open && /tür|tuer|door|tor\b/i.test(c.name) ? 'door' : null;
  return {
    category: 'binary',
    entities: [{ component: 'binary_sensor', key: '', config: { state_topic: '~/on', ...(cls ? { device_class: cls } : {}) } }],
    states: { on: () => onOff(on()) },
    points: [{ ch: 'on', type: 'digital', read: on }],
    value: () => {
      const v = on();
      if (v === null) return null;
      const w = v ? words.on : words.off;
      return typeof w === 'string' && w ? { text: w } : { on: v !== 0 };
    },
  };
};

const infoText: Describe = (c, x) => {
  const read = () => { const s = c.states.text ?? c.states.textAndIcon; return s ? String(x.get(s) ?? '') : ''; };
  return {
    category: 'text',
    // Home Assistant accepts at most 255 characters as a state.
    entities: [{ component: 'sensor', key: '', config: { state_topic: '~/text' } }],
    states: { text: () => read().slice(0, 255) },
    points: [{ ch: 'text', type: 'text', read }],
    value: () => ({ text: read() }),
  };
};

const textInput: Describe = (c, x) => {
  const read = () => text(c, x, 'text');
  return {
    category: 'text',
    entities: [{ component: 'text', key: '', config: { state_topic: '~/text', command_topic: '~/text/set', max: 255 } }],
    states: { text: () => read().slice(0, 255) },
    commands: { text: (p) => (p && p.length <= 255 ? [{ uuid: c.uuid, cmd: p }] : null) },
    points: [{ ch: 'text', type: 'text', read }],
    value: () => ({ text: read() }),
  };
};

/** Gives every option a unique label and translates between label and id. */
function choice(list: [id: string, name: string][]): { labels: string[]; label(id: string): string | null; id(label: string): string | null } {
  const used = new Set<string>();
  const pairs = list.map(([id, name]) => {
    let l = name.trim() || id;
    if (used.has(l)) l = `${l} (${id})`;
    used.add(l);
    return [id, l] as const;
  });
  return { labels: pairs.map((p) => p[1]), label: (id) => pairs.find((p) => p[0] === id)?.[1] ?? null, id: (l) => pairs.find((p) => p[1] === l)?.[0] ?? null };
}

const radio: Describe = (c, x) => {
  const outputs = Object.entries((c.details.outputs ?? {}) as Record<string, unknown>).map(([id, n]): [string, string] => [id, String(n)]);
  const allOff = typeof c.details.allOff === 'string' && c.details.allOff ? c.details.allOff : '';
  const o = choice([...(allOff ? [['0', allOff] as [string, string]] : []), ...outputs]);
  const read = () => { const v = state(c, x, 'activeOutput'); return v === null ? null : o.label(String(v)); };
  const set = (id: string): LoxCommand[] => [{ uuid: c.uuid, cmd: id === '0' ? 'reset' : id }];
  return {
    category: 'select',
    entities: [{ component: 'select', key: '', config: { state_topic: '~/option', command_topic: '~/option/set', options: o.labels } }],
    states: { option: () => read() ?? 'None' },
    commands: { option: (p) => { const id = o.id(p); return id === null ? null : set(id); } },
    points: [{ ch: 'option', type: 'text', read }],
    value: () => { const v = read(); return v === null ? null : { text: v }; },
  };
};

// --- Lights -----------------------------------------------------------------

interface Lamp {
  modes: string[]; extra?: Record<string, unknown>;
  /** Brightness 0..100, null while unknown. */
  level(): number | null;
  payload(): Record<string, unknown> | null;
  command(p: Record<string, unknown>): LoxCommand[] | null;
  set(level: number): LoxCommand[];
}

function dimmerLamp(c: LoxControl, x: Ctx): Lamp {
  const min = () => state(c, x, 'min') ?? 0, max = () => state(c, x, 'max') ?? 100;
  const level = () => { const p = state(c, x, 'position'); return p === null ? null : clamp(round(p, 1), 0, 100); };
  const set = (v: number): LoxCommand[] => [{ uuid: c.uuid, cmd: v <= 0 ? 'off' : String(round(clamp(v, Math.max(min(), 1), max()))) }];
  return {
    modes: ['brightness'], level, set,
    payload: () => { const l = level(); return l === null ? null : { state: l > 0 ? 'ON' : 'OFF', brightness: Math.round(l), color_mode: 'brightness' }; },
    command: (p) => {
      if (p.state === 'OFF') return set(0);
      const b = num(p.brightness);
      if (b !== null) return set(b);
      return p.state === 'ON' ? [{ uuid: c.uuid, cmd: 'on' }] : null;
    },
  };
}

function colorLamp(c: LoxControl, x: Ctx): Lamp {
  const type = String(c.details.pickerType ?? 'Rgb');
  const white = type !== 'Rgb', colour = type !== 'TunableWhite';
  const read = () => {
    const s = text(c, x, 'color');
    const m = /^(hsv|temp)\(([\d.]+),([\d.]+)(?:,([\d.]+))?\)/.exec(s);
    if (!m) return null;
    const [a, b, d] = [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)];
    const now = m[1] === 'hsv' ? { h: a, s: b, v: d } : { v: a, k: b };
    if (now.v > 0) x.memory.set(c.uuid, s);
    return now;
  };
  const last = () => {
    const m = /^(hsv|temp)\(([\d.]+),([\d.]+)(?:,([\d.]+))?\)/.exec(x.memory.get(c.uuid) ?? '');
    if (!m) return colour ? { h: 0, s: 0, v: 100 } : { v: 100, k: 2700 };
    return m[1] === 'hsv' ? { h: Number(m[2]), s: Number(m[3]), v: Number(m[4]) } : { v: Number(m[2]), k: Number(m[3]) };
  };
  const send = (n: { h?: number; s?: number; v: number; k?: number }): LoxCommand[] => {
    const v = Math.round(clamp(n.v, 0, 100));
    return [{ uuid: c.uuid, cmd: n.k !== undefined ? `temp(${v},${Math.round(clamp(n.k, 2700, 6500))})` : `hsv(${Math.round(n.h!)},${Math.round(n.s!)},${v})` }];
  };
  const set = (v: number) => { read(); return send({ ...last(), v }); };
  return {
    modes: [...(colour ? ['hs'] : []), ...(white ? ['color_temp'] : [])],
    ...(white ? { extra: { color_temp_kelvin: true, min_kelvin: 2700, max_kelvin: 6500 } } : {}),
    level: () => read()?.v ?? null,
    set,
    payload: () => {
      const n = read();
      if (!n) return null;
      const base = { state: n.v > 0 ? 'ON' : 'OFF', brightness: Math.round(n.v) };
      return 'k' in n ? { ...base, color_mode: 'color_temp', color_temp: n.k } : { ...base, color_mode: 'hs', color: { h: n.h, s: n.s } };
    },
    command: (p) => {
      const now = read();
      if (p.state === 'OFF') return set(0);
      if (p.state !== 'ON') return null;
      const old = last();
      const v = num(p.brightness) ?? (now?.v || old.v || 100);
      const col = p.color as { h?: unknown; s?: unknown } | undefined;
      const k = num(p.color_temp);
      if (k !== null && white) return send({ v, k });
      const h = num(col?.h), s = num(col?.s);
      if (h !== null && s !== null && colour) return send({ h: clamp(h, 0, 360), s: clamp(s, 0, 100), v });
      return send({ ...old, v });
    },
  };
}

function lampParts(l: Lamp, topic: string, key: string, name?: string): Pick<LoxDevice, 'entities' | 'states' | 'commands'> {
  return {
    entities: [{ component: 'light', key, ...(name ? { name } : {}), config: { schema: 'json', state_topic: `~/${topic}`, command_topic: `~/${topic}/set`, brightness: l.modes[0] !== 'onoff', brightness_scale: 100, supported_color_modes: l.modes, ...l.extra } }],
    states: { [topic]: () => { const p = l.payload(); return p && JSON.stringify(p); } },
    commands: { [topic]: (p) => { const j = parse(p); return j && l.command(j); } },
  };
}

const lampBlock = (make: (c: LoxControl, x: Ctx) => Lamp): Describe => (c, x) => {
  const l = make(c, x);
  return {
    category: 'light', ...lampParts(l, 'light', ''),
    points: [
      { ch: 'on', type: 'digital', read: () => { const v = l.level(); return v === null ? null : v > 0 ? 1 : 0; }, write: (v) => (v ? l.command({ state: 'ON' }) ?? [] : l.set(0)) },
      { ch: 'brightness', type: 'analog', unit: '%', min: 0, max: 100, read: l.level, write: l.set },
    ],
    value: () => { const v = l.level(); return v === null ? null : { on: v > 0, ...(v > 0 ? { num: Math.round(v), unit: '%' } : {}) }; },
  };
};

const lightController: Describe = (c, x) => {
  let list: [string, string][] = [];
  try { list = (JSON.parse(text(c, x, 'moodList') || '[]') as { id: unknown; name: unknown }[]).map((m) => [String(m.id), String(m.name)]); } catch { /* shown without moods */ }
  // "Off" has the id 778 in current versions and 0 in the documentation.
  const offId = list.some(([id]) => id === '778') || !list.some(([id]) => id === '0') ? '778' : '0';
  const isOff = (id: string) => id === '0' || id === '778';
  const moods = choice(list);
  const active = (): string[] | null => { try { return (JSON.parse(text(c, x, 'activeMoods')) as unknown[]).map(String); } catch { return null; } };
  const masterId = typeof c.details.masterValue === 'string' ? c.details.masterValue : '';
  const masterCtl = c.subs.find((s) => s.uuid === masterId);
  const master = masterCtl ? dimmerLamp(masterCtl, x) : null;
  const change = (id: string): LoxCommand[] => [{ uuid: c.uuid, cmd: `changeTo/${id}` }];
  const isOn = () => {
    const a = active();
    if (a === null) return null;
    const on = a.some((id) => !isOff(id)) || (master?.level() ?? 0) > 0;
    if (on && a.length === 1 && !isOff(a[0]!)) x.memory.set(c.uuid, a[0]!);
    return on;
  };
  const mood = () => { const a = active(); return a?.length === 1 ? moods.label(a[0]!) : null; };
  const turnOn = (): LoxCommand[] => {
    const id = [x.memory.get(c.uuid), ...list.map(([i]) => i)].find((i) => i !== undefined && !isOff(i) && list.some(([l]) => l === i));
    return id ? change(id) : master ? master.set(100) : [];
  };
  const main: Lamp = {
    modes: [master ? 'brightness' : 'onoff'], level: () => master?.level() ?? null,
    set: (v) => (v <= 0 ? change(offId) : [...(isOn() ? [] : turnOn()), ...(master ? master.set(v) : [])]),
    payload: () => { const on = isOn(); return on === null ? null : { state: on ? 'ON' : 'OFF', color_mode: master ? 'brightness' : 'onoff', ...(master ? { brightness: Math.round(master.level() ?? 0) } : {}) }; },
    command: (p) => {
      if (p.state === 'OFF') return change(offId);
      if (p.state !== 'ON') return null;
      const b = num(p.brightness);
      return b !== null ? main.set(b) : isOn() ? [] : turnOn();
    },
  };
  const parts = [lampParts(main, 'light', '')];
  for (const s of c.subs) {
    if (s === masterCtl || s.uuid === c.details.masterColor) continue;
    const id = slug(s.uuid.split('/').pop()!);
    if (s.type === 'Dimmer' || s.type === 'EIBDimmer') parts.push(lampParts(dimmerLamp(s, x), id, id, s.name));
    else if (s.type === 'ColorPickerV2') parts.push(lampParts(colorLamp(s, x), id, id, s.name));
    else if (s.type === 'Switch') {
      const on = () => state(s, x, 'active');
      parts.push(lampParts({
        modes: ['onoff'], level: () => null, set: (v) => [{ uuid: s.uuid, cmd: v ? 'on' : 'off' }],
        payload: () => { const v = on(); return v === null ? null : { state: v ? 'ON' : 'OFF', color_mode: 'onoff' }; },
        command: (p) => (p.state === 'ON' || p.state === 'OFF' ? [{ uuid: s.uuid, cmd: p.state === 'ON' ? 'on' : 'off' }] : null),
      }, id, id, s.name));
    }
  }
  if (list.length) {
    parts.push({
      entities: [{ component: 'select', key: 'mood', name: 'Mood', config: { state_topic: '~/mood', command_topic: '~/mood/set', options: moods.labels, icon: 'mdi:palette' } }],
      // "None" is how Home Assistant is told that no single option applies.
      states: { mood: () => (active() === null ? null : mood() ?? 'None') },
      commands: { mood: (p) => { const id = moods.id(p); return id === null ? null : change(id); } },
    });
  }
  return {
    category: 'light',
    entities: parts.flatMap((p) => p.entities), states: Object.assign({}, ...parts.map((p) => p.states)), commands: Object.assign({}, ...parts.map((p) => p.commands)),
    points: [
      { ch: 'on', type: 'digital', read: () => { const v = isOn(); return v === null ? null : v ? 1 : 0; }, write: (v) => (v ? turnOn() : change(offId)) },
      ...(master ? [{ ch: 'brightness', type: 'analog' as const, unit: '%', min: 0, max: 100, read: master.level, write: main.set }] : []),
      ...(list.length ? [{ ch: 'mood', type: 'text' as const, read: mood }] : []),
    ],
    value: () => { const on = isOn(); const m = mood(); return on === null ? null : { on, ...(on && m ? { text: m } : {}) }; },
    shape: [c.states.moodList].filter((u) => u !== undefined),
  };
};

// --- Shades and gates -------------------------------------------------------

interface CoverSpec {
  cls: string; up: string; down: string;
  /** 0 = closed, 100 = open. */
  position(): number | null;
  moving(): number;
  setPosition?: (v: number) => LoxCommand[];
  tilt?: { read(): number | null; set(v: number): LoxCommand[] };
}

function cover(c: LoxControl, s: CoverSpec): Part {
  const cmd = (x: string): LoxCommand[] => [{ uuid: c.uuid, cmd: x }];
  const word = () => {
    const m = s.moving(), p = s.position();
    return m > 0 ? 'opening' : m < 0 ? 'closing' : p === null ? null : p <= 0 ? 'closed' : 'open';
  };
  const set = s.setPosition;
  const tilt = s.tilt;
  return {
    category: 'cover',
    entities: [{
      component: 'cover', key: '', config: {
        device_class: s.cls, state_topic: '~/state', command_topic: '~/move/set', position_topic: '~/position',
        ...(set ? { set_position_topic: '~/position/set' } : {}),
        ...(tilt ? { tilt_status_topic: '~/tilt', tilt_command_topic: '~/tilt/set' } : {}),
      },
    }],
    states: {
      state: word, position: () => show(s.position()),
      ...(tilt ? { tilt: () => show(tilt.read()) } : {}),
    },
    commands: {
      move: (p) => (p === 'OPEN' ? cmd(s.up) : p === 'CLOSE' ? cmd(s.down) : p === 'STOP' ? cmd('stop') : null),
      ...(set ? { position: (p: string) => { const v = numeric(p); return v === null ? null : set(clamp(v, 0, 100)); } } : {}),
      ...(tilt ? { tilt: (p: string) => { const v = numeric(p); return v === null ? null : tilt.set(clamp(v, 0, 100)); } } : {}),
    },
    points: [
      { ch: 'position', type: 'analog', unit: '%', min: 0, max: 100, read: s.position, ...(set ? { write: set } : {}) },
      ...(tilt ? [{ ch: 'tilt', type: 'analog' as const, unit: '%', min: 0, max: 100, read: tilt.read, write: tilt.set }] : []),
      { ch: 'open', type: 'pulse', write: () => cmd(s.up) }, { ch: 'close', type: 'pulse', write: () => cmd(s.down) }, { ch: 'stop', type: 'pulse', write: () => cmd('stop') },
    ],
    value: () => {
      const w = word(), p = s.position();
      return w === null ? null : { code: w, ...(p !== null && p > 0 && p < 100 ? { num: Math.round(p), unit: '%' } : {}) };
    },
  };
}

const jalousie: Describe = (c, x) => {
  const kind = num(c.details.animation) ?? 0;
  // Loxone counts how far the shade is down, Home Assistant how far it is open.
  const inverted = (n: string) => () => { const v = state(c, x, n); return v === null ? null : Math.round(100 - clamp(v, 0, 1) * 100); };
  return cover(c, {
    cls: kind === 0 ? 'blind' : kind === 1 ? 'shutter' : [2, 4, 5].includes(kind) ? 'curtain' : 'shade', up: 'FullUp', down: 'FullDown',
    position: inverted('position'), moving: () => (state(c, x, 'up') ? 1 : state(c, x, 'down') ? -1 : 0),
    setPosition: (v) => [{ uuid: c.uuid, cmd: `manualPosition/${Math.round(100 - v)}` }],
    ...(kind === 0 && c.states.shadePosition ? { tilt: { read: inverted('shadePosition'), set: (v: number): LoxCommand[] => [{ uuid: c.uuid, cmd: `manualLamelle/${Math.round(100 - v)}` }] } } : {}),
  });
};

const gate: Describe = (c, x) => ({
  ...cover(c, {
    cls: /gara/i.test(c.name) ? 'garage' : 'gate', up: 'open', down: 'close',
    position: () => { const v = state(c, x, 'position'); return v === null ? null : Math.round(clamp(v, 0, 1) * 100); },
    moving: () => Math.sign(state(c, x, 'active') ?? 0),
  }),
  sensitive: true,
});

// --- Heating ----------------------------------------------------------------

const roomController: Describe = (c, x) => {
  const op = () => state(c, x, 'operatingMode');
  // 0-2: timer (both, heating, cooling), 3-5: manual (both, heating, cooling), -1: off
  const NAMES: Record<string, string> = { '0': 'auto', '1': 'auto', '2': 'auto', '3': 'heat_cool', '4': 'heat', '5': 'cool', '-1': 'off' };
  const mode = () => {
    const o = op();
    if (o !== null && o >= 0 && o <= 2) x.memory.set(c.uuid, String(o));
    return o === null ? null : NAMES[String(o)] ?? null;
  };
  const target = () => state(c, x, 'tempTarget'), current = () => state(c, x, 'tempActual');
  const setTemp = (v: number): LoxCommand[] => {
    const t = round(clamp(v, 5, 40), 1);
    return [{ uuid: c.uuid, cmd: (op() ?? 0) >= 3 ? `setManualTemperature/${t}` : `setComfortTemperature/${t}` }];
  };
  const setMode: Record<string, () => string> = { auto: () => { mode(); return x.memory.get(c.uuid) ?? '0'; }, heat_cool: () => '3', heat: () => '4', cool: () => '5' };
  return {
    category: 'climate',
    entities: [{
      component: 'climate', key: '', config: {
        current_temperature_topic: '~/current', temperature_state_topic: '~/target', temperature_command_topic: '~/target/set',
        mode_state_topic: '~/mode', mode_command_topic: '~/mode/set', modes: [...Object.keys(setMode), ...(op() === -1 ? ['off'] : [])],
        min_temp: 5, max_temp: 40, temp_step: 0.5, precision: 0.1, temperature_unit: 'C',
      },
    }],
    states: { current: () => show(current()), target: () => show(target()), mode },
    commands: {
      target: (p) => { const v = numeric(p); return v === null ? null : setTemp(v); },
      mode: (p) => { const m = Object.hasOwn(setMode, p) ? setMode[p] : undefined; return m ? [{ uuid: c.uuid, cmd: `setOperatingMode/${m()}` }] : null; },
    },
    points: [
      { ch: 'current', type: 'analog', unit: '°C', read: current },
      { ch: 'target', type: 'analog', unit: '°C', min: 5, max: 40, read: target, write: setTemp },
    ],
    value: () => { const v = current(); return v === null ? null : { num: round(v, 1), unit: '°C' }; },
    shape: [c.states.operatingMode].filter((u) => u !== undefined),
  };
};

const TYPES: Record<string, Describe> = {
  Switch: switchBlock, Pushbutton: pushbutton,
  Slider: analogBlock, UpDownAnalog: analogBlock, LeftRightAnalog: analogBlock, ValueSelector: analogBlock,
  InfoOnlyAnalog: infoAnalog, Meter: meter, InfoOnlyDigital: infoDigital, InfoOnlyText: infoText, TextState: infoText, TextInput: textInput, Radio: radio,
  Dimmer: lampBlock(dimmerLamp), EIBDimmer: lampBlock(dimmerLamp), ColorPickerV2: lampBlock(colorLamp), LightControllerV2: lightController,
  Jalousie: jalousie, Gate: gate, IRoomControllerV2: roomController,
};

export const isKnownType = (type: string): boolean => Object.hasOwn(TYPES, type);

export function describe(c: LoxControl, x: Ctx): LoxDevice {
  const none: LoxDevice = {
    category: /alarm/i.test(c.type) ? 'alarm' : 'other', supported: false, sensitive: /alarm|gate|door|lock|access/i.test(c.type),
    entities: [], states: {}, commands: {}, points: [], shape: [],
    value: () => {
      for (const u of Object.values(c.states)) { const v = x.get(u); if (typeof v === 'number') return { num: round(v) }; if (v) return { text: v.slice(0, 60) }; }
      return null;
    },
  };
  if (!isKnownType(c.type)) return none;
  let d: LoxDevice;
  // A block that looks different from what the documentation says must not stop the others.
  try { d = { ...none, supported: true, sensitive: false, ...TYPES[c.type]!(c, x) }; } catch { return none; }
  if (Object.keys(d.commands).length && guardedDevice(d.category, c.name)) d.sensitive = true;
  if (c.secured || c.readOnly) {
    // Only displayed: commands would be refused.
    d.commands = {};
    d.points = d.points.map(({ write: _w, ...p }) => p);
    d.entities = d.entities.map((e) => displayOnly(e, d)).filter((e) => e !== null);
  }
  return d;
}

/** Replaces an entity that can be operated by one that only shows its state. */
function displayOnly(e: Entity, d: LoxDevice): Entity | null {
  const base = { key: e.key, ...(e.name ? { name: e.name } : {}) };
  switch (e.component) {
    case 'sensor': case 'binary_sensor': return e;
    case 'switch': return { ...base, component: 'binary_sensor', config: { state_topic: e.config.state_topic } };
    case 'light': return { ...base, component: 'binary_sensor', config: { state_topic: e.config.state_topic, value_template: '{{ value_json.state }}', device_class: 'light' } };
    case 'cover': return { ...base, component: 'sensor', config: { state_topic: '~/position', unit_of_measurement: '%' } };
    case 'climate': return { ...base, component: 'sensor', config: { state_topic: '~/current', unit_of_measurement: '°C', device_class: 'temperature', state_class: 'measurement' } };
    case 'number': return { ...base, component: 'sensor', config: { state_topic: e.config.state_topic, ...(e.config.unit_of_measurement ? { unit_of_measurement: e.config.unit_of_measurement } : {}) } };
    case 'select': case 'text': return { ...base, component: 'sensor', config: { state_topic: e.config.state_topic } };
    default: void d; return null;
  }
}

// Clickable draft: the whole UI with sample data, no server. Never part of the release build.
import type {
  AppState, Candidate, Category, ExportInfo, Item, ItemDetails, LiveMessage, Meta, OwnInput, PointInfo, PreviewLine, Settings, TestResult, Todo, Way,
} from '../src/shared/types.ts';
import { ApiError, type Api } from './api.ts';

const item = (id: string, source: Item['source'], name: string, room: string, category: Category, value: Item['value'], more: Partial<Item> = {}): Item => ({
  id, source, name, room, category, type: category, value, selected: false, direction: source === 'loxone' ? 'toHa' : 'toLoxone',
  sensitive: false, status: more.selected ? 'ok' : 'off', isNew: false, ...more,
});

function sample(): Item[] {
  return [
    item('lox:1', 'loxone', 'Deckenlicht', 'Küche', 'light', { on: true, num: 60, unit: '%' }, { selected: true, direction: 'both' }),
    item('lox:2', 'loxone', 'Temperatur', 'Küche', 'sensor', { num: 21.4, unit: '°C' }, { selected: true }),
    item('lox:3', 'loxone', 'Fenster', 'Küche', 'binary', { code: 'closed' }, { isNew: true }),
    item('lox:4', 'loxone', 'Taste Steckdose', 'Küche', 'switch', { on: false }, { status: 'linked', linkedTo: 'ha:switch.kueche', direction: 'both' }),
    item('ha:switch.kueche', 'ha', 'Steckdose Kaffeemaschine', 'Küche', 'switch', { on: false }, { selected: true, direction: 'both', way: 'direct', linkedTo: 'lox:4' }),
    item('lox:5', 'loxone', 'Licht', 'Wohnzimmer', 'light', { on: true, text: 'Abend' }, { selected: true, direction: 'both' }),
    item('lox:6', 'loxone', 'Raffstore Süd', 'Wohnzimmer', 'cover', { code: 'open', num: 100, unit: '%' }, { selected: true, direction: 'both' }),
    item('lox:7', 'loxone', 'Heizung', 'Wohnzimmer', 'climate', { num: 21.8, unit: '°C' }, { direction: 'both' }),
    item('ha:switch.stehlampe', 'ha', 'Stehlampe', 'Wohnzimmer', 'switch', { on: true }, { direction: 'both' }),
    item('ha:media.tv', 'ha', 'Lichtband Fernseher', 'Wohnzimmer', 'light', { on: false }, { selected: true, direction: 'both', way: 'xml', status: 'waiting', problem: { code: 'item.noImport' } }),
    item('ha:sensor.co2', 'ha', 'Luftqualität CO₂', 'Wohnzimmer', 'sensor', { num: 612, unit: 'ppm' }),
    item('ha:weather.zuhause', 'ha', 'Wetter', 'Garten', 'weather', { num: 8.4, unit: '°C' }),
    item('ha:lock.haustuer', 'ha', 'Haustürschloss', 'Eingang', 'lock', { code: 'locked' }, { sensitive: true, direction: 'both' }),
    item('lox:8', 'loxone', 'Klingel', 'Eingang', 'button', { code: 'idle' }, { isNew: true }),
    item('lox:9', 'loxone', 'Garagentor', 'Garage', 'cover', { code: 'closed' }, { sensitive: true, direction: 'both' }),
    item('ha:sensor.wallbox', 'ha', 'Wallbox Leistung', 'Garage', 'sensor', { num: 3680, unit: 'W' }, { selected: true, way: 'xml' }),
    item('ha:switch.boiler', 'ha', 'Boiler', 'Garage', 'switch', { code: 'unavailable' }, { selected: true, way: 'xml', direction: 'both', status: 'problem', problem: { code: 'item.unavailable' } }),
    item('lox:10', 'loxone', 'Alarmanlage', 'Eingang', 'alarm', { code: 'disarmed' }, { status: 'unsupported', sensitive: true, type: 'Alarm', direction: 'none', problem: { code: 'item.unsupported', params: { type: 'Alarm' } } }),
    item('ha:media_player.tv', 'ha', 'Fernseher', 'Wohnzimmer', 'media', { code: 'playing' }, { isNew: true, direction: 'both' }),
    item('ha:media_player.verstaerker', 'ha', 'Verstärker', 'Wohnzimmer', 'media', { code: 'off' }, { selected: true, way: 'xml', direction: 'both' }),
    item('ha:vacuum.robbi', 'ha', 'Saugroboter', 'Küche', 'robot', { code: 'docked' }, { direction: 'both' }),
    item('ha:valve.garten', 'ha', 'Hauptventil', 'Garten', 'valve', { code: 'closed' }, { sensitive: true, direction: 'both' }),
    item('ha:person.anna', 'ha', 'Anna', '', 'presence', { code: 'home' }),
    item('ha:camera.hof', 'ha', 'Kamera', 'Garten', 'other', null, { status: 'unsupported', type: 'camera', direction: 'none', problem: { code: 'item.unsupported', params: { type: 'camera' } } }),
    item('ha:scene.kino', 'ha', 'Szene Kinoabend', '', 'scene', null),
    item('own:1', 'own', 'Gartenpumpe', 'Garten', 'switch', { on: false }, { selected: true, way: 'xml', direction: 'both' }),
    item('lox:11', 'loxone', 'Bewässerung Hochbeet', 'Garten', 'switch', { on: false }, { isNew: true, direction: 'both' }),
  ];
}

function many(n: number): Item[] {
  const rooms = ['Küche', 'Wohnzimmer', 'Bad', 'Schlafzimmer', 'Büro', 'Flur', 'Keller', 'Garage', 'Garten', 'Kinderzimmer'];
  const kinds: [Category, string][] = [['switch', 'Steckdose'], ['light', 'Leuchte'], ['sensor', 'Temperatur'], ['binary', 'Fenster'], ['cover', 'Rollladen']];
  return Array.from({ length: n }, (_, i) => {
    const [c, name] = kinds[i % kinds.length]!;
    return item(`${i % 3 ? 'lox' : 'ha'}:n${i}`, i % 3 ? 'loxone' : 'ha', `${name} ${i + 1}`, rooms[Math.floor(i / kinds.length) % rooms.length]!, c,
      c === 'sensor' ? { num: 18 + (i % 60) / 10, unit: '°C' } : c === 'binary' ? { code: 'closed' } : { on: i % 4 === 0 }, { selected: i % 5 < 2 && i % 3 > 0 });
  });
}

const CHANNELS: Partial<Record<Category, [string, PointInfo['type'], boolean, boolean, string?][]>> = {
  switch: [['on', 'digital', true, true]],
  light: [['on', 'digital', true, true], ['brightness', 'analog', true, true, '%'], ['colorTemp', 'analog', true, true, 'K']],
  cover: [['position', 'analog', true, true, '%'], ['open', 'pulse', false, true], ['close', 'pulse', false, true], ['stop', 'pulse', false, true]],
  climate: [['current', 'analog', true, false, '°C'], ['target', 'analog', true, true, '°C']],
  lock: [['lock', 'digital', true, true]],
  weather: [['temperature', 'analog', true, false, '°C'], ['humidity', 'analog', true, false, '%'], ['windSpeed', 'analog', true, false, 'km/h'], ['condition', 'text', true, false]],
  media: [['on', 'digital', true, true], ['volume', 'analog', true, true, '%'], ['mute', 'digital', true, true], ['playing', 'digital', true, false], ['play', 'pulse', false, true], ['pause', 'pulse', false, true], ['source', 'analog', true, true], ['title', 'text', true, false]],
  robot: [['working', 'digital', true, false], ['docked', 'digital', true, false], ['start', 'pulse', false, true], ['dock', 'pulse', false, true]],
  valve: [['isOpen', 'digital', true, true]], presence: [['home', 'digital', true, false], ['zone', 'text', true, false]],
  button: [['press', 'pulse', false, true]], scene: [['press', 'pulse', false, true]], binary: [['on', 'digital', true, false]],
};

export function demoApi(kind: string): Api {
  let items = kind === 'empty' ? [] : kind === 'many' ? [...sample(), ...many(480)] : sample();
  const settings: Settings = {
    lang: (new URLSearchParams(location.search).get('lang') as Settings['lang']) ?? 'auto', autoAdopt: false, showDiagnostic: false,
    loxone: { address: kind === 'setup' ? '' : '192.168.1.10', user: kind === 'setup' ? '' : 'homeassistant', hasPassword: kind !== 'setup', ignoreCertificate: false },
    mqtt: { mode: 'auto', host: '', port: 1883, user: '', hasPassword: false, tls: false, discoveryPrefix: 'homeassistant', baseTopic: 'loxonmqtt' },
    ha: { mode: 'auto', url: '', hasToken: false }, xml: { bridgeHost: '', httpPort: 8098, udpPort: 7777 },
  };
  let exports: ExportInfo[] = kind === 'setup' || kind === 'empty' ? [] : [
    { id: 'e1', createdAt: Date.now() - 86400_000 * 3, scope: 'all', confirmed: true, names: ['Wallbox Leistung', 'Gartenpumpe', 'Boiler'], files: [{ name: 'VIU_LoxOnMQTT_1.xml', kind: 'in', count: 3 }, { name: 'VO_LoxOnMQTT_1.xml', kind: 'out', count: 2 }] },
    { id: 'e2', createdAt: Date.now() - 600_000, scope: 'one', confirmed: false, names: ['Lichtband Fernseher'], files: [{ name: 'VIU_LoxOnMQTT_2.xml', kind: 'in', count: 3 }, { name: 'VO_LoxOnMQTT_2.xml', kind: 'out', count: 3 }] },
  ];
  let setupDone = kind !== 'setup';
  let send: (m: LiveMessage) => void = () => {};
  const down = kind === 'error';

  const meta = (): Meta => {
    const count = (f: (i: Item) => boolean) => items.filter(f).length;
    const news = count((i) => i.isNew);
    const open = exports.find((e) => !e.confirmed);
    return {
      version: '0.3.1', mode: 'app', setupDone, settings, exports, hostCandidates: ['192.168.1.20'], demo: true,
      health: {
        loxone: down ? { state: 'error', msg: { code: 'lox.badLogin' } } : { state: 'ok', detail: 'Haus Muster' },
        bridge: { state: 'ok' }, mqtt: { state: 'ok' }, ha: { state: 'ok', detail: '2026.12' },
      },
      counts: { toHa: count((i) => i.source === 'loxone' && i.selected), toLoxone: count((i) => i.source !== 'loxone' && i.selected) },
      todos: ([
        ...(down ? [{ kind: 'fix-loxone' as const, level: 'error' as const, msg: { code: 'lox.badLogin' } }] : []),
        ...(open ? [{ kind: 'import' as const, level: 'action' as const, id: open.id, msg: { code: 'todo.import', params: { names: open.names.join(', ') } } }] : []),
        ...(count((i) => i.status === 'problem') ? [{ kind: 'problems' as const, level: 'error' as const, msg: { code: 'todo.problems', params: { n: 1, names: 'Boiler' } } }] : []),
        ...(news ? [{ kind: 'new-devices' as const, level: 'info' as const, msg: { code: 'todo.newDevices', params: { n: news } } }] : []),
      ] as Todo[]).filter(() => kind !== 'fine'),
    };
  };
  const push = (changed: Item[]) => {
    const by = new Map(changed.map((i) => [i.id, i]));
    items = items.map((i) => by.get(i.id) ?? i);
    send({ t: 'items', changed, removed: [] });
    send({ t: 'meta', meta: meta() });
  };
  const get = (id: string) => items.find((i) => i.id === id)!;
  const points = (i: Item): PointInfo[] => (CHANNELS[i.category] ?? [['value', i.category === 'text' ? 'text' : 'analog', true, false] as [string, PointInfo['type'], boolean, boolean]]).map(([ch, type, readable, writable, unit]) => ({
    ch, type, readable, writable, ...(unit ? { unit } : {}), active: true, xmlPossible: type !== 'text',
    value: ch === 'on' ? { on: !!i.value?.on } : ch === 'brightness' ? { num: i.value?.on ? 60 : 0, unit: '%' } : ch === 'colorTemp' ? { num: 2700, unit: 'K' } : type === 'pulse' ? null : i.value,
    ...(i.way === 'direct' && ch === 'on' ? { target: { uuid: '1', name: 'Taste Steckdose', room: 'Küche' } } : {}),
    ...(i.selected ? { lastSent: Date.now() - 42_000, lastCommand: Date.now() - 3600_000 } : {}),
  }));

  const actions: Record<string, (b: any) => unknown> = {
    'loxone/test': (): TestResult => (down
      ? { ok: false, msg: { code: 'lox.badLogin' }, steps: [] }
      : { ok: true, msg: { code: 'test.loxOk', params: { name: 'Haus Muster' } }, steps: [{ state: 'ok', msg: { code: 'test.loxGen', params: { type: 'Miniserver Gen 2', version: '16.0' } } }, { state: 'ok', msg: { code: 'test.loxDevices', params: { n: 11 } } }] }),
    'mqtt/test': (): TestResult => ({ ok: true, msg: { code: 'test.mqttOk' }, steps: [] }),
    'ha/test': (): TestResult => ({ ok: true, msg: { code: 'test.haOk', params: { version: '2026.12' } }, steps: [] }),
    'settings/save': (b: Partial<Settings>) => {
      for (const [k, v] of Object.entries(b)) (settings as any)[k] = typeof v === 'object' ? { ...(settings as any)[k], ...v } : v;
      send({ t: 'meta', meta: meta() });
    },
    'setup/done': () => { setupDone = true; send({ t: 'meta', meta: meta() }); },
    'select/preview': (b: { add: string[]; remove: string[] }): PreviewLine[] => [...b.add.map((id) => [id, 'add'] as const), ...b.remove.map((id) => [id, 'remove'] as const)].map(([id, change]) => {
      const i = get(id);
      return { id, name: i.name, room: i.room, change, to: i.source === 'loxone' ? 'ha' : 'loxone', parts: points(i).map((p) => p.ch), sensitive: i.sensitive, ...(i.source === 'ha' && change === 'add' ? { note: { code: 'preview.byXml' } } : {}) };
    }),
    'select/apply': (b: { add: string[]; remove: string[] }) => {
      push([...b.add.map((id): Item => { const i = get(id); return { ...i, selected: true, isNew: false, ...(i.source === 'ha' ? { way: 'xml' as Way, status: 'waiting' as const, problem: { code: 'item.noExport' } } : { status: 'ok' as const }) }; }),
        ...b.remove.map((id): Item => { const { way: _w, problem: _p, linkedTo: _l, ...i } = get(id); return { ...i, selected: false, status: 'off' }; })]);
      return { exportNeeded: b.add.some((id) => id.startsWith('ha:')) };
    },
    'item/details': (b: { id: string }): ItemDetails => {
      const i = get(b.id);
      const blocks: Candidate[] = [
        { uuid: 'a', name: `Taste ${i.name}`, room: i.room, type: 'Switch', score: 80, sensitive: false },
        { uuid: 'b', name: 'Bewässerung Hochbeet', room: 'Garten', type: 'Switch', score: 5, sensitive: false },
        { uuid: '1', name: 'Taste Steckdose', room: 'Küche', type: 'Switch', score: 10, sensitive: false, ...(i.linkedTo === 'lox:4' ? {} : { usedBy: 'Steckdose Kaffeemaschine' }) },
      ];
      return {
        id: i.id, points: points(i), candidates: i.source === 'loxone' ? {} : { on: blocks, brightness: [{ uuid: 'c', name: 'Regler Helligkeit', room: i.room, type: 'Slider', score: 40, sensitive: false }] },
        ...(i.source === 'ha' ? { attributes: [{ name: 'battery_level', type: 'analog', unit: '%', value: { num: 87, unit: '%' } }, { name: 'charging', type: 'digital', unit: '', value: { on: false } }] } : {}),
        advanced: [{ label: 'adv.id', value: i.id }, { label: 'adv.type', value: i.type }],
        ...(i.source === 'own' ? { own: { id: i.id, name: i.name, room: i.room, type: 'digital', unit: '', direction: 'both', link: { kind: 'mqtt', stateTopic: 'garten/pumpe/status', commandTopic: 'garten/pumpe/set', path: '' } } satisfies OwnInput } : {}),
      };
    },
    'item/test': (b: { id: string }): TestResult => {
      const i = get(b.id);
      if (i.way === 'xml') return { ok: false, msg: { code: 'test.partly' }, steps: [{ state: 'ok', msg: { code: 'test.available' } }, { state: 'ok', msg: { code: 'test.sent' } }, { state: 'manual', msg: { code: 'test.sentManual', params: { port: 7777 } } }, { state: 'fail', msg: { code: 'test.commandNone', params: { address: 'http://192.168.1.20:8098' } } }] };
      return { ok: true, msg: { code: 'test.ok' }, steps: [{ state: 'ok', msg: { code: 'test.loxLink' } }, { state: 'ok', msg: { code: 'test.haLink' } }, { state: 'ok', msg: { code: 'test.equal' } }] };
    },
    'item/command': (b: { id: string; value: number }) => { const i = get(b.id); push([{ ...i, value: { ...i.value, on: !!b.value } }]); },
    'link/save': (b: { id: string; way: Way }) => { const { problem: _p, ...i } = get(b.id); push([{ ...i, selected: true, way: b.way, status: b.way === 'direct' ? 'ok' : 'waiting' }]); },
    'own/save': (b: OwnInput) => {
      const id = b.id ?? `own:${Date.now()}`;
      if (!b.id) items = [...items, item(id, 'own', b.name, b.room, b.type === 'digital' ? 'switch' : 'sensor', null)];
      send({ t: 'snapshot', data: { meta: meta(), items } });
      return { id };
    },
    'own/delete': (b: { id: string }) => { items = items.filter((i) => i.id !== b.id); send({ t: 'items', changed: [], removed: [b.id] }); },
    'export/plan': () => { const x = items.filter((i) => i.selected && i.way === 'xml'); return { all: x.map((i) => i.name), new: x.filter((i) => i.problem?.code === 'item.noExport' || (i.status === 'waiting' && !i.problem)).map((i) => i.name) }; },
    'export/create': (b: { scope: ExportInfo['scope']; id?: string }): ExportInfo => {
      const x = items.filter((i) => i.selected && i.way === 'xml' && (!b.id || i.id === b.id));
      const e: ExportInfo = { id: `e${Date.now()}`, createdAt: Date.now(), scope: b.scope, confirmed: false, names: x.map((i) => i.name), files: [{ name: `VIU_LoxOnMQTT_${exports.length + 1}.xml`, kind: 'in', count: x.length }, { name: `VO_LoxOnMQTT_${exports.length + 1}.xml`, kind: 'out', count: x.length }] };
      exports = [...exports, e];
      push(x.map((i) => ({ ...i, status: 'waiting', problem: { code: 'item.noImport' } })));
      return e;
    },
    'export/confirm': (b: { id: string }) => {
      const e = exports.find((x) => x.id === b.id)!;
      exports = exports.map((x) => (x.id === b.id ? { ...x, confirmed: true } : x));
      const x = items.filter((i) => e.names.includes(i.name) && i.way === 'xml').map((i): Item => { const { problem: _p, ...r } = i; return { ...r, status: 'ok' }; });
      push(x);
      return x[0] ? { check: x[0].id } : {};
    },
    'log': () => [{ time: Date.now() - 5000, level: 'info', area: 'loxone', text: 'connected' }, { time: Date.now() - 2000, level: 'warn', area: 'ha', text: 'switch.boiler is unavailable' }],
    'backup/get': () => ({ demo: true }), 'backup/restore': () => {}, 'retry': () => {}, 'seen': () => {}, 'dismiss': () => {},
  };

  return {
    live(on, online) {
      send = on;
      online(true);
      if (kind === 'loading') return;
      on({ t: 'snapshot', data: { meta: meta(), items } satisfies AppState });
      setInterval(() => {
        const i = items.find((x) => x.id === 'lox:2');
        if (i && !document.hidden) push([{ ...i, value: { num: Math.round((21 + Math.random()) * 10) / 10, unit: '°C' } }]);
      }, 3000);
    },
    async call<T>(action: string, body?: unknown): Promise<T> {
      await new Promise((r) => setTimeout(r, action.endsWith('/test') ? 500 : 60));
      const f = actions[action];
      if (!f) throw new ApiError({ code: 'ui.failed' });
      return f(body ?? {}) as T;
    },
    fileUrl: (_id, name) => `#${name}`,
  };
}

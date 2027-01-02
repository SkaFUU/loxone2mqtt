// A small Home Assistant: websocket API, registries, and an MQTT integration that understands discovery.
import * as http from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { Aedes } from 'aedes';
import mqtt, { type MqttClient } from 'mqtt';
import { WebSocketServer, type WebSocket } from 'ws';

type Json = Record<string, unknown>;

/** The MQTT broker; keeps stored messages like Mosquitto does, unless it is told to forget them. */
export class SimBroker {
  port = 0;
  user = 'mqtt';
  password = 'mqtt-geheim-7';
  /** Topic filters whose subscription is refused. */
  refuse = new Set<string>();
  /** All messages with their time of arrival. */
  log: { topic: string; payload: string; retain: boolean }[] = [];
  retained = new Map<string, string>();
  private aedes: Aedes | null = null;
  private server: Server | null = null;
  private sockets = new Set<Socket>();

  async start(port = this.port): Promise<void> {
    const a = await Aedes.createBroker({
      authenticate: (_c, u, p, done) => done(null, u === this.user && String(p) === this.password),
      authorizeSubscribe: (_c, s, done) => done(null, this.refuse.has(s.topic) ? null : s),
    });
    for (const [topic, payload] of this.retained) await new Promise<void>((r) => a.publish({ cmd: 'publish', topic, payload, qos: 1, retain: true, dup: false }, () => r()));
    a.on('publish', (p, client) => {
      if (!client && !p.topic.endsWith('/status')) return;
      if (p.topic.startsWith('$SYS')) return;
      const payload = p.payload.toString();
      this.log.push({ topic: p.topic, payload, retain: p.retain });
      if (p.retain) { if (payload) this.retained.set(p.topic, payload); else this.retained.delete(p.topic); }
    });
    this.server = createServer((s) => { this.sockets.add(s); s.on('close', () => this.sockets.delete(s)); a.handle(s); });
    await new Promise<void>((r) => this.server!.listen(port, '127.0.0.1', () => r()));
    this.port = (this.server.address() as AddressInfo).port;
    this.aedes = a;
  }
  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    const { server, aedes } = this;
    this.server = this.aedes = null;
    if (server) await new Promise<void>((r) => server.close(() => r()));
    if (aedes) await new Promise<void>((r) => aedes.close(() => r()));
  }
  async restart(forget = false): Promise<void> {
    await this.stop();
    if (forget) this.retained.clear();
    await this.start();
  }
  /** Something else on the broker publishes. */
  publish(topic: string, payload: string, retain = false): Promise<void> {
    const c = mqtt.connect(`mqtt://127.0.0.1:${this.port}`, { username: this.user, password: this.password, reconnectPeriod: 0 });
    return new Promise((resolve, reject) => {
      c.on('error', reject);
      c.on('connect', () => c.publish(topic, payload, { qos: 1, retain }, () => c.end(false, {}, () => resolve())));
    });
  }
  configs(): string[] { return [...this.retained.keys()].filter((t) => t.endsWith('/config')).sort(); }
}

export interface SimEntity { state: string; attributes: Json; platform: string; unique_id: string; id: string; device_id: string | null; area_id: string | null; entity_category: string | null; config?: Json }

export class SimHa {
  port = 0;
  token = 'sim-ha-token-1234567890';
  version = '2026.12.1';
  entities = new Map<string, SimEntity>();
  areas = new Map<string, string>();
  devices = new Map<string, { id: string; name: string; area_id: string | null }>();
  calls: { entity: string; service: string; data: Json }[] = [];
  /** Problems of discovery messages that a real Home Assistant would refuse. */
  errors: string[] = [];
  faults: { /** Entities that ignore commands. */ deaf?: Set<string>; refuse?: Set<string>; silent?: boolean; starting?: boolean; /** Time until a device reports its new state. */ delay?: number } = {};
  addresses = ['192.168.1.20'];
  supervisorMqtt: Json | null = null;
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private clients = new Map<WebSocket, Map<string, number>>();
  private mq: MqttClient | null = null;
  private broker: SimBroker | null = null;
  private topics = new Map<string, string>();
  private n = 0;

  add(id: string, state: string, attributes: Json = {}, o: { room?: string; platform?: string; unique_id?: string; category?: string; device?: string } = {}): void {
    const old = this.entities.get(id);
    this.entities.set(id, {
      state, attributes, platform: o.platform ?? 'demo', unique_id: o.unique_id ?? `u-${id}`, id: old?.id ?? `reg${++this.n}`, device_id: o.device ?? null,
      area_id: o.room ? this.area(o.room) : null, entity_category: o.category ?? null,
    });
    if (this.server) { this.changed(id); this.registry(); }
  }
  private area(name: string): string { const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_'); this.areas.set(id, name); return id; }
  remove(id: string): void { this.entities.delete(id); this.changed(id); this.registry(); }
  rename(from: string, to: string): void {
    const e = this.entities.get(from)!;
    this.entities.delete(from);
    this.entities.set(to, e);
    this.changed(from); this.changed(to); this.registry();
  }
  set(id: string, state: string, attributes: Json = {}): void {
    const e = this.entities.get(id);
    if (!e) throw new Error(`no entity ${id}`);
    e.state = state;
    Object.assign(e.attributes, attributes);
    this.changed(id);
  }
  state(id: string): string | undefined { return this.entities.get(id)?.state; }
  roomOf(id: string): string { const e = this.entities.get(id); const a = e?.area_id ?? (e?.device_id ? this.devices.get(e.device_id)?.area_id : null); return a ? this.areas.get(a) ?? '' : ''; }
  /** Entity of one of our blocks. */
  find(uniqueId: string): string | undefined { for (const [id, e] of this.entities) if (e.unique_id === uniqueId) return id; return undefined; }

  async start(broker: SimBroker | null = this.broker, port = this.port): Promise<void> {
    this.broker = broker;
    this.server = http.createServer((req, res) => {
      if (req.url === '/services/mqtt' && req.headers.authorization === `Bearer ${this.token}` && this.supervisorMqtt) { res.end(JSON.stringify({ result: 'ok', data: this.supervisorMqtt })); return; }
      res.writeHead(404).end();
    });
    this.wss = new WebSocketServer({ server: this.server });
    this.wss.on('connection', (ws) => this.accept(ws));
    await new Promise<void>((r) => this.server!.listen(port, '127.0.0.1', () => r()));
    this.port = (this.server.address() as AddressInfo).port;
    if (broker) await this.joinMqtt(broker);
  }
  async stop(): Promise<void> {
    for (const ws of this.clients.keys()) ws.terminate();
    this.clients.clear();
    this.wss?.close();
    const s = this.server;
    this.server = null;
    if (s) { s.closeAllConnections(); await new Promise<void>((r) => s.close(() => r())); }
    if (this.mq) await new Promise<void>((r) => this.mq!.end(true, {}, () => r()));
    this.mq = null;
    for (const [id, e] of this.entities) if (e.platform === 'mqtt') this.entities.delete(id);
    this.topics.clear();
  }
  dropAll(): void { for (const ws of this.clients.keys()) ws.terminate(); }
  get connections(): number { return this.clients.size; }

  // --- MQTT integration -------------------------------------------------------

  private async joinMqtt(b: SimBroker): Promise<void> {
    const c = mqtt.connect(`mqtt://127.0.0.1:${b.port}`, { username: b.user, password: b.password, reconnectPeriod: 100 });
    this.mq = c;
    c.on('error', () => {});
    c.on('message', (t, p) => this.onMqtt(t, p.toString()));
    await new Promise<void>((r) => c.once('connect', () => r()));
    await c.subscribeAsync('#', { qos: 1 });
    await c.publishAsync('homeassistant/status', 'online');
  }

  private onMqtt(topic: string, payload: string): void {
    const m = /^([^/]+(?:\/[^/]+)*?)\/([a-z_]+)\/([A-Za-z0-9_-]+)\/config$/.exec(topic);
    if (m) {
      if (topic.startsWith('homeassistant/')) this.discover(m[2]!, topic, payload);
      return;
    }
    this.topics.set(topic, payload);
    for (const [id, e] of this.entities) if (e.config && JSON.stringify(e.config).includes(topic)) this.evaluate(id, e);
  }

  private discover(component: string, topic: string, payload: string): void {
    const old = [...this.entities].find(([, e]) => e.config?._topic === topic);
    if (!payload) { if (old) this.remove(old[0]); return; }
    const c = JSON.parse(payload.replaceAll('"~/', `"${JSON.parse(payload)['~']}/`)) as Json;
    const bad = (why: string) => this.errors.push(`${topic}: ${why}`);
    const need: Record<string, string[]> = {
      switch: ['command_topic'], light: ['command_topic'], button: ['command_topic'], sensor: ['state_topic'], binary_sensor: ['state_topic'],
      select: ['command_topic', 'options'], number: ['command_topic'], cover: [], climate: [], text: ['command_topic'],
    };
    if (!need[component]) bad('unknown component');
    for (const k of need[component] ?? []) if (c[k] === undefined) bad(`${k} is missing`);
    if (component === 'number' && !(Number(c.min) < Number(c.max))) bad('min must be smaller than max');
    if (component === 'select' && new Set(c.options as string[]).size !== (c.options as string[]).length) bad('options not unique');
    if (!c.unique_id || !(c.device as Json)?.identifiers) bad('no identity');
    if ([...this.entities.values()].some((e) => e.unique_id === c.unique_id && e.config?._topic !== topic)) { bad('unique_id twice'); return; }
    c._topic = topic;
    const d = c.device as Json, did = String((d.identifiers as string[])[0]);
    this.devices.set(did, { id: did, name: String(d.name), area_id: d.suggested_area ? this.area(String(d.suggested_area)) : null });
    const friendly = c.name ? `${d.name} ${c.name}` : String(d.name);
    let id = old?.[0] ?? `${component}.${friendly.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/[^a-z0-9]+/g, '_')}`;
    while (!old && this.entities.has(id)) id += '_2';
    const e: SimEntity = old?.[1] ?? { state: 'unknown', attributes: {}, platform: 'mqtt', unique_id: String(c.unique_id), id: `reg${++this.n}`, device_id: did, area_id: null, entity_category: null };
    e.config = c;
    e.attributes = { ...e.attributes, friendly_name: friendly, ...(c.unit_of_measurement ? { unit_of_measurement: c.unit_of_measurement } : {}), ...(c.options ? { options: c.options } : {}), ...(c.device_class ? { device_class: c.device_class } : {}) };
    this.entities.set(id, e);
    this.evaluate(id, e, true);
    this.registry();
  }

  private evaluate(id: string, e: SimEntity, force = false): void {
    const c = e.config!;
    const t = (k: string): string | undefined => { const x = c[k]; return typeof x === 'string' ? this.topics.get(x) : undefined; };
    const before = JSON.stringify([e.state, e.attributes]);
    const online = ((c.availability as Json[]) ?? []).every((a) => this.topics.get(String(a.topic)) === 'online');
    const domain = id.slice(0, id.indexOf('.'));
    let s: string | undefined;
    if (domain === 'climate') {
      s = t('mode_state_topic');
      Object.assign(e.attributes, { current_temperature: Number(t('current_temperature_topic')), temperature: Number(t('temperature_state_topic')) });
    } else if (domain === 'cover') {
      s = t('state_topic');
      Object.assign(e.attributes, { current_position: Number(t('position_topic')), ...(c.tilt_status_topic ? { current_tilt_position: Number(t('tilt_status_topic')) } : {}) });
    } else if (domain === 'light') {
      const raw = t('state_topic');
      const j = raw ? (JSON.parse(raw) as Json) : undefined;
      s = j && String(j.state).toLowerCase();
      if (j) { e.attributes.brightness = j.state === 'ON' && j.brightness !== undefined ? Math.round((Number(j.brightness) / 100) * 255) : null; e.attributes.hs_color = j.color ? [(j.color as Json).h, (j.color as Json).s] : null; }
    } else if (domain === 'switch' || domain === 'binary_sensor') s = { ON: 'on', OFF: 'off' }[t('state_topic') ?? ''];
    else s = t('state_topic');
    e.state = online ? (s === undefined || s === 'None' ? 'unknown' : s) : 'unavailable';
    if (force || before !== JSON.stringify([e.state, e.attributes])) this.changed(id);
  }

  // --- Services ---------------------------------------------------------------------

  /** Somebody switches something in Home Assistant. */
  call(entity: string, service: string, data: Json = {}): void {
    const e = this.entities.get(entity);
    if (!e) return;
    if (e.config) { this.mqttCommand(e, entity, service, data); return; }
    if (this.faults.deaf?.has(entity)) return;
    const act = () => this.applyCall(e, entity, service, data);
    if (this.faults.delay) setTimeout(act, this.faults.delay); else act();
  }

  private mqttCommand(e: SimEntity, id: string, service: string, d: Json): void {
    const c = e.config!;
    const pub = (k: string, v: string) => { if (c[k]) this.mq?.publish(String(c[k]), v, { qos: 1 }); };
    const light = id.startsWith('light.');
    if (service === 'turn_on') pub('command_topic', light ? JSON.stringify({ state: 'ON', ...(d.brightness_pct !== undefined ? { brightness: d.brightness_pct } : {}), ...(d.hs_color ? { color: { h: (d.hs_color as number[])[0], s: (d.hs_color as number[])[1] } } : {}) }) : 'ON');
    else if (service === 'turn_off') pub('command_topic', light ? '{"state":"OFF"}' : 'OFF');
    else if (service === 'press') pub('command_topic', 'PRESS');
    else if (service === 'select_option') pub('command_topic', String(d.option));
    else if (service === 'set_value') pub('command_topic', String(d.value));
    else if (service === 'open_cover') pub('command_topic', 'OPEN');
    else if (service === 'close_cover') pub('command_topic', 'CLOSE');
    else if (service === 'stop_cover') pub('command_topic', 'STOP');
    else if (service === 'set_cover_position') pub('set_position_topic', String(d.position));
    else if (service === 'set_cover_tilt_position') pub('tilt_command_topic', String(d.tilt_position));
    else if (service === 'set_temperature') pub('temperature_command_topic', String(d.temperature));
    else if (service === 'set_hvac_mode') pub('mode_command_topic', String(d.hvac_mode));
  }

  private applyCall(e: SimEntity, id: string, service: string, d: Json): void {
    const a = e.attributes;
    switch (service) {
      case 'turn_on':
        if (id.startsWith('scene.') || id.startsWith('script.')) return;
        e.state = id.startsWith('media_player.') ? 'idle' : id.startsWith('water_heater.') ? 'eco' : 'on';
        if (d.brightness_pct !== undefined) a.brightness = Math.round(Number(d.brightness_pct) * 2.55); else if (id.startsWith('light.') && !a.brightness) a.brightness = 255;
        if (d.color_temp_kelvin) a.color_temp_kelvin = d.color_temp_kelvin;
        break;
      case 'turn_off': e.state = 'off'; if ('brightness' in a) a.brightness = null; break;
      case 'alarm_arm_away': e.state = 'armed_away'; break;
      case 'alarm_disarm': e.state = 'disarmed'; break;
      case 'press': return;
      case 'select_option': e.state = String(d.option); break;
      case 'set_value': e.state = String(d.value); break;
      case 'lock': e.state = 'locked'; break;
      case 'unlock': e.state = 'unlocked'; break;
      case 'open_cover': e.state = 'open'; a.current_position = 100; break;
      case 'close_cover': e.state = 'closed'; a.current_position = 0; break;
      case 'stop_cover': return;
      case 'set_cover_position': a.current_position = d.position; e.state = d.position ? 'open' : 'closed'; break;
      case 'set_cover_tilt_position': a.current_tilt_position = d.tilt_position; break;
      case 'set_temperature': a.temperature = d.temperature; break;
      case 'set_hvac_mode': e.state = String(d.hvac_mode); break;
      case 'set_percentage': a.percentage = d.percentage; e.state = d.percentage ? 'on' : 'off'; break;
      case 'volume_set': a.volume_level = d.volume_level; break;
      case 'volume_up': a.volume_level = Number(a.volume_level) + 0.05; break;
      case 'volume_down': a.volume_level = Number(a.volume_level) - 0.05; break;
      case 'volume_mute': a.is_volume_muted = d.is_volume_muted; break;
      case 'media_play': e.state = 'playing'; break;
      case 'media_pause': e.state = 'paused'; break;
      case 'media_stop': e.state = 'idle'; break;
      case 'media_next_track': case 'media_previous_track': case 'locate': return;
      case 'select_source': a.source = d.source; break;
      case 'start': e.state = id.startsWith('timer.') ? 'active' : 'cleaning'; break;
      case 'start_mowing': e.state = 'mowing'; break;
      case 'pause': e.state = 'paused'; break;
      case 'stop': case 'cancel': e.state = 'idle'; break;
      case 'return_to_base': case 'dock': e.state = 'docked'; break;
      case 'open_valve': e.state = 'open'; if ('current_position' in a) a.current_position = 100; break;
      case 'close_valve': e.state = 'closed'; if ('current_position' in a) a.current_position = 0; break;
      case 'stop_valve': return;
      case 'set_valve_position': a.current_position = d.position; e.state = d.position ? 'open' : 'closed'; break;
      case 'set_operation_mode': e.state = String(d.operation_mode); break;
      case 'set_humidity': a.humidity = d.humidity; break;
      case 'increment': e.state = String(Number(e.state) + 1); break;
      case 'decrement': e.state = String(Number(e.state) - 1); break;
      case 'reset': e.state = '0'; break;
      case 'set_datetime': e.state = String(d.datetime ?? d.date ?? d.time); break;
      default: throw new Error(`simulator does not know ${service}`);
    }
    this.changed(id);
  }

  // --- Websocket API --------------------------------------------------------------------

  private view(id: string): Json | null { const e = this.entities.get(id); return e ? { entity_id: id, state: e.state, attributes: { ...e.attributes } } : null; }
  private fire(type: string, data: Json): void {
    for (const [ws, subs] of this.clients) { const id = subs.get(type); if (id !== undefined && ws.readyState === 1) ws.send(JSON.stringify({ id, type: 'event', event: { event_type: type, data } })); }
  }
  private changed(id: string): void { this.fire('state_changed', { entity_id: id, new_state: this.view(id) }); }
  registry(): void { this.fire('entity_registry_updated', {}); }
  started(): void { this.faults.starting = false; this.fire('homeassistant_started', {}); }

  private accept(ws: WebSocket): void {
    const subs = new Map<string, number>();
    let auth = false;
    ws.on('error', () => {});
    ws.on('close', () => this.clients.delete(ws));
    ws.send(JSON.stringify({ type: 'auth_required', ha_version: this.version }));
    ws.on('message', (raw) => {
      if (this.faults.silent) return;
      const m = JSON.parse(String(raw)) as Json;
      if (!auth) {
        auth = m.type === 'auth' && m.access_token === this.token;
        ws.send(JSON.stringify({ type: auth ? 'auth_ok' : 'auth_invalid', ha_version: this.version }));
        if (auth) this.clients.set(ws, subs); else ws.close();
        return;
      }
      const ok = (result: unknown = null) => ws.send(JSON.stringify({ id: m.id, type: 'result', success: true, result }));
      const no = (message: string) => ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'x', message } }));
      switch (m.type) {
        case 'ping': ws.send(JSON.stringify({ id: m.id, type: 'pong' })); return;
        case 'subscribe_events': subs.set(String(m.event_type), Number(m.id)); return ok();
        case 'get_config': return ok({ state: this.faults.starting ? 'STARTING' : 'RUNNING', version: this.version });
        case 'get_states': return ok([...this.entities.keys()].map((id) => this.view(id)));
        case 'network': return ok({ adapters: [{ enabled: true, default: true, ipv4: this.addresses.map((address) => ({ address })) }] });
        case 'config/area_registry/list': return ok([...this.areas].map(([area_id, name]) => ({ area_id, name })));
        case 'config/device_registry/list': return ok([...this.devices.values()]);
        case 'config/entity_registry/list': return ok([...this.entities].map(([entity_id, e]) => ({ entity_id, id: e.id, unique_id: e.unique_id, platform: e.platform, device_id: e.device_id, area_id: e.area_id, entity_category: e.entity_category, hidden_by: null, disabled_by: null })));
        case 'call_service': {
          const entity = String((m.target as Json).entity_id);
          this.calls.push({ entity, service: `${m.domain}.${m.service}`, data: (m.service_data as Json) ?? {} });
          if (this.faults.refuse?.has(entity)) return no('device refuses');
          if (!this.entities.has(entity)) return no('not found');
          this.call(entity, String(m.service), (m.service_data as Json) ?? {});
          return ok();
        }
        default: return no(`unknown command ${String(m.type)}`);
      }
    });
  }
}

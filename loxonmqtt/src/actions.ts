// Everything the web UI can ask the bridge to do.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import type {
  Candidate, ExportFile, ExportInfo, Item, ItemDetails, Msg, PointInfo, PreviewLine, Settings, TestResult, Way,
} from './shared/types.ts';
import { HA, LOX, OWN, xmlCapable, type Bridge, type End } from './app.ts';
import { cleanConfig, cleanOwn, newKey, validPort, validTopic, type Link, type StoredExport } from './config.ts';
import { haSocketUrl } from './ha/client.ts';
import { parseAddress } from './loxone/protocol.ts';
import { blockPort, similarity } from './mapping/blocks.ts';
import { attributesOf } from './mapping/attributes.ts';
import { ownDrivesOther, ownNeedsConfirm, pointValue } from './mapping/common.ts';
import { slug } from './mapping/loxone.ts';
import { isPlainTopic } from './own.ts';
import { errText, hideSecret, logger, logLines } from './util/log.ts';
import { StorageError } from './util/store.ts';
import { LinkError } from './util/supervisor.ts';
import { inputPoints, inputTemplate, outputPoints, outputTemplate, type TemplatePoint } from './xml/templates.ts';
import { de } from '../ui/texts/de.ts';
import { en } from '../ui/texts/en.ts';

const log = logger('ui');
const MODELS: Record<number, string> = { 0: 'Miniserver Gen 1', 1: 'Miniserver Go Gen 1', 2: 'Miniserver Gen 2', 3: 'Miniserver Go Gen 2', 4: 'Miniserver Compact' };

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const text = (v: unknown, max = 500): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
const fail = (code: string, params?: Msg['params']): never => { throw new LinkError({ code, ...(params ? { params } : {}) }); };

/** Where a password or token would go; empty = nowhere. */
const loxTarget = (c: { address: string }): string => { const a = parseAddress(c.address); return a ? JSON.stringify(a) : ''; };
const mqttTarget = (c: { host: string; port: number; tls: boolean }): string => (c.host ? JSON.stringify([c.host.toLowerCase(), c.port, c.tls]) : '');
const haTarget = (c: { url: string }): string => haSocketUrl(c.url) ?? '';
const moved = (from: string, to: string): boolean => to !== '' && from !== to;

export interface Caller { /** Language of the browser. */ lang: 'de' | 'en' }

/** Turns whatever went wrong into a message a person can act on. */
export function errorMsg(b: Bridge, e: unknown): Msg {
  if (e instanceof LinkError) return e.msg;
  if (e instanceof StorageError || /^(EACCES|EROFS|EPERM|ENOSPC)$/.test(String((e as { code?: string })?.code))) return { code: 'store.readOnly', params: { dir: b.opt.dir } };
  log.error(`Unexpected error: ${errText(e)}`);
  return { code: 'ui.failed' };
}

export class Actions {
  private readonly b: Bridge;
  constructor(b: Bridge) { this.b = b; }

  async run(action: string, body: unknown, who: Caller): Promise<unknown> {
    const f = Object.hasOwn(this.table, action) ? this.table[action] : undefined;
    if (!f) return fail('ui.failed');
    const r = await f(obj(body), who);
    // The answer must not overtake what it has changed.
    this.b.flush();
    return r ?? null;
  }

  private readonly table: Record<string, (b: Raw, who: Caller) => unknown> = {
    'loxone/test': (x) => this.tried(() => this.testLoxone(x)),
    'mqtt/test': (x) => this.tried(() => this.testMqtt(x)),
    'ha/test': (x) => this.tried(() => this.testHa(x)),
    'settings/save': (x) => this.saveSettings(x),
    'setup/done': () => { this.b.cfg.setupDone = true; this.b.save(); this.b.changedAll(); },
    'select/preview': (x) => this.preview(ids(x.add), ids(x.remove)),
    'select/apply': (x) => this.select(ids(x.add), ids(x.remove), new Set(ids(x.confirmed))),
    'item/details': (x) => this.details(text(x.id)),
    'item/test': (x) => this.test(text(x.id)),
    'item/command': (x) => this.command(text(x.id), text(x.ch), x.value),
    'link/save': (x) => this.link(text(x.id), x.way === 'direct' ? 'direct' : 'xml', x.points, x.confirmed === true),
    'own/save': (x) => this.ownSave(x),
    'own/delete': (x) => this.ownDelete(text(x.id)),
    'export/plan': () => ({ new: this.exportable('new').map(([, l]) => l.name), all: this.exportable('all').map(([, l]) => l.name) }),
    'export/create': (x, who) => this.export(x.scope === 'one' || x.scope === 'all' ? x.scope : 'new', text(x.id), who),
    'export/confirm': (x) => this.confirm(text(x.id)),
    'retry': (x) => { const p = { loxone: this.b.lox, mqtt: this.b.mqtt, ha: this.b.ha }[text(x.part)]; p?.retry(); },
    'seen': () => this.b.markSeen(),
    'dismiss': (x) => { const k = text(x.kind, 40); if (k && !this.b.cfg.dismissed.includes(k)) { this.b.cfg.dismissed.push(k); this.b.save(); this.b.changedAll(); } },
    'log': () => logLines(),
    'backup/get': () => this.backup(),
    'backup/restore': (x) => this.restore(typeof x.text === 'string' ? x.text : ''),
  };

  private item(id: string): Item { return this.b.items.get(id) ?? fail('item.gone') as never; }

  // --- Connections --------------------------------------------------------------

  private async tried(f: () => Promise<TestResult>): Promise<TestResult> {
    try { return await f(); } catch (e) { return { ok: false, msg: errorMsg(this.b, e), steps: [] }; }
  }

  /** A saved password or token only ever goes to the address it was entered for. */
  private secret(v: unknown, saved: string, savedFor: string, target: string): string {
    if (typeof v === 'string') return v;
    if (saved && moved(savedFor, target)) fail('set.reenter');
    return saved;
  }

  private async testLoxone(x: Raw): Promise<TestResult> {
    const c = this.b.cfg.loxone;
    const address = text(x.address) || c.address;
    const { info, structure } = await this.b.lox.test({
      address, user: text(x.user) || c.user, ignoreCertificate: x.ignoreCertificate === undefined ? c.ignoreCertificate : x.ignoreCertificate === true,
      password: this.secret(x.password, this.b.stores.secrets.data.loxonePassword, loxTarget(c), loxTarget({ address })),
    });
    const n = structure.controls.length;
    return { ok: n > 0, msg: n ? { code: 'test.loxOk', params: { name: structure.name || info.serial } } : { code: 'test.loxNone' }, steps: [
      { state: 'ok', msg: { code: 'test.loxGen', params: { type: MODELS[structure.model] ?? 'Miniserver', version: info.version } } },
      { state: n ? 'ok' : 'fail', msg: { code: 'test.loxDevices', params: { n } } },
    ] };
  }

  private async testMqtt(x: Raw): Promise<TestResult> {
    const c = this.b.cfg.mqtt;
    const mode = x.mode === 'manual' || !this.b.opt.access ? 'manual' : 'auto';
    const to = { host: text(x.host), port: validPort(x.port) ? x.port : 1883, tls: x.tls === true };
    await this.b.mqtt.test({
      mode, ...to, user: text(x.user), baseTopic: c.baseTopic,
      password: mode === 'auto' ? '' : this.secret(x.password, this.b.stores.secrets.data.mqttPassword, mqttTarget(c), mqttTarget(to)), clientId: `loxonmqtt_test_${randomBytes(4).toString('hex')}`,
    });
    return { ok: true, msg: { code: 'test.mqttOk' }, steps: [] };
  }

  private async testHa(x: Raw): Promise<TestResult> {
    const auto = x.mode !== 'manual' && !!this.b.opt.haUrl && !!this.b.opt.access;
    const version = await this.b.ha.test(auto ? { url: this.b.opt.haUrl!, token: this.b.opt.access!.token, auto } : { url: text(x.url), token: this.secret(x.token, this.b.stores.secrets.data.haToken, haTarget(this.b.cfg.ha), haTarget({ url: text(x.url) })).trim(), auto });
    return { ok: true, msg: { code: 'test.haOk', params: { version } }, steps: [] };
  }

  private saveSettings(x: Raw): void {
    const { b } = this;
    const { cfg } = b, secrets = b.stores.secrets.data;
    const part = (k: keyof Settings) => (x[k] && typeof x[k] === 'object' ? obj(x[k]) : null);
    const lox = part('loxone'), mq = part('mqtt'), ha = part('ha'), xml = part('xml');
    // Check everything first: either all of it is saved or nothing.
    if (lox && text(lox.address) && !parseAddress(text(lox.address))) fail('lox.badAddress');
    if (mq && ((mq.port !== undefined && !validPort(mq.port)))) fail('set.badPort');
    for (const k of ['discoveryPrefix', 'baseTopic'] as const) if (mq && mq[k] !== undefined && !validTopic(mq[k])) fail('set.badTopic');
    if (mq && validTopic(mq.baseTopic) && mq.baseTopic === (mq.discoveryPrefix ?? cfg.mqtt.discoveryPrefix)) fail('set.badTopic');
    if (ha && text(ha.url) && !haSocketUrl(text(ha.url))) fail('ha.badUrl');
    for (const k of ['httpPort', 'udpPort'] as const) if (xml && xml[k] !== undefined && !validPort(xml[k])) fail('set.badPort');
    if (xml && b.opt.mode === 'docker' && xml.httpPort === 8099) fail('set.badPort');

    const next = {
      loxone: lox && { address: 'address' in lox ? text(lox.address) : cfg.loxone.address, user: 'user' in lox ? text(lox.user) : cfg.loxone.user, ignoreCertificate: 'ignoreCertificate' in lox ? lox.ignoreCertificate === true : cfg.loxone.ignoreCertificate },
      mqtt: mq && cleanConfig({ mqtt: { ...cfg.mqtt, ...mq, host: 'host' in mq ? text(mq.host) : cfg.mqtt.host, user: 'user' in mq ? text(mq.user) : cfg.mqtt.user } }).mqtt,
      ha: ha && cleanConfig({ ha: { ...cfg.ha, ...ha, url: 'url' in ha ? text(ha.url) : cfg.ha.url } }).ha,
    };
    if (next.loxone) this.secret(lox!.password, secrets.loxonePassword, loxTarget(cfg.loxone), loxTarget(next.loxone));
    if (next.mqtt) this.secret(mq!.password, secrets.mqttPassword, mqttTarget(cfg.mqtt), mqttTarget(next.mqtt));
    if (next.ha) this.secret(ha!.token, secrets.haToken, haTarget(cfg.ha), haTarget(next.ha));

    const secret = (v: unknown, k: 'loxonePassword' | 'mqttPassword' | 'haToken') => { if (typeof v === 'string') { secrets[k] = v; hideSecret(v); } };
    if (next.loxone) {
      cfg.loxone = next.loxone;
      secret(lox!.password, 'loxonePassword');
    }
    if (next.mqtt) {
      cfg.mqtt = next.mqtt;
      secret(mq!.password, 'mqttPassword');
    }
    if (next.ha) {
      cfg.ha = next.ha;
      secret(typeof ha!.token === 'string' ? ha!.token.trim() : null, 'haToken');
    }
    if (xml) cfg.xml = { ...cleanConfig({ xml: { ...cfg.xml, ...xml } }).xml, bridgeHost: 'bridgeHost' in xml ? text(xml.bridgeHost).replace(/^https?:\/\//i, '').replace(/[/:].*$/, '') : cfg.xml.bridgeHost };
    if (x.lang === 'auto' || x.lang === 'de' || x.lang === 'en') cfg.lang = x.lang;
    if (typeof x.autoAdopt === 'boolean') cfg.autoAdopt = x.autoAdopt;
    const diag = typeof x.showDiagnostic === 'boolean' && x.showDiagnostic !== cfg.showDiagnostic;
    if (diag) cfg.showDiagnostic = x.showDiagnostic as boolean;
    b.save();
    b.saveSecrets();
    if (diag) { b.describeHa(); b.markSeen(false); }
    b.applySettings();
  }

  // --- Selection ------------------------------------------------------------------

  private parts(id: string): string[] {
    const uuid = id.slice(LOX.length);
    if (id.startsWith(LOX)) return (this.b.loxDevices.get(uuid)?.points ?? []).map((p) => p.ch);
    return this.b.ends(id).map((e) => e.ch);
  }

  private preview(add: string[], remove: string[]): PreviewLine[] {
    const line = (id: string, change: 'add' | 'remove'): PreviewLine => {
      const i = this.item(id), link = this.b.cfg.links[id];
      const loxone = i.source === 'loxone';
      let note: Msg | undefined;
      if (!loxone && change === 'add') note = { code: this.b.ends(id).some(xmlCapable) ? 'preview.byXml' : 'preview.nothing' };
      if (!loxone && change === 'remove') {
        const block = i.linkedTo ? this.b.items.get(i.linkedTo) : undefined;
        if (link?.way === 'direct') { if (block) note = { code: 'preview.back', params: { name: block.name } }; } else if (link && this.wasExported(link)) note = { code: 'preview.xmlRest' };
      }
      const active = link && !link.off ? Object.entries(link.points).filter(([, p]) => p.active).map(([ch]) => ch) : null;
      return {
        id, name: i.name, room: i.room, change, to: loxone ? 'ha' : 'loxone', sensitive: i.sensitive,
        parts: change === 'remove' && active ? active : loxone ? this.parts(id) : this.b.ends(id).filter(xmlCapable).map((e) => e.ch), ...(note ? { note } : {}),
      };
    };
    return [...add.filter((id) => this.addable(id)).map((id) => line(id, 'add')), ...remove.filter((id) => this.item(id).selected).map((id) => line(id, 'remove'))];
  }
  private addable(id: string): boolean { const i = this.item(id); return !i.selected && i.status !== 'unsupported' && i.status !== 'linked'; }

  private wasExported(l: Link): boolean { return Object.values(l.points).some((p) => this.b.cfg.exports.some((e) => e.keys.includes(p.key))); }

  private select(add: string[], remove: string[], confirmed: Set<string>): { exportNeeded: boolean } {
    const { b } = this;
    const wanted = add.filter((id) => this.addable(id));
    for (const id of wanted) if (this.item(id).sensitive && !confirmed.has(id)) fail('link.confirm');
    let exportNeeded = false;
    for (const id of wanted) {
      const i = this.item(id);
      if (i.source === 'loxone') b.cfg.selected[id.slice(LOX.length)] = { name: i.name, room: i.room };
      else {
        const l = b.newLink(id, b.cfg.links[id]);
        const ends = new Map(b.ends(id).map((e) => [e.ch, e]));
        if (![...ends.values()].some(xmlCapable)) continue;
        for (const [ch, p] of Object.entries(l.points)) { const e = ends.get(ch); l.points[ch] = { key: p.key, active: !!e && xmlCapable(e) }; }
        b.cfg.links[id] = l;
        if (this.stale(id, l)) exportNeeded = true;
      }
      b.notNew(id);
    }
    for (const id of remove) {
      if (id.startsWith(LOX)) {
        const uuid = id.slice(LOX.length);
        delete b.cfg.selected[uuid];
        if (!b.lox.structure) b.publisher.drop(uuid);
      } else this.unlink(id);
    }
    b.selectionChanged();
    return { exportNeeded };
  }

  private unlink(id: string): void {
    const l = this.b.cfg.links[id];
    if (!l) return;
    if (this.wasExported(l)) this.b.cfg.links[id] = { ...l, off: true };
    else delete this.b.cfg.links[id];
  }

  // --- Details ----------------------------------------------------------------------

  private details(id: string): ItemDetails {
    const { b } = this;
    this.item(id);
    const advanced: ItemDetails['advanced'] = [];
    const add = (label: string, value: string) => { if (value) advanced.push({ label: `adv.${label}`, value }); };
    if (id.startsWith(LOX)) {
      const uuid = id.slice(LOX.length);
      const c = b.lox.structure?.byUuid.get(uuid), d = b.loxDevices.get(uuid);
      add('uuid', uuid);
      if (c) {
        add('type', c.type);
        if (b.publisher.has(uuid)) add('topic', `${b.cfg.mqtt.baseTopic}/d/${slug(uuid)}`);
        add('states', Object.keys(c.states).join(', '));
      }
      return { id, candidates: {}, advanced, points: (d?.points ?? []).map((p): PointInfo => ({
        ch: p.ch, type: p.type, readable: !!p.read, writable: !!p.write, ...(p.unit ? { unit: p.unit } : {}), ...(p.min !== undefined ? { min: p.min } : {}), ...(p.max !== undefined ? { max: p.max } : {}),
        value: pointValue(p.type, p.read?.() ?? null, p.unit), active: true, xmlPossible: false,
      })) };
    }
    const link = b.cfg.links[id], on = link && !link.off ? link : undefined;
    const own = b.own.get(id)?.o;
    const ends = b.ends(id);
    const state = id.startsWith(HA) ? b.ha.states.get(id.slice(HA.length)) : undefined;
    add('id', own ? id : id.slice(HA.length));
    if (own?.link.kind === 'entity') add('id', own.link.itemId.slice(HA.length));
    if (own?.link.kind === 'mqtt') { add('topic', own.link.stateTopic); add('topic', own.link.commandTopic); }
    const direct = [...b.direct.values()].filter((d) => d.itemId === id);
    if (on?.way === 'xml') {
      for (const p of Object.values(on.points)) if (p.active) add('key', p.key);
      if (ends.some((e) => e.write) && b.commandAddress()) add('command', `${b.commandAddress()}/c/•••/`);
    }
    for (const d of direct) add('uuid', d.uuid);
    return {
      id, advanced, ...(own ? { own: { ...own, id } } : {}),
      points: ends.map((e): PointInfo => {
        const p = on?.points[e.ch], x = p && on?.way === 'xml' ? b.xml.get(p.key) : undefined, d = direct.find((y) => y.ch === e.ch);
        const block = p?.uuid ? b.lox.structure?.byUuid.get(p.uuid) : undefined;
        const sent = x?.lastSent ?? d?.point.lastToLox, got = x?.lastCommand ?? d?.point.lastToHa;
        return {
          ch: e.ch, type: e.type, readable: !!e.read, writable: !!e.write, ...(e.unit ? { unit: e.unit } : {}), ...(e.min !== undefined ? { min: e.min } : {}), ...(e.max !== undefined ? { max: e.max } : {}),
          value: e.read ? pointValue(e.type, e.read(), e.unit) : null, active: on ? !!p?.active : xmlCapable(e), xmlPossible: xmlCapable(e), ...(p ? { key: p.key } : {}),
          ...(block ? { target: { uuid: block.uuid, name: block.name, room: block.room } } : {}), ...(sent ? { lastSent: sent } : {}), ...(got ? { lastCommand: got } : {}),
        };
      }),
      candidates: Object.fromEntries(ends.map((e) => [e.ch, this.candidates(id, e)])),
      ...(state ? { attributes: attributesOf(state) } : {}),
    };
  }

  private candidates(id: string, e: End): Candidate[] {
    const { b } = this;
    const i = this.item(id);
    const out: Candidate[] = [];
    for (const c of b.lox.structure?.controls ?? []) {
      if (blockPort(c, b.ctx)?.type !== e.type) continue;
      const by = b.linkedBlocks.get(c.uuid);
      // A device with several values: "… Helligkeit" fits better to the brightness.
      const names = [i.name, `${i.name} ${de[`ch.${e.ch}` as keyof typeof de] ?? ''}`, `${i.name} ${en[`ch.${e.ch}` as keyof typeof en] ?? ''}`];
      const score = Math.max(...names.map((n) => similarity(n, i.room, c)));
      out.push({ uuid: c.uuid, name: c.name, room: c.room, type: c.type, score, sensitive: b.blockGuarded(c.uuid), ...(by && by !== id ? { usedBy: b.items.get(by)?.name ?? by } : {}) });
    }
    return out.sort((x, y) => y.score - x.score || x.name.localeCompare(y.name));
  }

  private async command(id: string, ch: string, value: unknown): Promise<void> {
    const v = typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' ? value.slice(0, 500) : fail('cmd.invalid') as never;
    if (id.startsWith(LOX)) {
      const p = this.b.loxDevices.get(id.slice(LOX.length))?.points.find((x) => x.ch === ch);
      if (!p?.write) return fail('cmd.invalid');
      await Promise.all(p.write(Number(v)).map((c) => this.b.lox.command(c.uuid, c.cmd, c.pulse)));
      return;
    }
    const e = this.b.end(id, ch);
    if (!e?.write) return fail('cmd.invalid');
    await e.write(v);
  }

  // --- Links ------------------------------------------------------------------------

  private link(id: string, way: Way, points: unknown, confirmed: boolean): void {
    const { b } = this;
    const i = this.item(id);
    if (i.source === 'loxone') fail('link.badBlock');
    if (i.sensitive && !confirmed) fail('link.confirm');
    const ends = new Map(b.ends(id).map((e) => [e.ch, e]));
    const used = new Set<string>();
    const wanted = new Map<string, string>();
    for (const raw of Array.isArray(points) ? points.map(obj) : []) {
      const ch = text(raw.ch), uuid = text(raw.uuid), e = ends.get(ch);
      if (raw.active !== true || !e) continue;
      if (way === 'xml') { if (xmlCapable(e)) wanted.set(ch, ''); continue; }
      if (!uuid) continue;
      const c = b.lox.structure?.byUuid.get(uuid);
      if (!c || c.parent || blockPort(c, b.ctx)?.type !== e.type) fail('link.badBlock');
      const by = b.linkedBlocks.get(uuid);
      if ((by && by !== id) || used.has(uuid)) fail('link.blockUsed', { name: c!.name });
      // The other direction: the device in Home Assistant would operate the gate of the Miniserver.
      if (e!.read && b.blockGuarded(uuid) && !confirmed) fail('link.confirm');
      used.add(uuid);
      wanted.set(ch, uuid);
    }
    if (!wanted.size) fail('link.nothing');
    const l = b.newLink(id, b.cfg.links[id]);
    l.way = way;
    for (const [ch, p] of Object.entries(l.points)) { const u = wanted.get(ch); l.points[ch] = { key: p.key, active: u !== undefined, ...(u ? { uuid: u } : {}) }; }
    b.cfg.links[id] = l;
    // A connected block must not appear in Home Assistant a second time.
    for (const u of used) delete b.cfg.selected[u];
    b.notNew(id);
    b.selectionChanged();
  }

  private ownSave(x: Raw): { id: string } {
    const { b } = this;
    const o = cleanOwn(x);
    if (!o) return fail('own.incomplete');
    const l = o.link;
    if (l.kind === 'mqtt') {
      if (o.direction === 'toLoxone') l.commandTopic = '';
      if (o.direction === 'fromLoxone') { l.stateTopic = ''; l.path = ''; }
      if ((o.direction !== 'fromLoxone' && !l.stateTopic) || (o.direction !== 'toLoxone' && !l.commandTopic)) fail('own.incomplete');
      for (const t of [l.stateTopic, l.commandTopic]) if (t && (!isPlainTopic(t) || t.startsWith(`${b.cfg.mqtt.baseTopic}/`))) fail('own.badTopic');
    } else {
      if (!l.itemId.startsWith(HA) || !(l.ch || l.attr)) fail('own.incomplete');
      if (!b.haDevices.has(l.itemId.slice(HA.length))) fail('item.gone');
    }
    const old = text(x.id);
    const id = old.startsWith(OWN) && b.cfg.own[old.slice(OWN.length)] ? old : OWN + randomBytes(5).toString('hex');
    const known = b.cfg.links[id];
    if (known && !known.off && x.confirmed !== true && ownNeedsConfirm(b.cfg.own[id.slice(OWN.length)], o, (p) => b.ownGuarded(p))) fail('link.confirm');
    const drivesGate = known?.way === 'direct' && Object.values(known.points).some((p) => p.active && p.uuid && b.blockGuarded(p.uuid));
    if (known && !known.off && drivesGate && x.confirmed !== true && ownDrivesOther(b.cfg.own[id.slice(OWN.length)], o)) fail('link.confirm');
    const before = b.cfg.own[id.slice(OWN.length)], typeBefore = b.ends(id)[0]?.type ?? before?.type;
    delete o.id;
    b.cfg.own[id.slice(OWN.length)] = o;
    b.readOwn();
    const link = b.cfg.links[id];
    if (link) {
      // Another target needs another registry id; the keys stay, so imported templates remain valid.
      const same = JSON.stringify(before?.link) === JSON.stringify(o.link);
      const now = b.newLink(id, { ...link, ...(same ? {} : { ref: undefined, options: undefined }) } as Link);
      const ends = new Map(b.ends(id).map((e) => [e.ch, e]));
      const first = Object.values(link.points).find((p) => p.active);
      const ch = [...ends.keys()][0];
      if (!same && first && ch) now.points = { [ch]: first };
      const type = ends.get(ch ?? '')?.type;
      const other = typeBefore !== undefined && type !== undefined && type !== typeBefore;
      if (other && link.way === 'direct') delete b.cfg.links[id];
      else {
        // An on/off value in the old template would misread a number, so another type gets a new key.
        if (other && ch) now.points = { [ch]: { active: first !== undefined, key: newKey() } };
        b.cfg.links[id] = { ...now, way: link.way, ...(link.off ? { off: true as const } : {}) };
      }
    }
    if (link && (JSON.stringify(before?.link) !== JSON.stringify(o.link) || before?.direction !== o.direction)) b.sourceChanged(id); else b.selectionChanged();
    b.flush();
    return { id };
  }

  private ownDelete(id: string): void {
    const { b } = this;
    if (!id.startsWith(OWN)) fail('item.gone');
    delete b.cfg.own[id.slice(OWN.length)];
    delete b.cfg.links[id];
    b.selectionChanged();
  }

  // --- Templates ------------------------------------------------------------------------

  /** Not in any template yet, or the template does not match the settings any more. */
  private stale(id: string, l: Link): boolean {
    const [, m] = this.b.linkStatus(id, l);
    if (m?.code === 'item.noExport' || m?.code === 'export.changed') return true;
    return Object.values(l.points).some((p) => p.active && !this.b.exportOf(p.key));
  }

  private exportable(scope: 'new' | 'all' | 'one', id = ''): [string, Link][] {
    return this.b.activeLinks().filter(([i, l]) => l.way === 'xml' && Object.values(l.points).some((p) => p.active) && this.b.ends(i).length > 0 && (scope === 'one' ? i === id : scope === 'all' || this.stale(i, l)));
  }

  private export(scope: 'new' | 'all' | 'one', id: string, who: Caller): ExportInfo {
    const { b } = this;
    const { cfg } = b;
    const list = this.exportable(scope, id);
    const lang = cfg.lang === 'auto' ? who.lang : cfg.lang;
    const words = lang === 'de' ? de : en;
    const used = new Set<string>();
    const points: TemplatePoint[] = [];
    const address = b.commandAddress();
    for (const [i, l] of list) {
      const active = b.ends(i).filter((e) => l.points[e.ch]?.active && xmlCapable(e));
      for (const e of active) {
        const p = l.points[e.ch]!, last = b.exportOf(p.key);
        // "Only new" leaves out what Loxone Config has already got.
        if (scope === 'new' && last && (!e.write || last.address === address) && (!e.read || last.udpPort === cfg.xml.udpPort)) continue;
        const room = l.room && !l.name.toLocaleLowerCase().includes(l.room.toLocaleLowerCase()) ? `${l.room} ` : '';
        const base = `${room}${l.name}${active.length > 1 ? ` ${words[`ch.${e.ch}` as keyof typeof words] ?? e.ch}` : ''}`.replace(/\s+/g, ' ').trim();
        let title = base;
        for (let n = 2; used.has(title); n++) title = `${base} ${n}`;
        used.add(title);
        points.push({ key: p.key, title, type: e.type, ...(e.unit ? { unit: e.unit } : {}), ...(e.min !== undefined ? { min: e.min } : {}), ...(e.max !== undefined ? { max: e.max } : {}), toLoxone: !!e.read, fromLoxone: !!e.write });
      }
    }
    const ins = inputPoints(points), outs = outputPoints(points);
    if (!ins.length && !outs.length) return fail('export.none');
    if (outs.length && !address) return fail('export.noHost');
    const n = cfg.exportCount + 1;
    const files: (ExportFile & { text: string })[] = [];
    const comment = `LoxOnMQTT ${b.opt.version}`;
    if (ins.length) files.push({ name: `VIU_LoxOnMQTT_${n}.xml`, kind: 'in', count: ins.length, text: inputTemplate(`LoxOnMQTT ${n}`, comment, cfg.xml.udpPort, ins) });
    if (outs.length) files.push({ name: `VO_LoxOnMQTT_${n}.xml`, kind: 'out', count: outs.length, text: outputTemplate(`LoxOnMQTT ${n}`, comment, address, b.stores.secrets.data.urlToken, outs) });
    const e: StoredExport = {
      id: randomBytes(4).toString('hex'), createdAt: Date.now(), scope, confirmed: false, names: list.map(([, l]) => l.name),
      files: files.map(({ text: _t, ...f }) => f), keys: points.map((p) => p.key), address, udpPort: cfg.xml.udpPort,
    };
    const dir = path.join(b.opt.dir, 'exports', e.id);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) fs.writeFileSync(path.join(dir, f.name), f.text, { encoding: 'utf8', mode: 0o600 });
    cfg.exportCount = n;
    if (outs.length) cfg.xml.lastHost = b.bridgeHost();
    cfg.exports.push(e);
    b.save();
    b.changedAll();
    const { keys: _k, address: _a, udpPort: _u, ...info } = e;
    return info;
  }

  /** Null if the file does not exist (any more). */
  file(id: string, name: string): string | null {
    const e = this.b.cfg.exports.find((x) => x.id === id);
    if (!e?.files.some((f) => f.name === name)) return null;
    try { return fs.readFileSync(path.join(this.b.opt.dir, 'exports', e.id, name), 'utf8'); } catch { return null; }
  }

  private confirm(id: string): { check?: string } {
    const { b } = this;
    const e = b.cfg.exports.find((x) => x.id === id);
    if (!e) return fail('export.none');
    e.confirmed = true;
    b.save();
    // The new inputs of the Miniserver are still empty.
    b.xml.sendAll();
    b.changedAll();
    const first = b.activeLinks().find(([, l]) => l.way === 'xml' && Object.values(l.points).some((p) => p.active && e.keys.includes(p.key)));
    return first ? { check: first[0] } : {};
  }

  // --- Does it work? ------------------------------------------------------------------------

  /** Only looks, never switches anything. */
  private test(id: string): TestResult {
    const { b } = this;
    const i = this.item(id);
    const steps: TestResult['steps'] = [];
    let missing = false;
    const step = (ok: boolean, code: string, params?: Msg['params']) => { steps.push({ state: ok ? 'ok' : 'fail', msg: { code, ...(params ? { params } : {}) } }); return ok; };
    const later = (ok: boolean, good: string, bad: string, params?: Msg['params']) => { if (!step(ok, ok ? good : bad, params)) missing = true; };
    if (i.source === 'loxone') {
      const uuid = id.slice(LOX.length);
      step(b.lox.online, 'test.loxLink');
      step(b.mqtt.health.state === 'ok', 'test.mqttLink');
      step(b.publisher.isPublished(uuid), 'test.published');
      if (b.ha.online) {
        const own = `loxonmqtt_${slug(uuid)}`;
        const seen = [...b.ha.entities.values()].some((e) => e.platform === 'mqtt' && (e.unique_id === own || String(e.unique_id).startsWith(`${own}_`)));
        step(seen, seen ? 'test.seen' : 'test.notSeen');
      }
    } else {
      const link = b.cfg.links[id];
      if (!link || link.off) return fail('link.nothing');
      const mqtt = b.isMqttItem(id);
      const active = b.ends(id).filter((e) => link.points[e.ch]?.active);
      if (mqtt) step(b.mqtt.health.state === 'ok', 'test.mqttLink'); else step(b.ha.online, 'test.haLink');
      const reads = active.filter((e) => e.read);
      step(active.length > 0 && i.problem?.code !== 'item.unavailable' && (!mqtt || !reads.length || reads.some((e) => e.read!() !== null)), 'test.available');
      if (link.way === 'direct') {
        step(b.lox.online, 'test.loxLink');
        const points = [...b.direct.values()].filter((d) => d.itemId === id);
        step(points.length > 0 && i.problem?.code !== 'item.blockGone', 'test.blockOk');
        const equal = points.map((d) => d.point.equal).filter((x) => x !== null);
        if (equal.length) { const ok = equal.every(Boolean); step(ok, ok ? 'test.equal' : 'test.notEqual'); }
      } else {
        const keys = active.map((e) => link.points[e.ch]!.key);
        later(keys.every((k) => b.cfg.exports.some((e) => e.confirmed && e.keys.includes(k))) && i.problem?.code !== 'export.changed', 'test.exported', 'test.notExported');
        const sendable = reads.filter((e) => e.type !== 'pulse');
        if (sendable.length) {
          const sent = sendable.some((e) => (b.xml.get(link.points[e.ch]!.key)?.lastSent ?? 0) > 0);
          step(sent, sent ? 'test.sent' : 'test.notSent');
          if (sent) steps.push({ state: 'manual', msg: { code: 'test.sentManual', params: { port: b.cfg.xml.udpPort } } });
        }
        if (active.some((e) => e.write)) {
          later(active.some((e) => (b.xml.get(link.points[e.ch]!.key)?.lastCommand ?? 0) > 0), 'test.commandOk', 'test.commandNone', { address: b.commandAddress() || '?' });
        }
      }
      if (i.status === 'problem' && i.problem && !/unavailable|blockGone/.test(i.problem.code)) steps.push({ state: 'fail', msg: i.problem });
    }
    const bad = steps.filter((s) => s.state === 'fail').length;
    const soft = steps.filter((s) => s.state === 'fail' && /commandNone|notExported/.test(s.msg.code)).length;
    return { ok: bad === 0, msg: { code: bad === 0 ? 'test.ok' : missing && bad === soft ? 'test.partly' : 'test.bad' }, steps };
  }

  // --- Backup ---------------------------------------------------------------------------------

  private backup(): unknown {
    // The key belongs to it: without it, templates that were already imported would stop working.
    return { app: 'loxonmqtt', version: 1, config: this.b.cfg, templateKey: this.b.stores.secrets.data.urlToken };
  }

  private restore(raw: string): void {
    const { b } = this;
    let x: Raw;
    try { x = obj(JSON.parse(raw)); } catch { return fail('backup.invalid'); }
    if ((x.app !== 'loxonmqtt' && x.app !== 'loxone2mqtt') || !x.config || typeof x.config !== 'object') return fail('backup.invalid');
    const now = b.cfg, c = cleanConfig(x.config);
    // Who we are on the network stays: two programs with the same identity would push each other out.
    c.clientUuid = now.clientUuid;
    c.bridgeId = now.bridgeId;
    for (const e of c.exports) if (!e.files.every((f) => fs.existsSync(path.join(b.opt.dir, 'exports', e.id, f.name)))) e.files = [];
    // A backup may name other addresses; the passwords saved here are not meant for them.
    const s = b.stores.secrets.data;
    if (moved(loxTarget(now.loxone), loxTarget(c.loxone))) s.loxonePassword = '';
    if (moved(mqttTarget(now.mqtt), mqttTarget(c.mqtt))) s.mqttPassword = '';
    if (moved(haTarget(now.ha), haTarget(c.ha))) s.haToken = '';
    b.stores.config.data = c;
    if (typeof x.templateKey === 'string' && /^[A-Za-z0-9_-]{32}$/.test(x.templateKey)) b.stores.secrets.data.urlToken = x.templateKey;
    b.save();
    b.saveSecrets();
    if (x.app === 'loxone2mqtt') b.publisher.renamed(Object.keys(c.selected));
    b.describeHa();
    b.applySettings();
    log.info('Settings restored from a backup');
  }
}

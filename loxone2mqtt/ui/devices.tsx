import { memo } from 'preact/compat';
import { useMemo, useState } from 'preact/hooks';
import type { Item } from '../src/shared/types.ts';
import { go } from './app.tsx';
import { openFlow } from './flows.tsx';
import { t, valueText } from './i18n.ts';
import { Icon } from './icons.tsx';
import { Button, Check, Notice, Select, Status, useStore } from './parts.tsx';

interface Filter { q: string; source: string; room: string; category: string; status: string }
const EMPTY: Filter = { q: '', source: '', room: '', category: '', status: '' };

// Survives leaving the page.
let saved: Filter = EMPTY;
let draftSaved = new Map<string, boolean>();
export function showDevices(f: Partial<Filter>): void { saved = { ...EMPTY, ...f }; go('devices'); }
export function clearDraft(): void { draftSaved = new Map(); refresh?.(); }
let refresh: (() => void) | null = null;

const selectable = (i: Item) => i.status !== 'unsupported' && i.status !== 'linked' && i.source !== 'own';
const plain = (x: string) => x.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function matches(i: Item, f: Filter, q: string[]): boolean {
  if (f.source && i.source !== f.source) return false;
  if (f.room && (i.room || '-') !== f.room) return false;
  if (f.category && i.category !== f.category) return false;
  if (f.status === 'on' && !i.selected && i.status !== 'linked') return false;
  if (f.status === 'off' && (i.selected || i.status === 'linked')) return false;
  if (f.status === 'problem' && i.status !== 'problem' && i.status !== 'waiting') return false;
  if (f.status === 'new' && !i.isNew) return false;
  if (!q.length) return true;
  const text = plain(`${i.name} ${i.room} ${t(`cat.${i.category}`)}`);
  return q.every((w) => text.includes(w));
}

const Row = memo(function Row({ item, on, changed, toggle }: { item: Item; on: boolean; changed: boolean; toggle(id: string, on: boolean): void }) {
  const dir = item.direction;
  return (
    <li class={`row${on ? ' on' : ''}${changed ? ' changed' : ''}`}>
      {selectable(item)
        ? <Check state={on} label={t('devices.tick', { name: item.name })} onChange={(v) => toggle(item.id, v)} />
        : <span class="check-gap" />}
      <button type="button" class="row-main" onClick={() => openFlow({ kind: 'details', id: item.id })}>
        <span class={`cat ${item.category}`}><Icon name={item.category} /></span>
        <span class="row-name">
          <span class="name">{item.name}{item.isNew && <em class="tag">{t('devices.new')}</em>}</span>
          <span class="muted small way">
            <span class="src">{t(`source.${item.source}`)}</span>
            {dir !== 'none' && item.status !== 'unsupported' && <>
              <Icon name={dir === 'both' ? 'both' : 'right'} size={14} label={t(`direction.${dir}`)} />
              <span>{item.source === 'loxone' ? 'Home Assistant' : 'Loxone'}</span>
            </>}
          </span>
        </span>
        <span class="row-value">{valueText(item.value)}</span>
        <Status status={item.status} />
        <Icon name="chevron" size={16} />
      </button>
    </li>
  );
});

export function Devices() {
  const s = useStore();
  const [f, setF] = useState<Filter>(saved);
  const [, bump] = useState(0);
  refresh = () => bump((n) => n + 1);
  const draft = draftSaved;
  const change = (p: Partial<Filter>) => { saved = { ...f, ...p }; setF(saved); };
  const setDraft = (d: Map<string, boolean>) => { draftSaved = d; bump((n) => n + 1); };
  const isOn = (i: Item) => draft.get(i.id) ?? i.selected;

  const toggle = useMemo(() => (id: string, on: boolean) => {
    const d = new Map(draftSaved);
    const i = s.items.get(id);
    if (i && i.selected === on) d.delete(id); else d.set(id, on);
    setDraft(d);
  }, [s.items]);

  const toggleMany = (items: Item[], on: boolean) => {
    const d = new Map(draftSaved);
    for (const i of items) {
      // Doors, gates, locks and alarms are only ever ticked one by one.
      if (!selectable(i) || (on && i.sensitive)) continue;
      if (i.selected === on) d.delete(i.id); else d.set(i.id, on);
    }
    setDraft(d);
  };

  const { groups, shown, rooms, categories } = useMemo(() => {
    const q = plain(f.q).split(/\s+/).filter(Boolean);
    const shown = s.list.filter((i) => matches(i, f, q));
    const by = new Map<string, Item[]>();
    for (const i of shown) { const r = i.room || '-'; const g = by.get(r); if (g) g.push(i); else by.set(r, [i]); }
    const sort = (a: string, b: string) => (a === '-' ? 1 : b === '-' ? -1 : a.localeCompare(b, undefined, { numeric: true }));
    const groups = [...by.entries()].sort((a, b) => sort(a[0], b[0]));
    for (const [, g] of groups) g.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
    return {
      shown, groups,
      rooms: [...new Set(s.list.map((i) => i.room || '-'))].sort(sort),
      categories: [...new Set(s.list.map((i) => i.category))].sort((a, b) => t(`cat.${a}`).localeCompare(t(`cat.${b}`))),
    };
  }, [s.list, f]);

  const triState = (items: Item[]): boolean | 'some' => {
    const c = items.filter(selectable);
    const n = c.filter(isOn).length;
    return n === 0 ? false : n === c.length ? true : 'some';
  };
  /** Everything that "select all" may tick is ticked, so the next click clears. */
  const full = (items: Item[]) => items.some((i) => selectable(i) && isOn(i)) && items.every((i) => !selectable(i) || i.sensitive || isOn(i));
  const add = [...draft].filter(([id, v]) => v && s.items.has(id)).map(([id]) => id);
  const remove = [...draft].filter(([id, v]) => !v && s.items.has(id)).map(([id]) => id);
  const n = add.length + remove.length;
  const filtered = f !== EMPTY && Object.values(f).some(Boolean);
  const free = shown.filter((i) => selectable(i) && !i.sensitive).length;
  const skipped = shown.filter((i) => selectable(i) && i.sensitive && !isOn(i)).length;

  return (
    <div class="page">
      <div class="page-head">
        <div><h1>{t('page.devices')}</h1><p class="muted">{t('devices.intro')}</p></div>
        <Button kind={n || !s.list.length ? 'plain' : 'primary'} icon="plus" onClick={() => openFlow({ kind: 'own' })}>{t('devices.own')}</Button>
      </div>
      <div class="filters">
        <div class="search"><Icon name="search" size={18} />
          <input type="search" value={f.q} placeholder={t('devices.search')} aria-label={t('devices.search')} onInput={(e) => change({ q: e.currentTarget.value })} />
        </div>
        <Select hideLabel label={t('devices.source')} value={f.source} onChange={(source) => change({ source })}
          options={[['', t('devices.allSources')], ['loxone', 'Loxone'], ['ha', 'Home Assistant'], ['own', t('source.own')]]} />
        <Select hideLabel label={t('devices.room')} value={f.room} onChange={(room) => change({ room })}
          options={[['', t('devices.allRooms')], ...rooms.map((r): [string, string] => [r, r === '-' ? t('devices.noRoom') : r])]} />
        <Select hideLabel label={t('devices.type')} value={f.category} onChange={(category) => change({ category })}
          options={[['', t('devices.allTypes')], ...categories.map((c): [string, string] => [c, t(`cat.${c}`)])]} />
        <Select hideLabel label={t('devices.status')} value={f.status} onChange={(status) => change({ status })}
          options={[['', t('devices.allStatus')], ['on', t('devices.on')], ['off', t('devices.off')], ['problem', t('devices.problem')], ['new', t('devices.new')]]} />
      </div>
      {s.list.length === 0 ? (
        <div class="empty"><Icon name="devices" size={40} /><h2>{t('devices.none')}</h2><p class="muted">{t('devices.noneText')}</p>
          <Button kind="primary" icon="settings" onClick={() => go('settings')}>{t('todo.go.settings')}</Button></div>
      ) : shown.length === 0 ? (
        <div class="empty"><Icon name="search" size={40} /><h2>{t('devices.noMatch')}</h2>
          <Button icon="close" onClick={() => change(EMPTY)}>{t('devices.resetFilter')}</Button></div>
      ) : (
        <>
          <div class="allbar">
            <Check state={triState(shown)} label={t('devices.all')} onChange={() => toggleMany(shown, !full(shown))}>
              {t(filtered ? 'devices.allShown' : 'devices.all', { n: free })}
            </Check>
            {filtered && <Button kind="quiet" icon="close" onClick={() => change(EMPTY)}>{t('devices.resetFilter')}</Button>}
          </div>
          {skipped > 0 && draft.size > 0 && full(shown) && <Notice kind="info" title={t('devices.skipped', { n: skipped })} text={t('devices.skippedText')} />}
          {groups.map(([room, items]) => (
            <section class="room" key={room}>
              <div class="room-head">
                <Check state={triState(items)} label={t('devices.allRoom', { room: room === '-' ? t('devices.noRoom') : room })} onChange={() => toggleMany(items, !full(items))} disabled={!items.some((i) => selectable(i) && (!i.sensitive || isOn(i)))} />
                <h2>{room === '-' ? t('devices.noRoom') : room}</h2>
                <span class="muted small">{t('devices.count', { on: items.filter((i) => isOn(i) || i.status === 'linked').length, all: items.length })}</span>
              </div>
              <ul class="rows">{items.map((i) => <Row key={i.id} item={i} on={isOn(i)} changed={draft.has(i.id)} toggle={toggle} />)}</ul>
            </section>
          ))}
        </>
      )}
      {n > 0 && (
        <div class="applybar" role="region" aria-label={t('devices.changes', { n })}>
          <strong>{t('devices.changes', { n })}</strong>
          <Button kind="quiet" onClick={() => setDraft(new Map())}>{t('devices.discard')}</Button>
          <Button kind="primary" icon="right" onClick={() => openFlow({ kind: 'preview', add, remove })}>{t('devices.review')}</Button>
        </div>
      )}
    </div>
  );
}
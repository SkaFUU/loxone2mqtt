import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AttributeInfo, ExportInfo, Item, ItemDetails, OwnInput, PointInfo, PreviewLine, TestResult, Way } from '../src/shared/types.ts';
import { ownDrivesOther, ownGuarded, ownNeedsConfirm } from '../src/mapping/common.ts';
import { call, store } from './api.ts';
import { clearDraft } from './devices.tsx';
import { ago, t, tm, valueText } from './i18n.ts';
import { Icon } from './icons.tsx';
import { Button, Check, Dialog, Field, More, Notice, Select, Status, toast, useAction, useStore } from './parts.tsx';

export type Flow =
  | { kind: 'details'; id: string }
  | { kind: 'bring'; id: string }
  | { kind: 'preview'; add: string[]; remove: string[] }
  | { kind: 'own'; id?: string }
  | { kind: 'export' }
  | { kind: 'import'; id: string }
  | { kind: 'check'; id: string };

let setFlow: (f: Flow | null) => void = () => {};
export const openFlow = (f: Flow | null): void => setFlow(f);

export function FlowHost() {
  const [f, set] = useState<Flow | null>(null);
  setFlow = set;
  if (!f) return null;
  const close = () => set(null);
  switch (f.kind) {
    case 'details': return <Details key={`d${f.id}`} id={f.id} close={close} />;
    case 'bring': return <Bring key={`b${f.id}`} id={f.id} close={close} />;
    case 'preview': return <Preview key="p" add={f.add} remove={f.remove} close={close} />;
    case 'own': return <Own key="o" {...(f.id ? { id: f.id } : {})} close={close} />;
    case 'export': return <Export key="e" close={close} />;
    case 'import': return <Import key={`i${f.id}`} id={f.id} close={close} />;
    case 'check': return <CheckFlow key={`c${f.id}`} id={f.id} close={close} />;
  }
}

export const chName = (ch: string): string => t(`ch.${ch}`);
const roomOf = (i: Item) => i.room || t('devices.noRoom');

function useDetails(id: string): [ItemDetails | null, ReturnType<typeof useAction>[0]] {
  const [d, set] = useState<ItemDetails | null>(null);
  const [err, run] = useAction();
  const item = useStore().items.get(id);
  // Values change while the panel is open.
  const last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, last.current + 700 - Date.now());
    const h = setTimeout(async () => {
      last.current = Date.now();
      const r = await run(() => call<ItemDetails>('item/details', { id }));
      if (r) set(r);
    }, wait);
    return () => clearTimeout(h);
  }, [id, item]);
  return [d, err];
}

export function TestView({ r }: { r: TestResult }) {
  // On a phone the result would otherwise appear below the edge of the screen.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.scrollIntoView({ block: 'nearest' }), []);
  return (
    <div class="test" role="status" ref={box}>
      <Notice kind={r.ok ? 'ok' : 'warn'} msg={r.msg} />
      {r.steps.length > 0 && <ul class="steps">{r.steps.map((s, i) => (
        <li key={i} class={s.state}><Icon name={s.state === 'ok' ? 'check' : s.state === 'fail' ? 'close' : 'info'} size={16} />
          <span><span class="sr">{t(`step.${s.state}`)}: </span>{tm(s.msg)}</span></li>
      ))}</ul>}
    </div>
  );
}

// --- Details ----------------------------------------------------------------

function Control({ item, p }: { item: Item; p: PointInfo }) {
  const [err, run] = useAction();
  const send = (value: number) => run(() => call('item/command', { id: item.id, ch: p.ch, value }));
  if (!p.writable || p.type === 'text' || p.type === 'analog') return null;
  const on = p.value?.on === true;
  return (
    <>
      <Button icon="play" onClick={() => send(p.type === 'pulse' ? 1 : on ? 0 : 1)}>{t(p.type === 'pulse' ? 'details.press' : on ? 'details.turnOff' : 'details.turnOn')}</Button>
      {err && <Notice msg={err} />}
    </>
  );
}

function Details({ id, close }: { id: string; close(): void }) {
  const s = useStore();
  const item = s.items.get(id);
  const [d, loadErr] = useDetails(id);
  const [test, setTest] = useState<TestResult | null>(null);
  const [err, run] = useAction();
  const [ask, setAsk] = useState(false);
  if (!item) return null;
  const other = item.linkedTo ? s.items.get(item.linkedTo) : undefined;
  const loxone = item.source === 'loxone';
  const usable = item.status !== 'unsupported' && item.status !== 'linked';
  const main = !usable ? null
    : !item.selected && loxone ? <Button kind="primary" icon="right" onClick={() => openFlow({ kind: 'preview', add: [id], remove: [] })}>{t('details.toHa')}</Button>
      : !item.selected ? <Button kind="primary" icon="right" onClick={() => openFlow({ kind: 'bring', id })}>{t('details.toLoxone')}</Button>
        : <Button kind="primary" icon="play" onClick={async () => { const r = await run(() => call<TestResult>('item/test', { id })); if (r) setTest(r); }}>{t('details.test')}</Button>;
  const shownErr = err ?? loadErr;
  return (
    <Dialog side title={item.name} sub={<>{roomOf(item)} · {t(`cat.${item.category}`)}</>} onClose={close} footer={
      <>
        {item.selected && usable && <Button kind="quiet" onClick={() => openFlow({ kind: 'preview', add: [], remove: [id] })}>{t(loxone ? 'details.removeHa' : 'details.removeLoxone')}</Button>}
        {item.source === 'own' && !item.selected && <Button kind="quiet" icon="trash" onClick={() => setAsk(true)}>{t('ui.delete')}</Button>}
        <span class="grow" />{main}
      </>
    }>
      <div class="hero"><span class={`cat big ${item.category}`}><Icon name={item.category} size={30} /></span>
        <div><div class="hero-value">{valueText(item.value)}</div>{item.status === 'off' ? <span class="muted">{t('status.off')}</span> : <Status status={item.status} />}</div></div>
      {ask && <Notice kind="warn" title={t('own.deleteAsk')}><div class="btns">
        <Button kind="danger" onClick={async () => { const ok = await run(async () => { await call('own/delete', { id }); return true; }); if (ok) { toast(t('ui.deleted')); close(); } }}>{t('ui.delete')}</Button>
        <Button onClick={() => setAsk(false)}>{t('ui.cancel')}</Button></div></Notice>}
      {shownErr && <Notice msg={shownErr} />}
      {item.problem && <Notice kind={item.status === 'problem' ? 'error' : 'info'} msg={item.problem} />}
      {item.sensitive && usable && !item.selected && <Notice kind="info" title={t('details.sensitive')} text={t('details.sensitiveText')} />}
      {test && <TestView r={test} />}
      {other && <section><h3>{t('details.connectedWith')}</h3>
        <button type="button" class="link-card" onClick={() => openFlow({ kind: 'details', id: other.id })}><span class={`cat ${other.category}`}><Icon name={other.category} /></span>
          <span class="grow"><b>{other.name}</b><span class="muted small block">{roomOf(other)} · {t(`source.${other.source}`)}</span></span><Icon name="chevron" size={16} /></button></section>}
      {d && d.points.length > 0 && (
        <section><h3>{t('details.values')}</h3>
          <ul class="points">{d.points.map((p) => (
            <li key={p.ch}>
              <div class="grow"><b>{chName(p.ch)}</b>
                {p.target && <div class="muted small">{t('details.block', { name: p.target.name })}</div>}
                {!loxone && p.active && item.way === 'xml' && <div class="muted small">{t('details.traffic', { sent: ago(p.lastSent), got: ago(p.lastCommand) })}</div>}
              </div>
              <span class="row-value">{valueText(p.value)}</span>
              <Control item={item} p={p} />
            </li>
          ))}</ul></section>
      )}
      {!loxone && usable && (
        <section class="btns">
          {item.way && <span class="grow muted">{t(`way.${item.way}`)}</span>}
          {item.selected && <Button onClick={() => openFlow({ kind: 'bring', id })}>{t('details.changeWay')}</Button>}
          {item.source === 'own' && <Button onClick={() => openFlow({ kind: 'own', id })}>{t('ui.edit')}</Button>}
        </section>
      )}
      {d && <More><dl class="adv">{d.advanced.map((a) => <div key={a.label + a.value}><dt>{t(a.label)}</dt><dd>{a.value}</dd></div>)}</dl></More>}
    </Dialog>
  );
}

// --- Preview before anything is changed -------------------------------------

function Preview({ add, remove, close }: { add: string[]; remove: string[]; close(): void }) {
  const [lines, setLines] = useState<PreviewLine[] | null>(null);
  const [ok, setOk] = useState<Set<string>>(new Set());
  const [err, run] = useAction();
  useEffect(() => { void run(() => call<PreviewLine[]>('select/preview', { add, remove })).then((r) => { if (r) setLines(r); }); }, []);
  const sensitive = lines?.filter((l) => l.sensitive && l.change === 'add') ?? [];
  const open = sensitive.filter((l) => !ok.has(l.id)).length;
  const parts = (['add-ha', 'add-loxone', 'remove-ha', 'remove-loxone'] as const)
    .map((k) => ({ k, list: lines?.filter((l) => `${l.change}-${l.to}` === k) ?? [] })).filter((x) => x.list.length);
  const apply = async () => {
    const r = await run(() => call<{ exportNeeded: boolean }>('select/apply', { add, remove, confirmed: [...ok] }));
    if (!r) return;
    clearDraft();
    toast(t('preview.done', { n: lines?.length ?? 0 }));
    if (r.exportNeeded && lines?.some((l) => l.change === 'add' && l.to === 'loxone')) openFlow({ kind: 'export' }); else close();
  };
  return (
    <Dialog title={t('preview.title')} onClose={close} footer={<><Button onClick={close}>{t('ui.cancel')}</Button><span class="grow" />
      <Button kind="primary" icon="check" disabled={!lines?.length || open > 0} onClick={apply}>{t('preview.apply')}</Button></>}>
      {err && <Notice msg={err} />}
      {!lines && !err && <div class="skeleton" />}
      {open > 0 && <Notice kind="warn" title={t('preview.sensitive')} text={t('preview.sensitiveText')} />}
      {parts.map(({ k, list }) => (
        <section key={k}><h3 class={k.startsWith('add') ? 'plus' : 'minus'}><Icon name={k.startsWith('add') ? 'plus' : 'minus'} size={18} /> {t(`preview.${k}`, { n: list.length })}</h3>
          <ul class="preview">{list.map((l) => (
            <li key={l.id}>
              <span class="grow"><b>{l.name}</b> <span class="muted">{l.room}</span>
                <span class="muted small block">{l.parts.map(chName).join(', ')}{l.note ? ` · ${tm(l.note)}` : ''}</span></span>
              {l.sensitive && l.change === 'add' && <Check state={ok.has(l.id)} label={t('preview.confirm')}
                onChange={(v) => { const n = new Set(ok); if (v) n.add(l.id); else n.delete(l.id); setOk(n); }}>{t('preview.confirm')}</Check>}
              {l.change === 'add' && l.to === 'loxone' && l.id.startsWith('ha:') && add.length === 1 &&
                <Button onClick={() => openFlow({ kind: 'bring', id: l.id })}>{t('preview.direct')}</Button>}
            </li>
          ))}</ul></section>
      ))}
    </Dialog>
  );
}

function ConfirmBox({ state, onChange, device, block }: { state: boolean; onChange(v: boolean): void; device: boolean; block: boolean }) {
  const text = [device && t('bring.confirm'), block && t('bring.confirmBlock')].filter(Boolean).join(' ');
  return <div class="confirm"><Check state={state} label={text} onChange={onChange}>{text}</Check></div>;
}

// --- Bring a device to Loxone ------------------------------------------------

function Bring({ id, close }: { id: string; close(): void }) {
  const item = useStore().items.get(id);
  const [d, loadErr] = useDetails(id);
  const [way, setWay] = useState<Way | null>(null);
  const [step, setStep] = useState<'way' | 'points'>('way');
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [target, setTarget] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [err, run] = useAction();
  const started = useRef(false);
  const best = useMemo(() => {
    if (!d) return null;
    // Every block may be used once; the most fitting one wins.
    const used = new Set<string>();
    const pick: Record<string, string> = {};
    for (const p of d.points) if (p.target) { pick[p.ch] = p.target.uuid; used.add(p.target.uuid); }
    for (const p of d.points) {
      const c = d.candidates[p.ch]?.find((x) => x.score >= 50 && !x.usedBy && !used.has(x.uuid));
      if (c && !pick[p.ch]) { pick[p.ch] = c.uuid; used.add(c.uuid); }
    }
    return pick;
  }, [d]);
  useEffect(() => {
    if (!d || !best || started.current) return;
    started.current = true;
    setTarget(best);
    setActive(Object.fromEntries(d.points.map((p) => [p.ch, p.active])));
    setWay(item?.way ?? (Object.keys(best).length || !d.points.some((p) => p.xmlPossible) ? 'direct' : 'xml'));
  }, [d, best]);
  // The tick is for exactly this block.
  useEffect(() => setConfirmed(false), [way, JSON.stringify(target)]);
  if (!item) return null;
  const xmlOk = d?.points.some((p) => p.xmlPossible) ?? true;
  // Home Assistant would operate a gate, door or alarm system of the Miniserver.
  const gate = way === 'direct' && !!d?.points.some((p) => p.readable && d.candidates[p.ch]?.some((x) => x.uuid === target[p.ch] && x.sensitive));
  const ask = item.sensitive || gate;
  const chosen = d?.points.filter((p) => (way === 'xml' ? active[p.ch] && p.xmlPossible : target[p.ch])) ?? [];

  const save = async () => {
    const points = d!.points.map((p) => (way === 'xml'
      ? { ch: p.ch, active: !!active[p.ch] && p.xmlPossible }
      : { ch: p.ch, active: !!target[p.ch], ...(target[p.ch] ? { uuid: target[p.ch] } : {}) }));
    const r = await run(async () => { await call('link/save', { id, way, points, confirmed }); return true; });
    if (!r) return;
    clearDraft();
    if (way === 'direct') { openFlow({ kind: 'check', id }); return; }
    const e = await run(() => call<ExportInfo>('export/create', { scope: 'one', id }));
    if (e) openFlow({ kind: 'import', id: e.id });
  };

  const hasBlock = Object.keys(best ?? {}).length > 0;
  const card = (w: Way, icon: string, disabled = false) => (
    <label class={`way-card${way === w ? ' chosen' : ''}${disabled ? ' disabled' : ''}`}>
      <input type="radio" name="way" checked={way === w} disabled={disabled} onChange={() => setWay(w)} />
      <Icon name={icon} size={28} />
      <span class="grow"><b>{t(`bring.${w}`)}</b>{(w === 'direct') === hasBlock && !disabled && <em class="tag">{t('bring.recommended')}</em>}
        <span class="muted block">{t(disabled ? 'bring.xmlNoText' : `bring.${w}Text`)}</span></span>
    </label>
  );
  if (step === 'way') {
    return (
      <Dialog key="way" title={t('bring.title', { name: item.name })} sub={t('ui.step', { n: 1, of: 2 })} onClose={close}
        footer={<><span class="grow" /><Button kind="primary" icon="right" disabled={!way} onClick={() => setStep('points')}>{t('ui.next')}</Button></>}>
        {loadErr && <Notice msg={loadErr} />}
        <p>{t('bring.question')}</p>
        {d ? <div class="ways" role="radiogroup" aria-label={t('bring.question')}>{card('direct', 'link')}{card('xml', 'file', !xmlOk)}</div> : <div class="skeleton tall" />}
      </Dialog>
    );
  }
  const several = d!.points.length > 1;
  const optionText = (x: ItemDetails['candidates'][string][number]) =>
    `${x.name}${x.room ? ` (${x.room})` : ''}${x.usedBy ? ` – ${t('bring.used', { name: x.usedBy })}` : x.score >= 50 ? ` – ${t('bring.fits')}` : ''}`;
  return (
    <Dialog key="points" title={t('bring.title', { name: item.name })} sub={t('ui.step', { n: 2, of: 2 })} onClose={close} onBack={() => setStep('way')}
      footer={<><span class="grow" /><Button kind="primary" icon={way === 'direct' ? 'link' : 'file'} disabled={!chosen.length || (ask && !confirmed)} onClick={save}>{t(way === 'direct' ? 'bring.connect' : 'bring.create')}</Button></>}>
      {err && <Notice msg={err} />}
      <p>{t(way === 'direct' ? 'bring.chooseBlock' : 'bring.choosePoints')}</p>
      {way === 'direct' ? <>
        {d!.points.map((p) => {
          const c = d!.candidates[p.ch] ?? [];
          return c.length ? (
            <Select key={p.ch} label={several ? chName(p.ch) : t('bring.block')} value={target[p.ch] ?? ''} onChange={(v) => setTarget({ ...target, [p.ch]: v })}
              options={[['', t(several ? 'bring.notUsed' : 'bring.pick')], ...c.map((x): [string, string] => [x.uuid, optionText(x)])]} />
          ) : several ? <div class="field" key={p.ch}><b>{chName(p.ch)}</b><small>{t('bring.noBlockFor')}</small></div> : null;
        })}
        {d!.points.some((p) => d!.candidates[p.ch]?.length)
          ? <p class="muted small">{t('bring.directHint')}</p>
          : <Notice kind="info" title={t('bring.noBlock')} text={t('bring.noBlockText')} />}
      </> : (
        <ul class="points">{d!.points.map((p) => (
          <li key={p.ch}><Check state={!!active[p.ch] && p.xmlPossible} disabled={!p.xmlPossible} label={chName(p.ch)} onChange={(v) => setActive({ ...active, [p.ch]: v })}>
            <b>{chName(p.ch)}</b><span class="muted small block">{t(!p.xmlPossible ? 'bring.textOnlyDirect' : p.readable && p.writable ? 'bring.inOut' : p.readable ? 'bring.in' : 'bring.out')}</span></Check>
            <span class="row-value">{valueText(p.value)}</span></li>
        ))}</ul>
      )}
      {ask && <ConfirmBox state={confirmed} onChange={setConfirmed} device={item.sensitive} block={gate} />}
    </Dialog>
  );
}

/** Watches whether values and commands arrive, as far as that can be measured. */
function CheckFlow({ id, close }: { id: string; close(): void }) {
  const item = useStore().items.get(id);
  const [r, set] = useState<TestResult | null>(null);
  const [err, run] = useAction();
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const again = async () => {
      const x = await run(() => call<TestResult>('item/test', { id }));
      if (!alive) return;
      if (x) set(x);
      timer = setTimeout(again, 2500);
    };
    void again();
    return () => { alive = false; clearTimeout(timer); };
  }, [id]);
  return (
    <Dialog title={t('check.title', { name: item?.name ?? '' })} onClose={close} footer={<><span class="grow" /><Button kind="primary" icon="check" onClick={close}>{t('ui.finish')}</Button></>}>
      {err && <Notice msg={err} />}
      {r ? <TestView r={r} /> : <div class="skeleton tall" />}
      <p class="muted">{t(item?.way === 'xml' ? 'check.tryXml' : 'check.tryDirect')}</p>
    </Dialog>
  );
}

// --- Export and import ------------------------------------------------------

function Export({ close }: { close(): void }) {
  const s = useStore();
  const [scope, setScope] = useState<'new' | 'all'>('new');
  const [err, run] = useAction();
  const [n, setN] = useState<{ new: string[]; all: string[] } | null>(null);
  useEffect(() => {
    void run(() => call<{ new: string[]; all: string[] }>('export/plan')).then((r) => { if (r) { setN(r); if (!r.new.length) setScope('all'); } });
  }, []);
  const names = n?.[scope] ?? [];
  const create = async () => { const e = await run(() => call<ExportInfo>('export/create', { scope })); if (e) openFlow({ kind: 'import', id: e.id }); };
  return (
    <Dialog title={t('export.title')} onClose={close} footer={<><span class="grow" /><Button kind="primary" icon="file" disabled={!names.length} onClick={create}>{t('export.create')}</Button></>}>
      {err && <Notice msg={err} />}
      <p>{t('export.intro')}</p>
      {!n ? <div class="skeleton" /> : !n.all.length ? <Notice kind="info" title={t('export.empty')} text={t('export.emptyText')} /> : <>
        <div class="ways" role="radiogroup" aria-label={t('export.title')}>{(['new', 'all'] as const).map((x) => (
          <label key={x} class={`way-card${scope === x ? ' chosen' : ''}${n[x].length ? '' : ' disabled'}`}><input type="radio" name="scope" checked={scope === x} disabled={!n[x].length} onChange={() => setScope(x)} />
            <span class="grow"><b>{t(`export.${x}`, { n: n[x].length })}</b><span class="muted block">{t(`export.${x}Text`)}</span></span></label>))}</div>
        <p class="muted small">{names.slice(0, 12).join(', ')}{names.length > 12 ? ` … +${names.length - 12}` : ''}</p></>}
      {s.meta!.exports.length > 0 && <More title={t('export.earlier')}><ul class="plainlist">{s.meta!.exports.slice().reverse().map((e) => (
        <li key={e.id}><button type="button" class="textlink" onClick={() => openFlow({ kind: 'import', id: e.id })}>{ago(e.createdAt)}: {e.names.slice(0, 4).join(', ')}{e.names.length > 4 ? ' …' : ''}</button>
          <span class="muted small"> {t(e.confirmed ? 'export.confirmed' : 'export.open')}</span></li>))}</ul></More>}
    </Dialog>
  );
}

function Import({ id, close }: { id: string; close(): void }) {
  const s = useStore();
  const e = s.meta!.exports.find((x) => x.id === id);
  const [err, run] = useAction();
  if (!e) return null;
  const confirm = async () => {
    const r = await run(() => call<{ check?: string }>('export/confirm', { id }));
    if (!r) return;
    if (r.check) openFlow({ kind: 'check', id: r.check }); else { toast(t('ui.done')); close(); }
  };
  return (
    <Dialog title={t('import.title')} onClose={close} footer={<><Button onClick={close}>{t('import.later')}</Button><span class="grow" /><Button kind="primary" icon="check" onClick={confirm}>{t('import.done')}</Button></>}>
      {err && <Notice msg={err} />}
      <ol class="guide">
        <li><b>{t('import.1')}</b>
          <div class="files">{e.files.map((f) => (
            <a class="file" key={f.name} href={store.api.fileUrl(e.id, f.name)} download={f.name}><Icon name="file" size={24} /><span class="grow"><b>{t(`import.file.${f.kind}`)}</b><span class="muted small block">{f.name} · {t('import.count', { n: f.count })}</span></span><Icon name="download" /></a>
          ))}</div></li>
        {e.files.some((f) => f.kind === 'in') && <li><b>{t('import.2in')}</b><p class="muted">{t('import.2inText')}</p></li>}
        {e.files.some((f) => f.kind === 'out') && <li><b>{t('import.2out')}</b><p class="muted">{t('import.2outText')}</p></li>}
        <li><b>{t('import.3')}</b><p class="muted">{t('import.3Text')}</p></li>
        <li><b>{t('import.4')}</b><p class="muted">{t('import.4Text')}</p></li>
      </ol>
      <Notice kind="info" title={t('import.note')} text={t('import.noteText')} />
    </Dialog>
  );
}

// --- Own inputs and outputs -------------------------------------------------

const short = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
const NO_ENTITY = { kind: 'entity', itemId: '', ch: '' } as const;

function Own({ id, close }: { id?: string; close(): void }) {
  const s = useStore();
  const [o, setO] = useState<OwnInput>({ name: '', room: '', type: 'digital', unit: '', direction: 'both', link: NO_ENTITY });
  const [err, run] = useAction();
  const [pts, setPts] = useState<PointInfo[]>([]);
  const [attrs, setAttrs] = useState<AttributeInfo[]>([]);
  const [q, setQ] = useState('');
  useEffect(() => { if (id) void run(() => call<ItemDetails>('item/details', { id })).then((d) => { if (d?.own) { setO(d.own); setWas(d.own); setGate(item?.way === 'direct' && d.points.some((p) => p.target && d.candidates[p.ch]?.some((x) => x.uuid === p.target!.uuid && x.sensitive))); } }); }, [id]);
  const [was, setWas] = useState<OwnInput>();
  /** Directly connected to a gate, door or alarm system of the Miniserver. */
  const [gate, setGate] = useState(false);
  const item = id ? s.items.get(id) : undefined;
  const [confirmed, setConfirmed] = useState(false);
  const link = o.link;
  const entity = link.kind === 'entity' ? link.itemId : '';
  /** The suggested name follows the attribute until somebody types another one. */
  const nameFor = (x: OwnInput, itemId: string, attr = '') => {
    const base = s.items.get(itemId)?.name ?? '';
    const suggested = (a: string) => (a ? `${base} ${a.replaceAll('_', ' ')}` : base);
    const before = x.link.kind === 'entity' ? x.link.attr ?? '' : '';
    return !x.name.trim() || x.name === suggested(before) ? suggested(attr) : x.name;
  };
  const chooseAttr = (a: AttributeInfo) => setO((x) => (x.link.kind !== 'entity' ? x : {
    ...x, link: { kind: 'entity', itemId: x.link.itemId, ch: '', attr: a.name }, type: a.type, unit: a.unit, direction: 'toLoxone', name: nameFor(x, x.link.itemId, a.name),
  }));
  const choose = (p: PointInfo, itemId: string) => setO((x) => ({
    ...x, link: { kind: 'entity', itemId, ch: p.ch }, type: p.type === 'pulse' ? 'digital' : p.type, unit: p.unit ?? '',
    direction: p.readable && p.writable ? 'both' : p.readable ? 'toLoxone' : 'fromLoxone',
    name: nameFor(x, itemId), room: x.room || s.items.get(itemId)?.room || '',
  }));
  useEffect(() => {
    setPts([]);
    setAttrs([]);
    if (!entity) return;
    void run(() => call<ItemDetails>('item/details', { id: entity })).then((d) => {
      if (!d) return;
      setPts(d.points);
      setAttrs(d.attributes ?? []);
      // An existing point keeps what was saved for it, also while the device does not report this value.
      if (link.kind === 'entity' && (link.attr || link.ch)) return;
      if (d.points[0]) choose(d.points[0], entity);
    });
  }, [entity]);
  const words = q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const found = s.list.filter((i) => i.source === 'ha' && words.every((w) => `${i.name} ${i.room}`.toLocaleLowerCase().includes(w)))
    .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40);
  const chosen = entity ? s.items.get(entity) : undefined;
  /** The saved value is not reported right now. */
  const missing = link.kind === 'entity' && !!link.ch && pts.length > 0 && !pts.some((p) => p.ch === link.ch);
  const okLink = link.kind === 'entity' ? !!(link.itemId && (link.ch || link.attr))
    : (o.direction === 'fromLoxone' || !!link.stateTopic.trim()) && (o.direction === 'toLoxone' || !!link.commandTopic.trim());
  const running = !!id && !!s.items.get(id)?.selected;
  const askBlock = running && gate && ownDrivesOther(was, o);
  const askDevice = running && ownNeedsConfirm(was, o, (p) => ownGuarded(p, p.link.kind === 'entity' && !!s.items.get(p.link.itemId)?.sensitive));
  const ask = askBlock || askDevice || (running && err?.code === 'link.confirm');
  // The tick is for exactly this device; another one needs its own.
  useEffect(() => setConfirmed(false), [JSON.stringify(o.link), o.direction, o.name]);
  const save = async () => {
    const r = await run(() => call<{ id: string }>('own/save', { ...o, ...(id ? { id } : {}), ...(ask ? { confirmed } : {}) }));
    if (!r) return;
    if (running) { toast(t('ui.saved')); close(); } else openFlow({ kind: 'bring', id: r.id });
  };
  return (
    <Dialog title={t(id ? 'own.edit' : 'own.title')} onClose={close} footer={<><span class="grow" />
      <Button kind="primary" icon={running ? 'check' : 'right'} disabled={!o.name.trim() || !okLink || (ask && !confirmed)} onClick={save}>{t(running ? 'ui.save' : 'ui.next')}</Button></>}>
      {err && <Notice msg={err} />}
      <Select label={t('own.with')} value={link.kind} options={[['entity', t('own.entity')], ['mqtt', t('own.mqtt')]]}
        onChange={(k) => setO({ ...o, link: k === 'entity' ? NO_ENTITY : { kind: 'mqtt', stateTopic: '', commandTopic: '', path: '' } })} />
      {link.kind === 'entity' ? <>
        {chosen ? (
          <div class="link-card"><span class={`cat ${chosen.category}`}><Icon name={chosen.category} /></span><span class="grow"><b>{chosen.name}</b><span class="muted small block">{roomOf(chosen)}</span></span>
            <Button kind="quiet" icon="close" label={t('own.other')} onClick={() => setO({ ...o, link: NO_ENTITY })} /></div>
        ) : <>
          <Field label={t('own.find')} value={q} onInput={setQ} type="search" placeholder={t('devices.search')} />
          <ul class="picker">{found.map((i) => <li key={i.id}><button type="button" onClick={() => setO({ ...o, link: { kind: 'entity', itemId: i.id, ch: '' } })}><Icon name={i.category} size={18} /><span class="grow">{i.name}</span><span class="muted small">{roomOf(i)}</span></button></li>)}
            {!found.length && <li class="muted">{t('devices.noMatch')}</li>}</ul></>}
        {!link.attr && (pts.length > 1 || missing) && <Select label={t('own.value')} value={link.ch} options={[...pts.map((p): [string, string] => [p.ch, chName(p.ch)]), ...(missing ? [[link.ch, chName(link.ch)] as [string, string]] : [])]} onChange={(ch) => { const p = pts.find((x) => x.ch === ch); if (p) choose(p, link.itemId); }} />}
        {chosen && (attrs.length > 0 || link.attr) && <Select label={t('own.attribute')} help={t('own.attributeHelp')} value={link.attr ?? ''}
          options={[['', t('own.attributeNone')], ...attrs.map((a): [string, string] => [a.name, `${a.name} (${short(valueText(a.value))})`]), ...(link.attr && !attrs.some((a) => a.name === link.attr) ? [[link.attr, link.attr] as [string, string]] : [])]}
          onChange={(n) => { const a = attrs.find((x) => x.name === n); if (a) chooseAttr(a); else if (!n && pts[0]) choose(pts[0], link.itemId); }} />}
      </> : <>
        <Select label={t('own.direction')} value={o.direction} onChange={(direction) => setO({ ...o, direction })} options={[['both', t('own.both')], ['toLoxone', t('own.toLoxone')], ['fromLoxone', t('own.fromLoxone')]]} />
        {o.direction !== 'fromLoxone' && <Field label={t('own.stateTopic')} help={t('own.stateHelp')} value={link.stateTopic} onInput={(v) => setO({ ...o, link: { ...link, stateTopic: v } })} />}
        {o.direction !== 'toLoxone' && <Field label={t('own.commandTopic')} help={t('own.commandHelp')} value={link.commandTopic} onInput={(v) => setO({ ...o, link: { ...link, commandTopic: v } })} />}
        {o.direction !== 'fromLoxone' && <More><Field label={t('own.path')} help={t('own.pathHelp')} value={link.path} onInput={(v) => setO({ ...o, link: { ...link, path: v } })} /></More>}
      </>}
      {(link.kind === 'mqtt' || chosen) && <>
        <Field label={t('own.name')} help={t('own.nameHelp')} value={o.name} onInput={(name) => setO({ ...o, name })} />
        <Field label={t('own.room')} value={o.room} onInput={(room) => setO({ ...o, room })} />
        {(link.kind === 'mqtt' || link.attr) && <Select label={t('own.type')} {...(link.kind === 'entity' && o.type === 'text' ? { help: t('own.attributeOnlyDirect') } : {})} value={o.type} onChange={(type) => setO({ ...o, type })} options={[['digital', t('own.digital')], ['analog', t('own.analog')], ['text', t('own.text')]]} />}
        {o.type === 'analog' && <Field label={t('own.unit')} value={o.unit} placeholder="°C" onInput={(unit) => setO({ ...o, unit })} />}
      </>}
      {ask && <ConfirmBox state={confirmed} onChange={setConfirmed} device={askDevice || !askBlock} block={askBlock} />}
    </Dialog>
  );
}

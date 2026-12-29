import { useEffect, useRef, useState } from 'preact/hooks';
import type { LogLine, PartHealth, Settings as S } from '../src/shared/types.ts';
import { call } from './api.ts';
import { HaForm, LoxoneForm, MqttForm, TestButton, type Secret } from './connections.tsx';
import { openFlow } from './flows.tsx';
import { getLang, hint, t, tm } from './i18n.ts';
import { Icon } from './icons.tsx';
import { Button, Check, Field, More, Notice, Select, toast, useAction, useStore } from './parts.tsx';

function State({ h, part }: { h: PartHealth; part: string }) {
  const [cls, icon] = h.state === 'ok' ? ['ok', 'check'] : h.state === 'error' ? ['problem', 'warn'] : ['waiting', 'clock'];
  return (
    <>
      <p class={`status ${cls}`}><Icon name={icon!} size={15} /><span>{t(`part.${h.state}`)}{h.detail && h.state === 'ok' ? ` · ${h.detail}` : ''}</span></p>
      {h.state === 'error' && <Notice title={tm(h.msg)} text={hint(h.msg)}>
        <div class="btns"><Button icon="refresh" onClick={() => call('retry', { part }).catch(() => {})}>{t('set.retry')}</Button></div></Notice>}
    </>
  );
}

export function Settings() {
  const m = useStore().meta!;
  const [v, setV] = useState<S>(m.settings);
  const [pw, setPw] = useState<Secret>(null);
  const [mpw, setMpw] = useState<Secret>(null);
  const [token, setToken] = useState<Secret>(null);
  const [err, run] = useAction();
  const [saveErr, runSave, setSaveErr] = useAction();
  const app = m.mode === 'app';
  const dirty = JSON.stringify(v) !== JSON.stringify(m.settings) || pw !== null || mpw !== null || token !== null;
  // Also after typing the old value again: the message belonged to what was refused.
  useEffect(() => { if (!dirty) setSaveErr(null); }, [dirty]);
  const reset = () => { setPw(null); setMpw(null); setToken(null); };
  const save = async () => {
    const ok = await runSave(async () => {
      await call('settings/save', { ...v, loxone: { ...v.loxone, password: pw }, mqtt: { ...v.mqtt, password: mpw }, ha: { ...v.ha, token } });
      return true;
    });
    if (ok) { reset(); toast(t('ui.saved')); }
  };
  // Take over what the server made of it, e.g. a cleaned address.
  const before = useRef(JSON.stringify(m.settings));
  useEffect(() => {
    const now = JSON.stringify(m.settings);
    if (now !== before.current) { before.current = now; setV(m.settings); }
  }, [m.settings]);
  const direct = (p: Partial<S>) => { setV({ ...v, ...p }); void run(() => call('settings/save', p)); };
  return (
    <div class="page narrow">
      <div class="page-head"><h1>{t('page.settings')}</h1></div>
      {err && <Notice msg={err} />}
      <section class="card"><h2>{t('set.general')}</h2>
        <Select label={t('set.lang')} value={v.lang} onChange={(lang) => direct({ lang })} options={[['auto', t('set.langAuto')], ['de', 'Deutsch'], ['en', 'English']]} />
        <Check state={v.autoAdopt} label={t('set.adopt')} onChange={(autoAdopt) => direct({ autoAdopt })}>{t('set.adopt')}<span class="muted small block">{t('set.adoptHelp')}</span></Check>
        <Check state={v.showDiagnostic} label={t('set.diag')} onChange={(showDiagnostic) => direct({ showDiagnostic })}>{t('set.diag')}<span class="muted small block">{t('set.diagHelp')}</span></Check>
      </section>
      <section class="card"><h2>Miniserver</h2><State h={m.health.loxone} part="loxone" />
        <LoxoneForm v={v.loxone} onChange={(loxone) => setV({ ...v, loxone })} password={pw} onPassword={setPw} />
        <TestButton action="loxone/test" body={{ ...v.loxone, password: pw }} /></section>
      <section class="card"><h2>{t('setup.mqtt')}</h2><State h={m.health.mqtt} part="mqtt" />
        <MqttForm v={v.mqtt} onChange={(mqtt) => setV({ ...v, mqtt })} password={mpw} onPassword={setMpw} app={app} />
        <TestButton action="mqtt/test" body={{ ...v.mqtt, password: mpw }} /></section>
      <section class="card"><h2>{t('setup.ha')}</h2><State h={m.health.ha} part="ha" />
        <HaForm v={v.ha} onChange={(ha) => setV({ ...v, ha })} token={token} onToken={setToken} app={app} />
        <TestButton action="ha/test" body={{ ...v.ha, token }} /></section>
      <section class="card"><h2>{t('set.xml')}</h2><p class="muted">{t('set.xmlText')}</p>
        <Button icon="file" onClick={() => openFlow({ kind: 'export' })}>{t('set.xmlOpen')}</Button>
        <More>
          <Field label={t('set.bridgeHost')} help={t('set.bridgeHostHelp', { hosts: m.hostCandidates.join(', ') || '–' })} value={v.xml.bridgeHost} placeholder={m.hostCandidates[0] ?? ''}
            onInput={(bridgeHost) => setV({ ...v, xml: { ...v.xml, bridgeHost } })} />
          <Field label={t('set.httpPort')} help={t('set.httpPortHelp')} type="number" value={String(v.xml.httpPort)} onInput={(x) => setV({ ...v, xml: { ...v.xml, httpPort: Number(x) } })} />
          <Field label={t('set.udpPort')} help={t('set.udpPortHelp')} type="number" value={String(v.xml.udpPort)} onInput={(x) => setV({ ...v, xml: { ...v.xml, udpPort: Number(x) } })} />
        </More></section>
      <Backup />
      <Log />
      <p class="muted small center">Loxone2MQTT {m.version}</p>
      {dirty && <div class="applybar settings">{saveErr && <Notice msg={saveErr} />}<strong>{t('set.unsaved')}</strong>
        <Button kind="quiet" onClick={() => { setV(m.settings); reset(); }}>{t('devices.discard')}</Button>
        <Button kind="primary" icon="check" onClick={save}>{t('ui.save')}</Button></div>}
    </div>
  );
}

function Backup() {
  const [err, run] = useAction();
  const [text, setText] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const download = async () => {
    const data = await run(() => call('backup/get'));
    if (!data) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = `loxone2mqtt-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const restore = async () => {
    const ok = await run(async () => { await call('backup/restore', { text }); return true; });
    setText(null);
    if (ok) toast(t('backup.restored'));
  };
  return (
    <section class="card"><h2>{t('backup.title')}</h2><p class="muted">{t('backup.text')}</p>
      {err && <Notice msg={err} />}
      <div class="btns"><Button icon="download" onClick={download}>{t('backup.save')}</Button><Button onClick={() => file.current?.click()}>{t('backup.load')}</Button></div>
      <input ref={file} type="file" accept=".json,application/json" hidden
        onChange={async (e) => { const el = e.currentTarget; const f = el.files?.[0]; if (f) setText(await f.text()); el.value = ''; }} />
      {text !== null && <Notice kind="warn" title={t('backup.ask')}><div class="btns">
        <Button kind="danger" onClick={restore}>{t('backup.replace')}</Button><Button onClick={() => setText(null)}>{t('ui.cancel')}</Button></div></Notice>}
    </section>
  );
}

function Log() {
  const [lines, set] = useState<LogLine[] | null>(null);
  const [onlyBad, setOnlyBad] = useState(false);
  const [err, run] = useAction();
  const load = async () => { const r = await run(() => call<LogLine[]>('log')); if (r) set(r); };
  const shown = lines?.filter((l) => !onlyBad || l.level === 'warn' || l.level === 'error').slice(-300).reverse();
  return (
    <section class="card"><h2>{t('log.title')}</h2>{err && <Notice msg={err} />}
      <div class="btns"><Button icon={lines ? 'refresh' : 'text'} onClick={load}>{t(lines ? 'log.reload' : 'log.show')}</Button>
        {lines && <Check state={onlyBad} label={t('log.onlyBad')} onChange={setOnlyBad}>{t('log.onlyBad')}</Check>}</div>
      {shown && (shown.length
        ? <ol class="log" tabIndex={0} aria-label={t('log.title')}>{shown.map((l, i) => <li key={i} class={l.level}><time>{new Date(l.time).toLocaleTimeString(getLang())}</time> <b>{l.area}</b> {l.text}</li>)}</ol>
        : <p class="muted">{t('log.empty')}</p>)}
    </section>
  );
}

// Forms for the three connections, used by the first start and by the settings.
import { useState } from 'preact/hooks';
import type { Settings as S, TestResult } from '../src/shared/types.ts';
import { call } from './api.ts';
import { TestView } from './flows.tsx';
import { t } from './i18n.ts';
import { Button, Check, Field, More, Notice, Select, useAction, useStore } from './parts.tsx';

type SetFn<T> = (v: T) => void;
/** null = unchanged, "" = delete, text = new */
export type Secret = string | null;

export function PasswordField(p: { label: string; has: boolean; value: Secret; onChange: SetFn<Secret>; help?: string }) {
  return (
    <div>
      <Field label={p.label} type="password" autocomplete="new-password" value={p.value ?? ''} placeholder={p.has && p.value !== '' ? t('set.keep') : ''}
        help={p.value === '' && p.has ? t('set.willDelete') : p.help} onInput={(v) => p.onChange(v === '' ? null : v)} />
      {p.has && p.value === null && <button type="button" class="textlink small" onClick={() => p.onChange('')}>{t('set.deletePassword')}</button>}
    </div>
  );
}

export function TestButton({ action, body, onOk, primary, label }: { action: string; body: unknown; onOk?: () => void; primary?: boolean; label?: string }) {
  const [r, set] = useState<TestResult | null>(null);
  const [err, run] = useAction();
  const click = async () => {
    set(null);
    const x = await run(() => call<TestResult>(action, body));
    if (x) { set(x); if (x.ok) onOk?.(); }
  };
  return (
    <div class="tester">
      <Button kind={primary ? 'primary' : 'plain'} icon="play" onClick={click}>{label ?? t('set.test')}</Button>
      {err && <Notice msg={err} />}
      {r && <TestView r={r} />}
    </div>
  );
}

/** A saved password belongs to the saved address; for another one it has to be entered again. */
const kept = (has: boolean, now: unknown[], saved: unknown[]): boolean => has && now.every((x, i) => String(x).trim() === String(saved[i] ?? '').trim());

export function LoxoneForm({ v, onChange, password, onPassword }: { v: S['loxone']; onChange: SetFn<S['loxone']>; password: Secret; onPassword: SetFn<Secret> }) {
  const old = useStore().meta?.settings.loxone;
  return (
    <>
      <Field label={t('set.address')} help={t('set.addressHelp')} placeholder="192.168.1.10" value={v.address} onInput={(address) => onChange({ ...v, address })} />
      <Field label={t('set.user')} help={t('set.userHelp')} value={v.user} onInput={(user) => onChange({ ...v, user })} />
      <PasswordField label={t('set.password')} has={kept(v.hasPassword, [v.address], [old?.address])} value={password} onChange={onPassword} />
      <More><Check state={v.ignoreCertificate} label={t('set.ignoreCert')} onChange={(ignoreCertificate) => onChange({ ...v, ignoreCertificate })}>
        {t('set.ignoreCert')}<span class="muted small block">{t('set.ignoreCertHelp')}</span></Check></More>
    </>
  );
}

export function MqttForm({ v, onChange, password, onPassword, app }: { v: S['mqtt']; onChange: SetFn<S['mqtt']>; password: Secret; onPassword: SetFn<Secret>; app: boolean }) {
  const manual = !app || v.mode === 'manual', old = useStore().meta?.settings.mqtt;
  return (
    <>
      {app && <Select label={t('set.mqttMode')} value={v.mode} onChange={(mode) => onChange({ ...v, mode })} options={[['auto', t('set.auto')], ['manual', t('set.manual')]]} />}
      {manual && <>
        <Field label={t('set.mqttHost')} help={t('set.mqttHostHelp')} placeholder="192.168.1.20" value={v.host} onInput={(host) => onChange({ ...v, host })} />
        <Field label={t('set.user')} value={v.user} onInput={(user) => onChange({ ...v, user })} />
        <PasswordField label={t('set.password')} has={kept(v.hasPassword, [v.host, v.port, v.tls], [old?.host, old?.port, old?.tls])} value={password} onChange={onPassword} />
      </>}
      <More>
        {manual && <>
          <Field label={t('set.port')} type="number" value={String(v.port)} onInput={(x) => onChange({ ...v, port: Number(x) })} />
          <Check state={v.tls} label={t('set.tls')} onChange={(tls) => onChange({ ...v, tls })}>{t('set.tls')}</Check></>}
        <Field label={t('set.prefix')} help={t('set.prefixHelp')} value={v.discoveryPrefix} onInput={(discoveryPrefix) => onChange({ ...v, discoveryPrefix })} />
        <Field label={t('set.base')} value={v.baseTopic} onInput={(baseTopic) => onChange({ ...v, baseTopic })} />
      </More>
    </>
  );
}

export function HaForm({ v, onChange, token, onToken, app }: { v: S['ha']; onChange: SetFn<S['ha']>; token: Secret; onToken: SetFn<Secret>; app: boolean }) {
  const old = useStore().meta?.settings.ha;
  return (
    <>
      {app && <Select label={t('set.haMode')} value={v.mode} onChange={(mode) => onChange({ ...v, mode })} options={[['auto', t('set.auto')], ['manual', t('set.manual')]]} />}
      {(!app || v.mode === 'manual') && <>
        <Field label={t('set.haUrl')} placeholder="http://192.168.1.20:8123" value={v.url} onInput={(url) => onChange({ ...v, url })} />
        <PasswordField label={t('set.haToken')} help={t('set.haTokenHelp')} has={kept(v.hasToken, [v.url], [old?.url])} value={token} onChange={onToken} />
      </>}
    </>
  );
}

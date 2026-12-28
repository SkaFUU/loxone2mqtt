import { useState } from 'preact/hooks';
import type { Settings } from '../src/shared/types.ts';
import { call } from './api.ts';
import { go } from './app.tsx';
import { HaForm, LoxoneForm, MqttForm, TestButton, type Secret } from './connections.tsx';
import { t, tm } from './i18n.ts';
import { Icon } from './icons.tsx';
import { Button, Notice, useAction, useStore } from './parts.tsx';

export function Setup() {
  const m = useStore().meta!;
  const [step, setStep] = useState<'loxone' | 'ha'>('loxone');
  const [v, setV] = useState<Settings>(m.settings);
  const [pw, setPw] = useState<Secret>(null);
  const [mpw, setMpw] = useState<Secret>(null);
  const [token, setToken] = useState<Secret>(null);
  const [good, setGood] = useState(false);
  const [err, run] = useAction();
  const app = m.mode === 'app';
  const body = { ...v.loxone, password: pw };
  const first = step === 'loxone';

  const saveLoxone = async () => {
    const ok = await run(async () => { await call('settings/save', { loxone: body }); return true; });
    if (ok) setStep('ha');
  };
  const finish = async () => {
    const ok = await run(async () => {
      await call('settings/save', { mqtt: { ...v.mqtt, password: mpw }, ha: { ...v.ha, token } });
      await call('setup/done');
      return true;
    });
    if (ok) go('devices');
  };
  const missing = app && m.health.mqtt.state !== 'ok' && m.health.mqtt.state !== 'connecting';
  return (
    <main class="setup" id="main">
      <div class="setup-head">
        <span class="brand-mark big"><Icon name="bridge" size={34} /></span>
        <h1>{t(first ? 'setup.welcome' : 'setup.haTitle')}</h1>
        <p class="muted">{t(first ? 'setup.intro' : app ? 'setup.haAuto' : 'setup.haManual')}</p>
      </div>
      <ol class="progress" aria-label={t('ui.step', { n: first ? 1 : 2, of: 3 })}>
        <li class={first ? 'now' : 'done'}>{t('setup.s1')}</li><li class={first ? '' : 'now'}>{t('setup.s2')}</li><li>{t('setup.s3')}</li>
      </ol>
      <div class="card">
        {err && <Notice msg={err} />}
        {first ? (
          <form onSubmit={(e) => e.preventDefault()}>
            <LoxoneForm v={v.loxone} onChange={(loxone) => { setV({ ...v, loxone }); setGood(false); }} password={pw} onPassword={(p) => { setPw(p); setGood(false); }} />
            <TestButton action="loxone/test" body={body} primary={!good} label={t('setup.test')} onOk={() => setGood(true)} />
            {good && <div class="btns end"><Button kind="primary" icon="right" onClick={saveLoxone}>{t('ui.next')}</Button></div>}
          </form>
        ) : (
          <form onSubmit={(e) => e.preventDefault()}>
            {app ? <>
              {(['mqtt', 'ha'] as const).map((p) => {
                const h = m.health[p];
                return (
                  <div class={`auto ${h.state}`} key={p}><Icon name={h.state === 'ok' ? 'check' : h.state === 'connecting' ? 'refresh' : 'warn'} />
                    <b class="grow">{t(`setup.${p}`)}</b><span>{h.state === 'error' ? tm(h.msg) : t(`part.${h.state}`)}</span></div>
                );
              })}
              {missing && <Notice kind="warn" msg={{ code: 'mqtt.noService' }} />}
            </> : <>
              <h2>{t('setup.mqtt')}</h2>
              <MqttForm v={v.mqtt} onChange={(mqtt) => setV({ ...v, mqtt })} password={mpw} onPassword={setMpw} app={app} />
              <TestButton action="mqtt/test" body={{ ...v.mqtt, password: mpw }} />
              <h2>{t('setup.ha')}</h2>
              <HaForm v={v.ha} onChange={(ha) => setV({ ...v, ha })} token={token} onToken={setToken} app={app} />
              <TestButton action="ha/test" body={{ ...v.ha, token }} />
            </>}
            <div class="btns"><Button icon="left" onClick={() => setStep('loxone')}>{t('ui.back')}</Button><span class="grow" />
              <Button kind="primary" icon="right" onClick={finish}>{t('setup.finish')}</Button></div>
          </form>
        )}
      </div>
    </main>
  );
}

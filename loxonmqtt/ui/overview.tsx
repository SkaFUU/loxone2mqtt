import type { PartHealth, Todo } from '../src/shared/types.ts';
import { call } from './api.ts';
import { go } from './app.tsx';
import { showDevices } from './devices.tsx';
import { openFlow } from './flows.tsx';
import { hint, t, tm } from './i18n.ts';
import { Icon } from './icons.tsx';
import { Button, toast, useStore } from './parts.tsx';

function Node({ icon, title, h }: { icon: string; title: string; h: PartHealth }) {
  const text = h.state === 'error' ? tm(h.msg) : t(`part.${h.state}`);
  return (
    <div class={`node ${h.state}`}>
      <span class="node-icon"><Icon name={icon} size={30} /></span>
      <h2>{title}</h2>
      <p class="node-state"><Icon name={h.state === 'ok' ? 'check' : h.state === 'connecting' ? 'refresh' : 'warn'} size={16} />{text}</p>
      {h.detail && h.state === 'ok' && <p class="muted small">{h.detail}</p>}
    </div>
  );
}

function Span({ ok, beat, count, label }: { ok: boolean; beat: number; count: number; label: string }) {
  return (
    <div class={`span ${ok ? 'ok' : 'cut'}`}>
      <div class="span-line">{ok && beat > 0 && <i key={beat} class={beat % 2 ? 'odd' : ''} />}{!ok && <span class="span-gap"><Icon name="close" size={14} /></span>}</div>
      <p class="muted small"><b>{count}</b> {label}</p>
    </div>
  );
}

function TodoCard({ todo, first }: { todo: Todo; first: boolean }) {
  const act: Record<Todo['kind'], [string, () => unknown]> = {
    'setup': ['todo.go.settings', () => go('settings')],
    'fix-loxone': ['todo.go.settings', () => go('settings')],
    'fix-mqtt': ['todo.go.settings', () => go('settings')],
    'fix-ha': ['todo.go.settings', () => go('settings')],
    'new-devices': ['todo.go.new', async () => { showDevices({ status: 'new' }); await call('seen').catch(() => {}); }],
    'choose': ['todo.go.choose', () => showDevices({})],
    'export': ['todo.go.export', () => openFlow({ kind: 'export' })],
    'import': ['todo.go.import', () => openFlow({ kind: 'import', id: todo.id ?? '' })],
    'problems': ['todo.go.problems', () => showDevices({ status: 'problem' })],
    'no-ui-password': ['todo.go.dismiss', async () => { await call('dismiss', { kind: todo.kind }).catch(() => {}); toast(t('ui.done')); }],
    'storage': ['todo.go.log', () => go('settings')],
  };
  const [label, run] = act[todo.kind];
  return (
    <li class={`todo ${todo.level}`}>
      <Icon name={todo.level === 'error' ? 'warn' : todo.level === 'info' ? 'info' : 'right'} />
      <div class="grow"><strong>{tm(todo.msg)}</strong>{hint(todo.msg) && <p>{hint(todo.msg)}</p>}</div>
      <Button kind={first ? 'primary' : 'plain'} onClick={run}>{t(label)}</Button>
    </li>
  );
}

export function Overview() {
  const s = useStore();
  const m = s.meta!;
  const { loxone, bridge, ha, mqtt } = m.health;
  // For a person, Home Assistant and its message broker are one place.
  const haSide: PartHealth = mqtt.state !== 'ok' ? mqtt : ha;
  const fine = loxone.state === 'ok' && haSide.state === 'ok' && bridge.state === 'ok';
  const problems = m.todos.some((x) => x.level !== 'info');
  return (
    <div class="page">
      <div class="page-head">
        <h1>{t(!fine ? 'overview.trouble' : problems ? 'overview.todo' : 'overview.fine')}</h1>
      </div>
      <section class="bridge" aria-label={t('overview.picture')}>
        <Node icon="server" title="Loxone" h={loxone} />
        <Span ok={loxone.state === 'ok'} beat={s.pulse} count={m.counts.toHa} label={t('overview.toHa')} />
        <Node icon="bridge" title={t('overview.bridge')} h={bridge} />
        <Span ok={haSide.state === 'ok'} beat={s.pulse} count={m.counts.toLoxone} label={t('overview.toLoxone')} />
        <Node icon="home" title="Home Assistant" h={haSide} />
      </section>
      {m.todos.length > 0 ? (
        <section>
          <h2 class="section">{t('overview.next')}</h2>
          <ul class="todos">{m.todos.map((x, i) => <TodoCard key={x.kind + (x.id ?? '')} todo={x} first={i === 0} />)}</ul>
        </section>
      ) : (
        <section class="calm">
          <Icon name="check" size={28} />
          <div><strong>{t('overview.nothing')}</strong><p class="muted">{t('overview.nothingText')}</p></div>
          <Button kind="primary" icon="devices" onClick={() => go('devices')}>{t('todo.go.choose')}</Button>
        </section>
      )}
    </div>
  );
}
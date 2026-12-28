import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ItemStatus, Msg } from '../src/shared/types.ts';
import { ApiError, store, type UiState } from './api.ts';
import { hint, t, tm } from './i18n.ts';
import { Icon } from './icons.tsx';

export function useStore(): UiState {
  const [s, set] = useState(store.state);
  useEffect(() => {
    const f = () => set(store.state);
    f();
    store.subs.add(f);
    return () => { store.subs.delete(f); };
  }, []);
  return s;
}

export function Button(p: {
  children?: ComponentChildren; kind?: 'primary' | 'plain' | 'quiet' | 'danger'; icon?: string; onClick?: (() => unknown) | undefined;
  disabled?: boolean; type?: 'button' | 'submit'; label?: string; id?: string;
}) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const click = async () => {
    if (busy || !p.onClick) return;
    const r = p.onClick();
    if (r instanceof Promise) {
      setBusy(true);
      try { await r; } finally { if (alive.current) setBusy(false); }
    }
  };
  return (
    <button id={p.id} type={p.type ?? 'button'} class={`btn ${p.kind ?? 'plain'}${p.children ? '' : ' only-icon'}`} disabled={p.disabled}
      aria-busy={busy} aria-label={p.label} title={p.children ? undefined : p.label} onClick={click}>
      {busy ? <span class="spinner" /> : p.icon ? <Icon name={p.icon} size={18} /> : null}
      {p.children ? <span>{p.children}</span> : null}
    </button>
  );
}

/** Explains what happened and what to do about it. */
export function Notice(p: { msg?: Msg | undefined; kind?: 'error' | 'info' | 'ok' | 'warn'; title?: string; text?: string; children?: ComponentChildren }) {
  const kind = p.kind ?? 'error';
  const title = p.title ?? tm(p.msg);
  const text = p.text ?? hint(p.msg);
  return (
    <div class={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon name={kind === 'ok' ? 'check' : kind === 'info' ? 'info' : 'warn'} />
      <div><strong>{title}</strong>{text && <p>{text}</p>}{p.children}</div>
    </div>
  );
}

export function Dialog(p: { title: string; onClose(): void; children: ComponentChildren; footer?: ComponentChildren; side?: boolean; sub?: ComponentChildren; onBack?: (() => void) | undefined }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => { if (d.open) d.close(); };
  }, []);
  return (
    <dialog ref={ref} class={p.side ? 'side' : 'center'} aria-label={p.title}
      onCancel={(e) => { e.preventDefault(); p.onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) p.onClose(); }}>
      <div class="dialog-box">
        <header>
          {p.onBack && <Button kind="quiet" icon="left" label={t('ui.back')} onClick={p.onBack} />}
          <div class="dialog-title"><h2>{p.title}</h2>{p.sub && <div class="muted">{p.sub}</div>}</div>
          <Button kind="quiet" icon="close" label={t('ui.close')} onClick={p.onClose} />
        </header>
        <div class="dialog-body">{p.children}</div>
        {p.footer && <footer>{p.footer}</footer>}
      </div>
    </dialog>
  );
}

export function Check(p: { state: boolean | 'some'; label: string; onChange(on: boolean): void; disabled?: boolean; children?: ComponentChildren }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) { ref.current.indeterminate = p.state === 'some'; ref.current.checked = p.state === true; } });
  return (
    <label class="check" onClick={(e) => e.stopPropagation()}>
      <input ref={ref} type="checkbox" checked={p.state === true} disabled={p.disabled} aria-label={p.children ? undefined : p.label}
        onChange={(e) => p.onChange(e.currentTarget.checked)} />
      <span class="box"><Icon name={p.state === 'some' ? 'minus' : 'check'} size={14} /></span>
      {p.children && <span class="check-text">{p.children}</span>}
    </label>
  );
}

export function Field(p: { label: string; help?: string | undefined; value: string; onInput(v: string): void; type?: string; placeholder?: string; autocomplete?: string; required?: boolean; unit?: string }) {
  const id = useRef(`f${Math.random().toString(36).slice(2)}`).current;
  return (
    <div class="field">
      <label for={id}>{p.label}</label>
      <input id={id} type={(p.type ?? 'text') as 'text'} value={p.value} placeholder={p.placeholder} autocomplete={(p.autocomplete ?? 'off') as 'off'}
        spellcheck={false} required={p.required} aria-describedby={p.help ? `${id}h` : undefined} onInput={(e) => p.onInput(e.currentTarget.value)} />
      {p.help && <small id={`${id}h`}>{p.help}</small>}
    </div>
  );
}

export function Select<T extends string>(p: { label: string; value: T; options: [T, string][]; onChange(v: T): void; hideLabel?: boolean; help?: string }) {
  const id = useRef(`s${Math.random().toString(36).slice(2)}`).current;
  return (
    <div class="field">
      <label for={id} class={p.hideLabel ? 'sr' : ''}>{p.label}</label>
      <div class="select"><select id={id} value={p.value} onChange={(e) => p.onChange(e.currentTarget.value as T)}>
        {p.options.map(([v, text]) => <option key={v} value={v} selected={v === p.value}>{text}</option>)}
      </select><Icon name="down" size={16} /></div>
      {p.help && <small>{p.help}</small>}
    </div>
  );
}

const STATUS_ICON: Record<ItemStatus, string> = { off: 'minus', ok: 'check', waiting: 'clock', problem: 'warn', linked: 'link', unsupported: 'info' };
export function Status({ status }: { status: ItemStatus }) {
  if (status === 'off') return null;
  return <span class={`status ${status}`}><Icon name={STATUS_ICON[status]} size={15} /><span>{t(`status.${status}`)}</span></span>;
}

export function More({ title, children, open }: { title?: string; children: ComponentChildren; open?: boolean }) {
  return <details class="more" open={open}><summary><Icon name="chevron" size={16} />{title ?? t('ui.advanced')}</summary><div class="more-body">{children}</div></details>;
}

/** Runs an action and keeps the error for display. */
export function useAction(): [Msg | null, <T>(f: () => Promise<T>) => Promise<T | undefined>, (m: Msg | null) => void] {
  const [err, setErr] = useState<Msg | null>(null);
  const run = async <T,>(f: () => Promise<T>): Promise<T | undefined> => {
    setErr(null);
    try { return await f(); } catch (e) {
      setErr(e instanceof ApiError ? e.msg : { code: 'ui.failed' });
      return undefined;
    }
  };
  return [err, run, setErr];
}

// --- Short messages ---------------------------------------------------------

let show: (m: string) => void = () => {};
export const toast = (m: string): void => show(m);
export function Toasts() {
  const [m, set] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => { show = (text) => set({ text, n: Date.now() }); }, []);
  useEffect(() => { if (!m) return; const h = setTimeout(() => set(null), 4000); return () => clearTimeout(h); }, [m]);
  return <div class="toasts" role="status" aria-live="polite">{m && <div class="toast" key={m.n}><Icon name="check" size={18} />{m.text}</div>}</div>;
}
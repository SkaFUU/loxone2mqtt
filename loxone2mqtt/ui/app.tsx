import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { store, type Api } from './api.ts';
import { Devices } from './devices.tsx';
import { FlowHost } from './flows.tsx';
import { setLang, t } from './i18n.ts';
import { Icon } from './icons.tsx';
import { Overview } from './overview.tsx';
import { Notice, Toasts, useStore } from './parts.tsx';
import { Settings } from './settings.tsx';
import { Setup } from './setup.tsx';

const PAGES = [['overview', 'home'], ['devices', 'devices'], ['settings', 'settings']] as const;
type Page = (typeof PAGES)[number][0];
const readPage = (): Page => PAGES.find(([p]) => location.hash.startsWith(`#/${p}`))?.[0] ?? 'overview';
export const go = (page: Page): void => { location.hash = `#/${page}`; };

function App() {
  const s = useStore();
  const [page, setPage] = useState<Page>(readPage());
  useEffect(() => {
    const f = () => { setPage(readPage()); scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  setLang(s.meta?.settings.lang ?? 'auto');
  if (!s.meta) return <Loading offline={!s.online} />;
  if (!s.meta.setupDone) return <><Setup /><Toasts /></>;
  return (
    <>
      <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('ui.skip')}</a>
      <header class="top">
        <div class="brand"><span class="brand-mark"><Icon name="bridge" size={22} /></span><span>Loxone2MQTT</span></div>
        <nav aria-label={t('ui.areas')}>
          {PAGES.map(([p, icon]) => (
            <a key={p} href={`#/${p}`} aria-current={page === p ? 'page' : undefined}><Icon name={icon} /><span>{t(`page.${p}`)}</span></a>
          ))}
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        {!s.online && <Notice kind="warn" msg={{ code: 'ui.reconnecting' }} />}
        {page === 'overview' ? <Overview /> : page === 'devices' ? <Devices /> : <Settings />}
      </main>
      <FlowHost />
      <Toasts />
    </>
  );
}

function Loading({ offline }: { offline: boolean }) {
  return (
    <main class="loading" aria-busy="true">
      {offline ? <Notice kind="warn" msg={{ code: 'ui.reconnecting' }} /> : <span class="sr">{t('ui.loading')}</span>}
      <div class="skeleton tall" /><div class="skeleton" /><div class="skeleton" /><div class="skeleton" />
    </main>
  );
}

export function start(api: Api): void {
  store.start(api);
  render(<App />, document.getElementById('app')!);
}
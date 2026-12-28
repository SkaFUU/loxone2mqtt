import type { AppState, Item, LiveMessage, Meta, Msg } from '../src/shared/types.ts';

export class ApiError extends Error {
  readonly msg: Msg;
  constructor(msg: Msg) { super(msg.code); this.msg = msg; }
}

export interface Api {
  live(on: (m: LiveMessage) => void, online: (ok: boolean) => void): void;
  call<T = unknown>(action: string, body?: unknown): Promise<T>;
  fileUrl(exportId: string, name: string): string;
}

export const http: Api = {
  live(on, online) {
    let wait = 500;
    const open = () => {
      const u = new URL('./api/live', location.href);
      u.protocol = u.protocol.replace('http', 'ws');
      u.hash = '';
      const ws = new WebSocket(u);
      let seen = Date.now();
      // The server sends at least every 20 s; phones that slept have dead connections.
      const watch = setInterval(() => { if (Date.now() - seen > 45_000) ws.close(); }, 5000);
      ws.onmessage = (e) => { seen = Date.now(); wait = 500; if (e.data !== '') { online(true); on(JSON.parse(e.data as string) as LiveMessage); } };
      ws.onclose = () => { clearInterval(watch); online(false); setTimeout(open, wait); wait = Math.min(wait * 2, 5000); };
    };
    open();
  },
  async call<T>(action: string, body: unknown = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`./api/${action}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-l2m': '1' }, body: JSON.stringify(body), signal: AbortSignal.timeout(45_000),
      });
    } catch { throw new ApiError({ code: 'ui.offline' }); }
    let r: { ok: boolean; data?: T; error?: Msg };
    try { r = await res.json(); } catch { throw new ApiError({ code: 'ui.offline' }); }
    if (!r.ok) throw new ApiError(r.error ?? { code: 'ui.failed' });
    return r.data as T;
  },
  fileUrl: (id, name) => `./api/export/${encodeURIComponent(id)}/${encodeURIComponent(name)}`,
};

// --- Store ------------------------------------------------------------------

export interface UiState { meta: Meta | null; items: Map<string, Item>; list: Item[]; online: boolean; pulse: number }

export const store = {
  api: http as Api,
  state: { meta: null, items: new Map(), list: [], online: true, pulse: 0 } as UiState,
  subs: new Set<() => void>(),
  set(s: Partial<UiState>): void { this.state = { ...this.state, ...s }; for (const f of this.subs) f(); },
  start(api: Api): void {
    this.api = api;
    api.live((m) => {
      if (m.t === 'snapshot') this.load(m.data);
      else if (m.t === 'meta') this.set({ meta: m.meta });
      else {
        const items = new Map(this.state.items);
        for (const id of m.removed) items.delete(id);
        for (const i of m.changed) items.set(i.id, i);
        this.set({ items, list: [...items.values()], pulse: this.state.pulse + 1 });
      }
    }, (online) => { if (online !== this.state.online) this.set({ online }); });
  },
  load(d: AppState): void { this.set({ meta: d.meta, items: new Map(d.items.map((i) => [i.id, i])), list: d.items }); },
};
export const call = <T = unknown>(action: string, body?: unknown): Promise<T> => store.api.call<T>(action, body);
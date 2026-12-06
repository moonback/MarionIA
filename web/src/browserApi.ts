import type { BrowserState, BrowserTab } from '../../server/src/browser/types.ts';

declare global {
  interface Window {
    marionBrowser?: {
      setBounds(bounds: { x: number; y: number; width: number; height: number }): void;
    };
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `Erreur navigateur (${response.status})`);
  return body as T;
}

export const browserApi = {
  state: () => request<BrowserState>('/api/browser/state'),
  createTab: (sessionId?: string, url?: string) => request<{ sessionId: string; tab: BrowserTab }>('/api/browser/tabs', {
    method: 'POST', body: JSON.stringify({ ...(sessionId ? { sessionId } : {}), ...(url ? { url } : {}) }),
  }),
  navigate: (tabId: string, url: string) => request<{ tab: BrowserTab }>(`/api/browser/tabs/${encodeURIComponent(tabId)}/navigate`, {
    method: 'POST', body: JSON.stringify({ url }),
  }),
  action: (tabId: string, action: 'back' | 'forward' | 'reload' | 'switch') =>
    request<{ tab: BrowserTab }>(`/api/browser/tabs/${encodeURIComponent(tabId)}/${action}`, { method: 'POST' }),
  closeTab: (tabId: string) => request<{ ok: boolean; state: BrowserState }>(`/api/browser/tabs/${encodeURIComponent(tabId)}`, { method: 'DELETE' }),
};

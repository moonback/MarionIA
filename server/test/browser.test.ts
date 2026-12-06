import { describe, expect, it, vi } from 'vitest';
import { BrowserManager } from '../src/browser/browserManager.ts';
import { isNonPublicAddress, validateBrowserUrl } from '../src/browser/browserPolicy.ts';
import type { BrowserHost, BrowserNavigationResult } from '../src/browser/types.ts';

class FakeBrowserHost implements BrowserHost {
  readonly created: Array<{ id: string; partition: string }> = [];
  readonly closed: string[] = [];
  disposed = false;
  async createTab(id: string, partition: string) { this.created.push({ id, partition }); }
  async navigate(_id: string, url: string): Promise<BrowserNavigationResult> { return { url, title: 'Page de test' }; }
  async back(id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/back' }; }
  async forward(id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/forward' }; }
  async reload(id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/reloaded' }; }
  async closeTab(id: string) { this.closed.push(id); }
  async dispose() { this.disposed = true; }
}

describe('browser policy', () => {
  it('accepts public HTTP(S) URLs and normalizes them', async () => {
    await expect(validateBrowserUrl('https://8.8.8.8/docs')).resolves.toBe('https://8.8.8.8/docs');
    await expect(validateBrowserUrl('http://1.1.1.1')).resolves.toBe('http://1.1.1.1/');
  });

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'http://localhost', 'http://127.0.0.1', 'http://10.0.0.1', 'http://192.168.1.2', 'http://[::1]'])(
    'rejects unsafe destination %s', async (url) => {
      await expect(validateBrowserUrl(url)).rejects.toThrow();
    },
  );

  it('rejects special-use IP ranges', () => {
    expect(isNonPublicAddress('169.254.1.1')).toBe(true);
    expect(isNonPublicAddress('100.64.0.1')).toBe(true);
    expect(isNonPublicAddress('fc00::1')).toBe(true);
    expect(isNonPublicAddress('fe80::1')).toBe(true);
    expect(isNonPublicAddress('2001:db8::1')).toBe(true);
    expect(isNonPublicAddress('8.8.8.8')).toBe(false);
  });
});

describe('BrowserManager', () => {
  it('keeps sessions isolated and tracks independent tabs', async () => {
    const host = new FakeBrowserHost();
    const manager = new BrowserManager(host, { createId: vi.fn().mockReturnValueOnce('session-a').mockReturnValueOnce('tab-a').mockReturnValueOnce('session-b').mockReturnValueOnce('tab-b') });
    const a = manager.createSession();
    const tabA = await manager.createTab(a.id, 'https://8.8.8.8/a');
    const b = manager.createSession();
    const tabB = await manager.createTab(b.id, 'https://1.1.1.1/b');

    expect(a.partition).not.toBe(b.partition);
    expect(tabA.sessionId).toBe(a.id);
    expect(tabB.sessionId).toBe(b.id);
    expect(manager.getState().sessions).toHaveLength(2);
    expect(host.created[0].partition).not.toBe(host.created[1].partition);
    await expect(manager.navigate(a.id, tabB.id, 'https://8.8.8.8/')).rejects.toThrow('Onglet navigateur inconnu');
    await manager.shutdown();
  });

  it('navigates, switches, closes tabs and disposes the host', async () => {
    const host = new FakeBrowserHost();
    const manager = new BrowserManager(host, { createId: vi.fn().mockReturnValueOnce('session').mockReturnValueOnce('tab') });
    const session = manager.createSession();
    const tab = await manager.createTab(session.id);
    const navigated = await manager.navigate(session.id, tab.id, 'https://8.8.8.8/page');
    expect(navigated.status).toBe('ready');
    expect(navigated.title).toBe('Page de test');
    expect(manager.switchTab(session.id, tab.id).id).toBe(tab.id);
    expect((await manager.reload(session.id, tab.id)).url).toBe('https://8.8.8.8/reloaded');
    await manager.closeTab(session.id, tab.id);
    expect(host.closed).toContain(tab.id);
    await manager.shutdown();
    expect(host.disposed).toBe(true);
    await expect(manager.createSession()).toThrow('arrêté');
  });

  it('aborts a navigation that exceeds its timeout', async () => {
    class SlowHost extends FakeBrowserHost {
      async navigate(_id: string, url: string, signal: AbortSignal): Promise<BrowserNavigationResult> {
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
    }
    const host = new SlowHost();
    const manager = new BrowserManager(host, { navigationTimeoutMs: 100, createId: vi.fn().mockReturnValueOnce('session').mockReturnValueOnce('tab') });
    const session = manager.createSession();
    const tab = await manager.createTab(session.id);
    await expect(manager.navigate(session.id, tab.id, 'https://8.8.8.8/slow')).rejects.toThrow('Délai de navigation dépassé');
    expect(manager.getState().sessions[0].tabs[0].status).toBe('error');
    await manager.shutdown();
  });

  it('enforces the tab limit before allocating a native view', async () => {
    const host = new FakeBrowserHost();
    const manager = new BrowserManager(host, { maxTabsPerSession: 1, createId: vi.fn().mockReturnValueOnce('session').mockReturnValueOnce('tab-a').mockReturnValueOnce('tab-b') });
    const session = manager.createSession();
    await manager.createTab(session.id);
    await expect(manager.createTab(session.id)).rejects.toThrow('Limite');
    expect(host.created).toHaveLength(1);
    await manager.shutdown();
  });
});

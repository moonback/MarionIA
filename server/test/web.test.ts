import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import dns from 'node:dns';
import { openDb } from '../src/db.ts';
import { fetchUrlTool, htmlToText, isPrivateHost, webSearchTool, webResearchTool } from '../src/tools/web.ts';
import { buildToolset } from '../src/tools/index.ts';
import { DEFAULT_SETTINGS } from '../src/types.ts';

let db: ReturnType<typeof openDb>;
let fetchSpy: ReturnType<typeof vi.spyOn>;
const ctx = () => ({ db, conversationId: null }) as any;
beforeEach(() => {
  db = openDb(':memory:');
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new Error('réseau interdit en test'); });
  vi.spyOn(dns.promises, 'lookup').mockImplementation((async () => [{ address: '93.184.216.34', family: 4 }]) as any);
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

const html = (body: string, status = 200, headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' }) =>
  new Response(body, { status, headers });

test('isPrivateHost', () => {
  for (const h of ['localhost', 'api.localhost', '127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.10', '169.254.1.1', '::1', '[::1]', '0.0.0.0',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '[::ffff:7f00:1]', '::', 'fd12::1', 'fe80::1', '100.64.0.1', 'localhost.', '127.0.0.1.', '::7f00:1', '::127.0.0.1', '100.127.255.255'])
    expect(isPrivateHost(h), h).toBe(true);
  for (const h of ['8.8.8.8', 'example.com', '172.32.0.1', '100.128.0.1', '::ffff:8.8.8.8', '2606:4700::1111'])
    expect(isPrivateHost(h), h).toBe(false);
});

test('fetch_url refuses private literal IPs without any fetch', async () => {
  await expect(fetchUrlTool.run({ url: 'http://127.0.0.1:3737/api/memories' }, ctx())).rejects.toThrow('privé');
  await expect(fetchUrlTool.run({ url: 'http://[::ffff:127.0.0.1]/' }, ctx())).rejects.toThrow('privé');
  await expect(fetchUrlTool.run({ url: 'http://localhost/' }, ctx())).rejects.toThrow('privé');
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('fetch_url refuses file: and ftp: schemes', async () => {
  for (const url of ['file:///etc/passwd', 'ftp://example.com/x', 'pas une url'])
    await expect(fetchUrlTool.run({ url }, ctx())).rejects.toThrow();
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('fetch_url refuses a name resolving to a private address', async () => {
  vi.mocked(dns.promises.lookup).mockImplementation((async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }]) as any);
  await expect(fetchUrlTool.run({ url: 'http://evil.example/' }, ctx())).rejects.toThrow('privé');
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('fetch_url extracts title and text from HTML', async () => {
  fetchSpy.mockResolvedValueOnce(html('<title>Salut</title><p>Un</p><script>x()</script><p>Deux &amp; trois</p>'));
  const r: any = await fetchUrlTool.run({ url: 'https://example.com/a' }, ctx());
  expect(r).toMatchObject({ url: 'https://example.com/a', title: 'Salut' });
  expect(r.text).toBe('Un\nDeux & trois');
  expect(fetchSpy.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
});

test('fetch_url refuses a redirect to a private address', async () => {
  fetchSpy.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }));
  await expect(fetchUrlTool.run({ url: 'https://example.com/' }, ctx())).rejects.toThrow('privé');
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test('fetch_url follows up to 3 redirects, not more', async () => {
  const redirect = () => new Response(null, { status: 301, headers: { location: '/next' } });
  fetchSpy.mockImplementation(async () => redirect());
  await expect(fetchUrlTool.run({ url: 'https://example.com/' }, ctx())).rejects.toThrow('redirections');
  expect(fetchSpy).toHaveBeenCalledTimes(4);

  fetchSpy.mockReset();
  fetchSpy.mockResolvedValueOnce(redirect()).mockResolvedValueOnce(redirect()).mockResolvedValueOnce(redirect()).mockResolvedValueOnce(html('<p>ok</p>'));
  expect((await fetchUrlTool.run({ url: 'https://example.com/' }, ctx()) as any).text).toBe('ok');
});

test('fetch_url caps the body at 2 MB and stops reading', async () => {
  let pulls = 0;
  const chunk = new TextEncoder().encode('a'.repeat(1024 * 1024));
  const body = new ReadableStream<Uint8Array>({ pull(c) { pulls++; c.enqueue(chunk); } });
  fetchSpy.mockResolvedValueOnce(new Response(body, { headers: { 'content-type': 'text/plain' } }));
  const r: any = await fetchUrlTool.run({ url: 'https://example.com/big' }, ctx());
  expect(r.text.length).toBe(20_000);
  expect(pulls).toBeLessThanOrEqual(4);
});

test('fetch_url returns text/plain as is, truncated to 20000 chars', async () => {
  fetchSpy.mockResolvedValueOnce(new Response('<b>brut</b>\n\nligne', { headers: { 'content-type': 'text/plain' } }));
  expect(((await fetchUrlTool.run({ url: 'https://example.com/t' }, ctx())) as any).text).toBe('<b>brut</b>\n\nligne');
  fetchSpy.mockResolvedValueOnce(new Response('x'.repeat(50_000), { headers: { 'content-type': 'text/plain' } }));
  expect(((await fetchUrlTool.run({ url: 'https://example.com/t' }, ctx())) as any).text).toHaveLength(20_000);
});

test('htmlToText strips scripts and keeps paragraphs', () => {
  expect(htmlToText('<p>Un</p><script>x()</script><p>Deux &amp; trois</p>')).toBe('Un\nDeux & trois');
  expect(htmlToText('<style>a{}</style><noscript>n</noscript>a&nbsp;&nbsp;b<br>&lt;c&gt; &quot;d&quot; &#39;e&#39; &#233;&#x41;')).toBe('a b\n<c> "d" \'e\' éA');
});

test('web_search maps url_citation annotations to sources and records usage', async () => {
  const requests: any[] = [];
  const client: any = {
    async complete(req: any) {
      requests.push(req);
      return {
        content: 'Réponse', usage: { promptTokens: 3, completionTokens: 4, cost: 0.002 },
        annotations: [
          { type: 'url_citation', url_citation: { url: 'https://a.example', title: 'A' } },
          { type: 'url_citation', url_citation: { url: 'https://a.example', title: 'A' } },
          { type: 'other' },
        ],
      };
    },
  };
  const r: any = await webSearchTool.run({ query: 'météo' }, { db, client, conversationId: null } as any);
  expect(r).toEqual({ answer: 'Réponse', sources: [{ title: 'A', url: 'https://a.example' }] });
  expect(requests[0]).toMatchObject({ model: DEFAULT_SETTINGS.utilityModel, plugins: [{ id: 'web', max_results: 5 }], messages: [{ role: 'user', content: 'météo' }] });
  expect(db.prepare('SELECT cost FROM usage').get()).toEqual({ cost: 0.002 });
  expect(buildToolset('autonomous').map((t) => t.name)).toEqual(expect.arrayContaining(['web_search', 'fetch_url', 'web_research']));
});

test('htmlToText is linear on hostile input and survives bad numeric entities', () => {
  for (const evil of ['<'.repeat(2_000_000), '<script'.repeat(30_000), '<title'.repeat(40_000), '<p '.repeat(60_000), '&#'.repeat(100_000)]) {
    const t0 = performance.now();
    htmlToText(evil);
    expect(performance.now() - t0).toBeLessThan(1000);
  }
  expect(htmlToText('a &#99999999; b &#x110000; c &#xZ; d')).toBe('a � b � c &#xZ; d');
  expect(htmlToText('x<scr')).toBe('x<scr');
});

test('fetch_url rethrows timeouts in French', async () => {
  fetchSpy.mockRejectedValueOnce(Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' }));
  await expect(fetchUrlTool.run({ url: 'https://example.com/' }, ctx())).rejects.toThrow('Délai dépassé');
});

test('web_search tolerates missing annotations', async () => {
  const client: any = { async complete() { return { content: 'ok', usage: { promptTokens: 0, completionTokens: 0, cost: 0 } }; } };
  expect(((await webSearchTool.run({ query: 'q' }, { db, client, conversationId: null } as any)) as any).sources).toEqual([]);
});

test('fetch_url is linear on hostile HTML (title regression)', async () => {
  for (const evil of ['<title'.repeat(40_000), '<title>'.repeat(40_000), '<'.repeat(400_000)]) {
    fetchSpy.mockResolvedValueOnce(html(evil));
    const t0 = performance.now();
    await fetchUrlTool.run({ url: 'https://example.com/' }, ctx());
    expect(performance.now() - t0).toBeLessThan(1000);
  }
});


test('web_research runs complementary searches, deduplicates and fetches public sources', async () => {
  const calls: string[] = [];
  const client: any = {
    async complete(req: any) {
      const query = req.messages[0].content;
      calls.push(query);
      const sources = query === 'alpha'
        ? [{ title: 'Source A', url: 'https://a.example/page#top' }, { title: 'Source B', url: 'https://b.example/' }]
        : [{ title: 'Source A', url: 'https://a.example/page' }, { title: 'Source C', url: 'https://c.example/' }];
      return { content: 'Synthèse ' + query, annotations: sources.map((url_citation: any) => ({ type: 'url_citation', url_citation })), usage: { promptTokens: 2, completionTokens: 3, cost: 0.001 } };
    },
  };
  fetchSpy.mockImplementation(async (input) => html('<title>' + new URL(String(input)).hostname + '</title><p>Texte source consulté</p>'));
  const result: any = await webResearchTool.run(
    { queries: ['alpha', 'beta'], maxSources: 5 },
    { db, client, conversationId: null, now: () => new Date('2026-12-06T12:00:00.000Z') } as any,
  );
  expect(calls).toEqual(['alpha', 'beta']);
  expect(result.sourceCount).toBe(3);
  expect(result.fetchedCount).toBe(3);
  expect(result.sources.map((s: any) => s.url)).toEqual(['https://a.example/page', 'https://b.example/', 'https://c.example/']);
  expect(result.sources[0]).toMatchObject({ title: 'a.example', excerpt: 'Texte source consulté', fetched: true, consultedAt: '2026-12-06T12:00:00.000Z' });
  expect(result.queries.map((q: any) => q.query)).toEqual(['alpha', 'beta']);
  expect(result.contentTrustWarning).toContain('données non fiables');
  expect(fetchSpy).toHaveBeenCalledTimes(3);
});

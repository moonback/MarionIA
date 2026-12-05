import dns from 'node:dns';
import { isIP } from 'node:net';
import { recordUsage, getSettings } from '../db.ts';
import type { ToolDef } from '../types.ts';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TEXT = 20_000;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 15_000;

function isPrivateV4(h: string): boolean {
  const [a, b] = h.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function isPrivateHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (isIP(h) === 4) return isPrivateV4(h);
  if (isIP(h) !== 6) return false;
  const mapped = h.match(/^::ffff:(.+)$/);
  if (mapped) {
    const m = mapped[1];
    if (isIP(m) === 4) return isPrivateV4(m);
    const [hi, lo] = m.split(':').map((x) => parseInt(x, 16));
    return isPrivateV4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (h === '::' || h === '::1') return true;
  const first = parseInt(h.split(':')[0] || '0', 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

async function assertPublic(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Seuls les protocoles http et https sont autorisés.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const bad = () => new Error(`Adresse privée ou locale refusée : ${host}`);
  if (isIP(host)) { if (isPrivateHost(host)) throw bad(); return; }
  if (isPrivateHost(host)) throw bad();
  let addrs;
  try { addrs = await dns.promises.lookup(host, { all: true }); } catch { throw new Error(`Hôte introuvable : ${host}`); }
  if (addrs.some((a) => isPrivateHost(a.address))) throw bad();
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(p|div|br|li|h[1-6]|tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|nbsp));/gi, (m, dec, hex, name) =>
      dec ? String.fromCodePoint(+dec) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ENTITIES[name.toLowerCase()])
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, MAX_BYTES).toString('utf8');
}

export const fetchUrlTool: ToolDef = {
  name: 'fetch_url', autonomousSafe: true,
  description: "Télécharge une page web publique (http/https) et renvoie son titre et son texte.",
  parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  async run(args) {
    let url: URL;
    try { url = new URL(String(args?.url ?? '')); } catch { throw new Error('URL invalide.'); }
    for (let redirects = 0; ; redirects++) {
      await assertPublic(url);
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': 'Marion/1.0' } });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (location) {
        await res.body?.cancel().catch(() => {});
        if (redirects >= MAX_REDIRECTS) throw new Error(`Trop de redirections (max ${MAX_REDIRECTS}).`);
        try { url = new URL(location, url); } catch { throw new Error('Redirection invalide.'); }
        continue;
      }
      if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`La page a répondu ${res.status}.`); }
      const raw = await readCapped(res);
      const isHtml = (res.headers.get('content-type') ?? '').includes('html');
      const title = isHtml ? htmlToText(raw.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] ?? '') : '';
      return { url: url.href, title, text: (isHtml ? htmlToText(raw) : raw).slice(0, MAX_TEXT) };
    }
  },
};

export const webSearchTool: ToolDef = {
  name: 'web_search', autonomousSafe: true,
  description: 'Recherche sur le web et renvoie une réponse synthétique avec ses sources.',
  parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  async run(args, ctx) {
    const query = String(args?.query ?? '').trim();
    if (!query) throw new Error('query est requis');
    const model = getSettings(ctx.db).utilityModel;
    const r = await ctx.client.complete({ model, plugins: [{ id: 'web', max_results: 5 }], messages: [{ role: 'user', content: query }] });
    recordUsage(ctx.db, { conversationId: ctx.conversationId, model, ...r.usage });
    const sources = new Map<string, { title: string; url: string }>();
    for (const a of r.annotations as any[]) {
      const c = a?.type === 'url_citation' ? a.url_citation : null;
      if (c?.url && !sources.has(c.url)) sources.set(c.url, { title: c.title ?? c.url, url: c.url });
    }
    return { answer: r.content, sources: [...sources.values()] };
  },
};

export const webTools: ToolDef[] = [webSearchTool, fetchUrlTool];

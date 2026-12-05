// Model answers are Markdown; Telegram accepts a small HTML subset (b i u s code pre a blockquote) and 4096 characters per message.
// Every chunk produced here has balanced tags; if Telegram still refuses one, the caller resends it as plain text.

export const TG_MAX = 4096;

export const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeHtml = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const escapeAttr = (s: string): string => escapeHtml(s).replace(/"/g, '&quot;');

const PH = '\u0000';

/** One Markdown line to Telegram HTML; tags never span lines. */
export function inlineToHtml(line: string): string {
  const slots: string[] = [];
  const hold = (html: string) => `${PH}${slots.push(html) - 1}${PH}`;
  let s = line.replace(new RegExp(PH, 'g'), '');
  s = s.replace(/`([^`\n]+)`/g, (_, code: string) => hold(`<code>${escapeHtml(code)}</code>`));
  s = s.replace(/!?\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, text: string, url: string) =>
    /^https?:\/\//i.test(url) ? hold(`<a href="${escapeAttr(url)}">${emphasis(escapeHtml(text))}</a>`) : hold(escapeHtml(text)));
  s = emphasis(escapeHtml(s));
  // Slots may hold other slots (a link around inline code is not produced, but be safe).
  for (let i = 0; i < 3 && s.includes(PH); i++) s = s.replace(new RegExp(`${PH}(\\d+)${PH}`, 'g'), (_, n: string) => slots[Number(n)] ?? '');
  return s;
}

function emphasis(s: string): string {
  return s
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<b>$1</b>')
    .replace(/__(?=\S)(.+?)(?<=\S)__/g, '<b>$1</b>')
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '<s>$1</s>')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g, '$1<i>$2</i>')
    .replace(/(^|[^\w])_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)/g, '$1<i>$2</i>');
}

type Block = { kind: 'pre'; lang: string; lines: string[] } | { kind: 'quote'; lines: string[] } | { kind: 'line'; text: string };

function parseBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/);
    if (fence) {
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith(fence[1])) body.push(lines[j++]);
      blocks.push({ kind: 'pre', lang: fence[2], lines: body });
      i = j;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) { // table: shown as-is in monospace
      const rows: string[] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
      i--;
      blocks.push({ kind: 'pre', lang: '', lines: rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r)) });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      i--;
      blocks.push({ kind: 'quote', lines: q });
      continue;
    }
    blocks.push({ kind: 'line', text: line });
  }
  return blocks;
}

function renderLine(text: string): string {
  const h = text.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
  if (h) return `<b>${inlineToHtml(h[1])}</b>`;
  if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(text)) return '──────────';
  const li = text.match(/^(\s*)[-*+]\s+(.*)$/);
  if (li) return `${li[1]}• ${inlineToHtml(li[2])}`;
  return inlineToHtml(text);
}

const renderPre = (lang: string, lines: string[]) =>
  `<pre>${lang ? `<code class="language-${escapeAttr(lang)}">` : ''}${escapeHtml(lines.join('\n'))}${lang ? '</code>' : ''}</pre>`;
const renderQuote = (lines: string[]) => `<blockquote>${lines.map(renderLine).join('\n')}</blockquote>`;

/** Splits raw text into pieces whose escaped form fits in max. */
function hardSplit(text: string, max: number): string[] {
  const out: string[] = [];
  let cur = '';
  let len = 0;
  for (const ch of text) {
    const l = escapeHtml(ch).length;
    if (len + l > max) { out.push(cur); cur = ''; len = 0; }
    cur += ch;
    len += l;
  }
  if (cur || !out.length) out.push(cur);
  return out;
}

/** Renders a block as one or more HTML pieces, each ≤ max. */
function renderBlock(b: Block, max: number): string[] {
  if (b.kind === 'line') {
    const html = renderLine(b.text);
    return html.length <= max ? [html] : hardSplit(b.text, max).map(escapeHtml);
  }
  const render = (lines: string[]) => (b.kind === 'pre' ? renderPre(b.lang, lines) : renderQuote(lines));
  const whole = render(b.lines);
  if (whole.length <= max) return [whole];
  const overhead = render([]).length;
  const out: string[] = [];
  let group: string[] = [];
  for (const line of b.lines) {
    for (const piece of render([line]).length <= max ? [line] : hardSplit(line, max - overhead)) {
      if (group.length && render([...group, piece]).length > max) { out.push(render(group)); group = []; }
      group.push(piece);
    }
  }
  if (group.length) out.push(render(group));
  return out;
}

/** Markdown to Telegram HTML messages, each ≤ max characters with balanced tags. */
export function formatForTelegram(markdown: string, max = TG_MAX): string[] {
  const pieces = parseBlocks(markdown.trim()).flatMap((b) => renderBlock(b, max))
    // Inline markup can make a split line slightly longer: never send an oversized piece.
    .flatMap((p) => (p.length <= max ? [p] : hardSplit(unescapeHtml(p.replace(/<[^>]+>/g, '')), max).map(escapeHtml)));
  return pack(pieces, max).filter((m) => m.trim());
}

function pack(pieces: string[], max: number): string[] {
  const out: string[] = [];
  let cur: string | null = null;
  for (const p of pieces) {
    if (cur === null) cur = p;
    else if (cur.length + 1 + p.length <= max) cur += `\n${p}`;
    else { out.push(cur); cur = p; }
  }
  if (cur !== null) out.push(cur);
  return out.map((m) => m.replace(/^\n+|\n+$/g, ''));
}

/** Fallback when Telegram refuses the HTML: the raw text, split at line ends. */
export function plainChunks(text: string, max = TG_MAX): string[] {
  const pieces = text.trim().split('\n').flatMap((l) => (l.length <= max ? [l] : chunk(l, max)));
  return pack(pieces, max).filter((m) => m.trim());
}

const chunk = (s: string, n: number) => Array.from({ length: Math.ceil(s.length / n) }, (_, i) => s.slice(i * n, (i + 1) * n));

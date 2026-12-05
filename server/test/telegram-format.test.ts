import { expect, test } from 'vitest';
import { escapeHtml, formatForTelegram, inlineToHtml, plainChunks } from '../src/telegram/format.ts';

/** Telegram-style check: only allowed tags, properly nested. */
function balanced(html: string): boolean {
  const stack: string[] = [];
  for (const m of html.matchAll(/<(\/?)([a-z]+)[^>]*>/g)) {
    if (!['b', 'i', 's', 'u', 'code', 'pre', 'a', 'blockquote'].includes(m[2])) return false;
    if (!m[1]) stack.push(m[2]);
    else if (stack.pop() !== m[2]) return false;
  }
  return stack.length === 0 && !/&(?!amp;|lt;|gt;|quot;)/.test(html);
}

test('escapes HTML from the model', () => {
  expect(formatForTelegram('<script>alert(1)</script> & co')).toEqual(['&lt;script&gt;alert(1)&lt;/script&gt; &amp; co']);
});

test('bold, italic, strike, inline code, headings and lists', () => {
  expect(inlineToHtml('**gras** et *italique* et ~~barré~~ et `a<b && c`')).toBe('<b>gras</b> et <i>italique</i> et <s>barré</s> et <code>a&lt;b &amp;&amp; c</code>');
  expect(formatForTelegram('# Titre\n- un\n- deux')).toEqual(['<b>Titre</b>\n• un\n• deux']);
  expect(inlineToHtml('snake_case_name reste tel quel')).toBe('snake_case_name reste tel quel');
  expect(inlineToHtml('2 * 3 * 4')).toBe('2 * 3 * 4');
});

test('code fences keep their content escaped and their language', () => {
  expect(formatForTelegram('Voici :\n```ts\nif (a < b && c) {}\n```')).toEqual([
    'Voici :\n<pre><code class="language-ts">if (a &lt; b &amp;&amp; c) {}</code></pre>',
  ]);
});

test('only http(s) links become links', () => {
  expect(inlineToHtml('[doc](https://ex.com/a?b="c")')).toBe('<a href="https://ex.com/a?b=&quot;c&quot;">doc</a>');
  expect(inlineToHtml('[clic](javascript:alert(1))')).not.toContain('<a');
  expect(inlineToHtml('![chat](https://ex.com/c.png)')).toBe('<a href="https://ex.com/c.png">chat</a>');
});

test('tables are shown in monospace without the separator row', () => {
  expect(formatForTelegram('| a | b |\n|---|---|\n| 1 | 2 |')).toEqual(['<pre>| a | b |\n| 1 | 2 |</pre>']);
});

test('long answers are split into balanced chunks of at most 4096 characters', () => {
  const code = Array.from({ length: 800 }, (_, i) => `const v${i} = a < b && ${i};`).join('\n');
  const md = `# Rapport\n\n${'Du **texte** & encore. '.repeat(400)}\n\n\`\`\`js\n${code}\n\`\`\`\n\n> une citation\n> sur deux lignes`;
  const chunks = formatForTelegram(md);
  expect(chunks.length).toBeGreaterThan(3);
  for (const c of chunks) {
    expect(c.length).toBeLessThanOrEqual(4096);
    expect(balanced(c)).toBe(true);
  }
  expect(chunks.join('\n')).toContain('const v799');
  expect(chunks.at(-1)).toContain('<blockquote>une citation\nsur deux lignes</blockquote>');
});

test('a single huge line is split without breaking entities', () => {
  const chunks = formatForTelegram('&'.repeat(10_000));
  for (const c of chunks) { expect(c.length).toBeLessThanOrEqual(4096); expect(balanced(c)).toBe(true); }
  expect(chunks.join('').length).toBe(50_000);
});

test('plain fallback splits at line ends', () => {
  const chunks = plainChunks(`${'a'.repeat(3000)}\n${'b'.repeat(3000)}`);
  expect(chunks).toEqual(['a'.repeat(3000), 'b'.repeat(3000)]);
  expect(escapeHtml('<&>')).toBe('&lt;&amp;&gt;');
});

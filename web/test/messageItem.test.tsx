import { expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageItem } from '../src/components/MessageItem.tsx';

const render = (content: string) => renderToStaticMarkup(<MessageItem m={{ id: 'a', conversationId: 'c', role: 'assistant', content, createdAt: '' }} />);

test('code blocks get a language label, copy button and highlighting', () => {
  const html = render('```js\nconst a = 1;\n```');
  expect(html).toContain('class="code-head"><span>js</span>');
  expect(html).toContain('hljs-keyword');
  expect(html).toContain('class="msg-actions"');
});

test('unknown languages render as plain code without throwing', () => {
  expect(render('```zzz\nfoo\n```')).toContain('<span>zzz</span>');
});

test('user messages offer Modifier only when editing is allowed', () => {
  const user = { id: 'u', conversationId: 'c', role: 'user' as const, content: 'salut', createdAt: '' };
  expect(renderToStaticMarkup(<MessageItem m={user} onEdit={() => {}} />)).toContain('>Modifier<');
  expect(renderToStaticMarkup(<MessageItem m={user} />)).not.toContain('Modifier');
});

test('source references become citation chips, but not in code or links', () => {
  const html = render('Les skills se chargent à la demande [4], [5].\n\n`arr[1]`\n\n[doc](https://ex.fr)\n\n**Sources**\n1. `skills.md`');
  expect(html).toContain('<sup class="cite" title="Source 4">4</sup>, <sup class="cite" title="Source 5">5</sup>.');
  expect(html).toContain('<code>arr[1]</code>');
  expect(html).toContain('href="https://ex.fr"');
  expect(html).not.toContain('#source-');
});

test('Brancher is offered on user and assistant messages only when branching is allowed', () => {
  const user = { id: 'u', conversationId: 'c', role: 'user' as const, content: 'salut', createdAt: '' };
  const answer = { ...user, id: 'a', role: 'assistant' as const, content: 'bonjour' };
  expect(renderToStaticMarkup(<MessageItem m={user} onBranch={() => {}} />)).toContain('>Brancher<');
  expect(renderToStaticMarkup(<MessageItem m={user} onBranch={() => {}} />)).not.toContain('Modifier');
  expect(renderToStaticMarkup(<MessageItem m={answer} onBranch={() => {}} />)).toContain('>Brancher<');
  expect(renderToStaticMarkup(<MessageItem m={answer} />)).not.toContain('Brancher');
  expect(renderToStaticMarkup(<MessageItem m={{ ...answer, pending: true }} onBranch={() => {}} />)).not.toContain('Brancher');
});

test('tool cards ask for approval, then show refused runs as such', () => {
  const run = { id: 't', name: 'file_write', args: {}, status: 'running' as const, awaiting: true };
  const m = (toolRuns: unknown[]) => ({ id: 'a', conversationId: 'c', role: 'assistant' as const, content: '', createdAt: '', toolRuns }) as never;
  const asking = renderToStaticMarkup(<MessageItem m={m([run])} onDecide={async () => {}} />);
  expect(asking).toContain('>Approuver<');
  expect(asking).toContain('à valider');
  const refused = renderToStaticMarkup(<MessageItem m={m([{ ...run, awaiting: false, status: 'done', result: "Refusé par l'utilisatrice : …" }])} />);
  expect(refused).toContain('refusé');
  expect(refused).not.toContain('Approuver');
});


test('assistant messages expose one-click transformation actions when enabled', () => {
  const answer = { id: 'a', conversationId: 'c', role: 'assistant' as const, content: 'Bonjour', createdAt: '' };
  const html = renderToStaticMarkup(<MessageItem m={answer} onRewrite={async () => 'Hello'} />);
  expect(html).toContain('Plus court');
  expect(html).toContain('Plus formel');
  expect(html).toContain('Traduire en anglais');
  expect(html).toContain('Plus clair');
  expect(renderToStaticMarkup(<MessageItem m={answer} />)).not.toContain('Plus court');
});

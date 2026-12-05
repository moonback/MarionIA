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

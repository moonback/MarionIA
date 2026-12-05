import { expect, test } from 'vitest';
import { fileName, messageText, toMarkdown } from '../src/exportChat.ts';
import type { UiMessage } from '../src/chatState.ts';

const msg = (role: UiMessage['role'], content: UiMessage['content']) => ({ id: role, conversationId: 'c', role, content, createdAt: '' }) as UiMessage;

test('messageText joins text parts and marks images', () => {
  expect(messageText({ content: [{ type: 'text', text: 'regarde' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,x' } }] }))
    .toBe('regarde\n[image jointe]');
});

test('toMarkdown keeps user/assistant turns and drops tool and empty messages', () => {
  const md = toMarkdown('Ma conv', [msg('user', 'Salut'), msg('tool', 'résultat brut'), msg('assistant', ''), msg('assistant', '**Bonjour**')]);
  expect(md).toBe('# Ma conv\n\n## Vous\n\nSalut\n\n## Marion\n\n**Bonjour**\n');
});

test('fileName strips characters Windows rejects', () => {
  expect(fileName('a/b: c?')).toBe('a-b- c-');
  expect(fileName('  ')).toBe('conversation');
});

test('messageText reduces documents to a marker', () => {
  expect(messageText({ content: [{ type: 'text', text: 'lis ça' }, { type: 'text', text: '<fichier nom="cv.pdf">\nlong\n</fichier>' }] }))
    .toBe('lis ça\n[fichier joint : cv.pdf]');
});

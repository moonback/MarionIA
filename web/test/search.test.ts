import { expect, test } from 'vitest';
import { snippetParts } from '../src/search.ts';

test('snippetParts splits highlighted runs and drops stray markers', () => {
  expect(snippetParts('…chez le \u0002dentiste\u0003 mardi')).toEqual([
    { text: '…chez le ', hit: false }, { text: 'dentiste', hit: true }, { text: ' mardi', hit: false },
  ]);
  expect(snippetParts('a\u0002b')).toEqual([{ text: 'ab', hit: false }]);
  expect(snippetParts('')).toEqual([]);
});

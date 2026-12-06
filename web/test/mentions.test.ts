import { expect, test } from 'vitest';
import { filterFiles, mentionAt } from '../src/mentions.ts';

test('an @ opens a mention at the caret, after a space or at the start only', () => {
  expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
  expect(mentionAt('lis @Note', 9)).toEqual({ start: 4, query: 'Note' });
  expect(mentionAt('lis @Note et', 12)).toBeNull(); // the caret left the word
  expect(mentionAt('mail a@b', 8)).toBeNull(); // inside a word
});

test('only the text before the caret counts', () => {
  expect(mentionAt('lis @Notes/a.md tout', 12)).toEqual({ start: 4, query: 'Notes/a' });
  expect(mentionAt('lis @Notes/a.md tout', 9)).toEqual({ start: 4, query: 'Note' });
});

test('the file list is filtered by substring, ignoring case and accents, and capped', () => {
  const files = ['Recettes/Crème.md', 'notes.txt', ...Array.from({ length: 10 }, (_, i) => `doc${i}.md`)];
  expect(filterFiles(files, 'CRÈME')).toEqual(['Recettes/Crème.md']);
  expect(filterFiles(files, 'doc')).toHaveLength(8);
});

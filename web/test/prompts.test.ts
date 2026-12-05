import { expect, test } from 'vitest';
import { filterPrompts, slashQuery } from '../src/prompts.ts';

test('slashQuery opens only on a leading slash, on one line', () => {
  expect(slashQuery('/')).toBe('');
  expect(slashQuery('/rés')).toBe('rés');
  expect(slashQuery('/deux mots')).toBe('deux mots');
  for (const t of ['', 'texte /rés', ' /rés', '/a\nb']) expect(slashQuery(t)).toBeNull();
});

test('filterPrompts ignores accents and case, prefix matches first', () => {
  const p = (name: string) => ({ id: name.length, name, content: '', createdAt: '' });
  const all = [p('Analyse de résumé'), p('Résumé'), p('Traduire')];
  expect(filterPrompts(all, 'RESU').map((x) => x.name)).toEqual(['Résumé', 'Analyse de résumé']);
  expect(filterPrompts(all, '').map((x) => x.name)).toEqual(['Analyse de résumé', 'Résumé', 'Traduire']);
  expect(filterPrompts(all, 'zz')).toEqual([]);
});

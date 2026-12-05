import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { extractText, fileBlock, kindOf, MAX_FILE_CHARS, parseFileBlock, toAttachment } from '../src/files.ts';
import { toContent } from '../src/images.ts';
import type { ContentPart } from '../../server/src/types.ts';

test('kindOf recognises documents by type or extension', () => {
  expect(kindOf({ name: 'a.PDF', type: '' })).toBe('pdf');
  expect(kindOf({ name: 'a.docx', type: '' })).toBe('docx');
  expect(kindOf({ name: 'data.csv', type: '' })).toBe('text');
  expect(kindOf({ name: 'x', type: 'text/plain' })).toBe('text');
  expect(kindOf({ name: 'photo.png', type: 'image/png' })).toBeNull();
  expect(kindOf({ name: 'old.doc', type: 'application/msword' })).toBeNull();
});

test('extracts text files and docx', async () => {
  expect(await extractText(new File(['a;b\n1;2'], 'data.csv'))).toBe('a;b\n1;2');
  const docx = new File([readFileSync(new URL('./fixtures/note.docx', import.meta.url))], 'note.docx');
  const text = await extractText(docx);
  expect(text).toContain('Compte rendu de réunion');
  expect(text).toContain('Budget validé : 1200 euros');
  await expect(extractText(new File(['x'], 'x.bin'))).rejects.toThrow('format non pris en charge');
});

test('toAttachment normalises line endings and truncates long text', () => {
  expect(toAttachment('a.txt', ' l1\r\nl2 \n')).toEqual({ name: 'a.txt', text: 'l1\nl2', truncated: false });
  const big = toAttachment('b.txt', 'x'.repeat(MAX_FILE_CHARS + 10));
  expect(big.truncated).toBe(true);
  expect(big.text).toHaveLength(MAX_FILE_CHARS);
  expect(fileBlock(big)).toContain('[… fichier tronqué]');
});

test('fileBlock round-trips the name and strips quotes', () => {
  const block = fileBlock({ name: 'rapport "final".pdf', text: 'contenu', truncated: false });
  expect(block).toBe('<fichier nom="rapport final.pdf">\ncontenu\n</fichier>');
  expect(parseFileBlock(block)).toBe('rapport final.pdf');
  expect(parseFileBlock('<fichier nom="x">\nsans fin')).toBeNull();
  expect(parseFileBlock('texte normal')).toBeNull();
});

test('toContent puts text, then documents, then images', () => {
  const f = { name: 'n.txt', text: 'doc', truncated: false };
  expect(toContent('', [], [f])).toEqual([{ type: 'text', text: fileBlock(f) }]);
  expect((toContent('lis', ['data:image/jpeg;base64,AA'], [f]) as ContentPart[]).map((p) => p.type)).toEqual(['text', 'text', 'image_url']);
});

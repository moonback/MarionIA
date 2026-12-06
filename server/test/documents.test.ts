import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { parseMarkdown, toDocx, toPdf } from '../src/documents.ts';
import { buildToolset } from '../src/tools/index.ts';

const MD = '# Bilan\n\nLe **projet** avance.\n\n## Points\n- premier\n- deuxième é';
let root: string, ws: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'marion-docs-')); ws = join(root, 'ws'); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const tool = () => buildToolset('interactive').find((t) => t.name === 'document_create')!;

test('parseMarkdown keeps headings, bullet items and paragraphs, one block per line', () => {
  expect(parseMarkdown(MD)).toEqual([
    { kind: 'h', level: 1, text: 'Bilan' },
    { kind: 'p', text: 'Le **projet** avance.' },
    { kind: 'h', level: 2, text: 'Points' },
    { kind: 'li', text: 'premier' },
    { kind: 'li', text: 'deuxième é' },
  ]);
});

test('a DOCX is a zip package, a PDF is a PDF that reloads', async () => {
  expect((await toDocx(MD)).subarray(0, 2).toString()).toBe('PK');
  const pdf = await toPdf(MD);
  expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe('%PDF-');
  expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
});

test('a long PDF runs over several pages, and characters the PDF font lacks do not break it', async () => {
  const long = Array.from({ length: 200 }, (_, i) => `Ligne ${i} : un peu de texte pour remplir la page 😀 ✓`).join('\n');
  expect((await PDFDocument.load(await toPdf(long))).getPageCount()).toBeGreaterThan(1);
});

test('document_create writes md, docx and pdf inside the workspace, and refuses other types and escapes', async () => {
  const ctx = { workspaceDir: ws } as any;
  expect(await tool().run({ name: 'documents/bilan.pdf', content: MD }, ctx)).toEqual({ path: 'documents/bilan.pdf' });
  expect(readFileSync(join(ws, 'documents', 'bilan.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
  await tool().run({ name: 'note.md', content: MD }, ctx);
  expect(readFileSync(join(ws, 'note.md'), 'utf8')).toBe(MD);
  await tool().run({ name: 'bilan.docx', content: MD }, ctx);
  expect(readFileSync(join(ws, 'bilan.docx')).subarray(0, 2).toString()).toBe('PK');
  await expect(tool().run({ name: 'x.exe', content: 'a' }, ctx)).rejects.toThrow('Extension');
  await expect(tool().run({ name: '../x.md', content: 'a' }, ctx)).rejects.toThrow('hors de');
});

test('document_create always asks first and is left out of autonomous runs', () => {
  expect(tool().confirm).toBe(true);
  expect(buildToolset('autonomous').map((t) => t.name)).not.toContain('document_create');
});

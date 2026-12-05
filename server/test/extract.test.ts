import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { docKind, extractDocument, fileBlock, MAX_DOC_CHARS } from '../src/extract.ts';

test('recognises documents by name or type', () => {
  expect(docKind('rapport.PDF')).toBe('pdf');
  expect(docKind('x', 'application/pdf')).toBe('pdf');
  expect(docKind('lettre.docx')).toBe('docx');
  expect(docKind('notes.md')).toBe('text');
  expect(docKind('data', 'text/csv')).toBe('text');
  expect(docKind('photo.heic', 'image/heic')).toBeNull();
  expect(docKind('app.exe')).toBeNull();
});

test('extracts text and docx', async () => {
  expect(await extractDocument('text', new TextEncoder().encode('é,à\n1,2'))).toBe('é,à\n1,2');
  const docx = readFileSync(new URL('../../web/test/fixtures/note.docx', import.meta.url));
  expect((await extractDocument('docx', docx)).trim().length).toBeGreaterThan(0);
});

test('extracts a PDF', async () => {
  // Minimal one-page PDF with "Bonjour Marion".
  const body = ['%PDF-1.4',
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
    '4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 10 50 Td (Bonjour Marion) Tj ET\nendstream endobj',
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj'].join('\n');
  const pdf = `${body}\ntrailer<</Root 1 0 R>>\n%%EOF`;
  expect(await extractDocument('pdf', new TextEncoder().encode(pdf))).toContain('Bonjour Marion');
});

test('fileBlock matches the web format and truncates', () => {
  expect(fileBlock('a"b.txt', 'x\r\ny')).toBe('<fichier nom="ab.txt">\nx\ny\n</fichier>');
  expect(fileBlock('big.txt', 'z'.repeat(MAX_DOC_CHARS + 5))).toContain('[… fichier tronqué]');
});

import { expect, test } from 'vitest';
import { createdDocument } from '../src/components/ToolCard.tsx';

const run = (over: object) => ({ id: 'c1', name: 'document_create', args: {}, status: 'done', result: '{"path":"documents/bilan.pdf"}', ...over }) as any;

test('a finished document_create run gives the card its path and file name', () => {
  expect(createdDocument(run({}))).toEqual({ path: 'documents/bilan.pdf', name: 'bilan.pdf' });
});

test('no card for other tools, unfinished runs, odd paths or unreadable results', () => {
  expect(createdDocument(run({ name: 'file_write' }))).toBeNull();
  expect(createdDocument(run({ status: 'running', result: undefined }))).toBeNull();
  expect(createdDocument(run({ result: '{"path":"../secret.pdf"}' }))).toBeNull();
  expect(createdDocument(run({ result: '{"path":"a.exe"}' }))).toBeNull();
  expect(createdDocument(run({ result: 'pas du JSON' }))).toBeNull();
});

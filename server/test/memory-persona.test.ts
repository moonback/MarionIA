import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { addMemory, deleteMemory, listMemories, memoryContext, searchMemories, setMemoryPersona } from '../src/tools/memory.ts';

let db: ReturnType<typeof openDb>;
let ana: number;
let bob: number;

const insertPersona = (name: string) => Number(db.prepare('INSERT INTO personas (name, instructions, created_at) VALUES (?,?,?)')
  .run(name, 'consignes', new Date().toISOString()).lastInsertRowid);

beforeEach(() => {
  db = openDb(':memory:');
  ana = insertPersona('Ana');
  bob = insertPersona('Bob');
});
afterEach(() => db.close());

const contents = (scope: number | null) => searchMemories(db, 'aime', 10, scope).map((m) => m.content).sort();

test('a persona sees its own memories and the shared ones, not another persona’s', () => {
  addMemory(db, 'Ana aime le jazz', '', ana);
  addMemory(db, 'Bob aime le rock', '', bob);
  addMemory(db, 'tout le monde aime le café');
  expect(contents(ana)).toEqual(['Ana aime le jazz', 'tout le monde aime le café']);
  expect(contents(bob)).toEqual(['Bob aime le rock', 'tout le monde aime le café']);
  expect(contents(null)).toEqual(['tout le monde aime le café']);
});

test('the memory page lists everything, or one scope', () => {
  addMemory(db, 'Ana aime le jazz', '', ana);
  addMemory(db, 'partagé', '');
  expect(listMemories(db)).toHaveLength(2);
  expect(listMemories(db, ana).map((m) => m.personaId)).toEqual([null, ana]); // newest first
  expect(listMemories(db, null).map((m) => m.personaId)).toEqual([null]);
});

test('memoryContext only injects what the persona can see', async () => {
  addMemory(db, 'Ana aime le jazz', '', ana);
  expect(await memoryContext(db, 'mets du jazz', undefined, bob)).toBe('');
  expect(await memoryContext(db, 'mets du jazz', undefined, ana)).toContain('Ana aime le jazz');
});

test('sharing a memory makes it visible to every persona', () => {
  const m = addMemory(db, 'Ana aime le jazz', '', ana);
  expect(contents(bob)).toEqual([]);
  expect(setMemoryPersona(db, m.id, null)).toBe(true);
  expect(contents(bob)).toEqual(['Ana aime le jazz']);
});

test('a persona cannot forget another persona’s private memory', () => {
  const m = addMemory(db, 'Ana aime le jazz', '', ana);
  expect(deleteMemory(db, m.id, bob)).toBe(false);
  expect(deleteMemory(db, m.id, ana)).toBe(true);
});

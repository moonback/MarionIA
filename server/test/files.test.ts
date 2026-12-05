import { afterEach, beforeEach, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveInWorkspace } from '../src/tools/files.ts';
import { buildToolset } from '../src/tools/index.ts';

let tmp: string;
let ctx: any;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marion-ws-'));
  ctx = { workspaceDir: path.join(tmp, 'workspace') }; // not created: tools must do it
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const tool = (name: string) => buildToolset('interactive').find((t) => t.name === name)!;

test('resolveInWorkspace rejects escapes', () => {
  const root = path.join(tmp, 'workspace');
  for (const bad of ['..\\..\\x', '../x', 'C:\\Windows\\win.ini', '/etc/passwd', '..\\workspace2\\x', 'sub/../../x'])
    expect(() => resolveInWorkspace(root, bad)).toThrow('hors de');
  expect(resolveInWorkspace(root, 'notes\\a.md')).toBe(path.join(root, 'notes', 'a.md'));
});

test('file tools reject traversal through their public run', async () => {
  for (const bad of ['..\\..\\x', '../x', 'C:\\Windows\\x', '/etc/passwd', 'sub/../../x']) {
    await expect(tool('file_write').run({ path: bad, content: 'x' }, ctx)).rejects.toThrow('hors de');
    await expect(tool('file_read').run({ path: bad }, ctx)).rejects.toThrow('hors de');
    await expect(tool('file_list').run({ dir: bad }, ctx)).rejects.toThrow('hors de');
  }
  expect(fs.existsSync(path.join(tmp, 'x'))).toBe(false);
});

test('file_write then file_read round-trips inside workspace', async () => {
  await tool('file_write').run({ path: 'sub/a.txt', content: 'bonjour é' }, ctx);
  expect(await tool('file_read').run({ path: 'sub/a.txt' }, ctx)).toBe('bonjour é');
  expect(await tool('file_list').run({}, ctx)).toEqual([{ name: 'sub', size: 0, isDir: true }]);
  expect(await tool('file_list').run({ dir: 'sub' }, ctx)).toEqual([{ name: 'a.txt', size: 10, isDir: false }]);
  await expect(tool('file_write').run({ path: '', content: 'x' }, ctx)).rejects.toThrow('fichier');
});

test('file_read refuses files over 200 KB', async () => {
  fs.mkdirSync(ctx.workspaceDir);
  fs.writeFileSync(path.join(ctx.workspaceDir, 'big.txt'), 'a'.repeat(200 * 1024 + 1));
  await expect(tool('file_read').run({ path: 'big.txt' }, ctx)).rejects.toThrow('200 Ko');
});

test('file_write is excluded from autonomous mode; read/list are kept', () => {
  const names = buildToolset('autonomous').map((t) => t.name);
  expect(names).not.toContain('file_write');
  expect(names).toEqual(expect.arrayContaining(['file_read', 'file_list']));
});

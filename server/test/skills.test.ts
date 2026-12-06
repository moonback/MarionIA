import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSkillFrontmatter, validateSkill, listSkills, getSkill, readSkillResource, listSkillFiles, setSkillEnabled, skillsRoot, expandSkillArguments, writeSkillResource, deleteSkillResource } from '../src/skills.ts';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';
import { readSkillZip } from '../src/skill-archive.ts';

let root: string, workspace: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'marion-skills-')); workspace = join(root, 'workspace'); mkdirSync(workspace); });
afterEach(() => rmSync(root, { recursive: true, force: true }));


function zipArchive(entries: { name: string; content: string; mode?: number }[]): Buffer {
  const crc32 = (data: Buffer) => {
    let crc = 0xffffffff;
    for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name), data = Buffer.from(entry.content), crc = crc32(data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(0, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26); name.copy(local, 30);
    locals.push(local, data);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(0x0314, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8); central.writeUInt16LE(0, 10); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42); name.copy(central, 46); centrals.push(central);
    offset += local.length + data.length;
  }
  const central = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

const manifest = (name = 'review-code') => `---
name: ${name}
description: Analyse la qualité du code et propose des corrections.
compatibility: Claude Code and MarionIA
allowed-tools:
  - file_read
  - file_propose
metadata:
  author: Marion
  version: "1.0"
disable-model-invocation: false
user-invocable: true
---
# Revue de code

Lis les fichiers puis explique les problèmes.
`;
const install = (name = 'review-code') => {
  const dir = join(workspace, 'skills', name);
  mkdirSync(join(dir, 'references'), { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), manifest(name));
  writeFileSync(join(dir, 'references', 'guide.md'), 'Guide interne');
  return dir;
};

test('parses standard metadata, Claude extensions, nested maps, lists and body', () => {
  const parsed = parseSkillFrontmatter(manifest());
  expect(parsed.metadata).toMatchObject({
    name: 'review-code', description: 'Analyse la qualité du code et propose des corrections.',
    'allowed-tools': ['file_read', 'file_propose'], metadata: { author: 'Marion', version: '1.0' },
    'disable-model-invocation': false, 'user-invocable': true,
  });
  expect(parsed.body).toContain('# Revue de code');
  const quoted = 'Une "citation" et\\nune ligne';
  expect(parseSkillFrontmatter(`---\nname: test\ndescription: ${JSON.stringify(quoted)}\n---\nCorps`).metadata.description).toBe(quoted);
});

test('validates names, directory match and description', () => {
  expect(validateSkill({ name: 'review-code', description: 'OK' }, 'review-code')).toEqual([]);
  expect(validateSkill({ name: 'Bad_Name', description: '' }, 'other').length).toBeGreaterThan(0);
  expect(validateSkill({ name: 'review-code', description: 'OK' }, 'other')[0]).toContain('correspondre');
  expect(() => parseSkillFrontmatter('# no frontmatter')).toThrow();
});

test('discovers valid skills and reads resources only within the skill root', async () => {
  install();
  expect(await listSkills(workspace)).toMatchObject([{ name: 'review-code', enabled: true }]);
  const skill = await getSkill(workspace, 'review-code');
  expect(skill.body).toContain('Lis les fichiers');
  expect(await readSkillResource(workspace, 'review-code', 'references/guide.md')).toBe('Guide interne');
  expect(await listSkillFiles(workspace, 'review-code')).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'SKILL.md', path: 'SKILL.md', directory: false }),
    expect.objectContaining({ name: 'references', path: 'references', directory: true }),
  ]));
  expect(await listSkillFiles(workspace, 'review-code', 'references')).toMatchObject([
    { name: 'guide.md', path: 'references/guide.md', directory: false, size: 13 },
  ]);
  await expect(readSkillResource(workspace, 'review-code', '../outside.txt')).rejects.toThrow();
  await expect(readSkillResource(workspace, 'review-code', '/etc/passwd')).rejects.toThrow();
  await expect(readSkillResource(workspace, 'review-code', './SKILL.md')).rejects.toThrow();
});

test('writes, reads and deletes safe text resources', async () => {
  install();
  await writeSkillResource(workspace, 'review-code', 'assets/new-guide.md', '# Nouveau guide');
  expect(await readSkillResource(workspace, 'review-code', 'assets/new-guide.md')).toBe('# Nouveau guide');
  await writeSkillResource(workspace, 'review-code', 'assets/new-guide.md', 'Version modifiée');
  expect(await readSkillResource(workspace, 'review-code', 'assets/new-guide.md')).toBe('Version modifiée');
  await expect(writeSkillResource(workspace, 'review-code', '../escape.md', 'no')).rejects.toThrow();
  await expect(writeSkillResource(workspace, 'review-code', '.hidden', 'no')).rejects.toThrow();
  await expect(writeSkillResource(workspace, 'review-code', 'SKILL.md', 'no')).rejects.toThrow();
  await deleteSkillResource(workspace, 'review-code', 'assets/new-guide.md');
  await expect(readSkillResource(workspace, 'review-code', 'assets/new-guide.md')).rejects.toThrow();
  await expect(deleteSkillResource(workspace, 'review-code', 'SKILL.md')).rejects.toThrow();
});

test('resource reader rejects binary and invalid UTF-8 files', async () => {
  const dir = install();
  writeFileSync(join(dir, 'references', 'binary.bin'), Buffer.from([0, 1, 2]));
  writeFileSync(join(dir, 'references', 'invalid.txt'), Buffer.from([0xc3, 0x28]));
  await expect(readSkillResource(workspace, 'review-code', 'references/binary.bin')).rejects.toThrow(/binaire/);
  await expect(readSkillResource(workspace, 'review-code', 'references/invalid.txt')).rejects.toThrow(/UTF-8/);
});

test('resource listing hides symlinks and internal state and rejects symlinked directories', async () => {
  const dir = install();
  const outside = join(root, 'secret.md');
  writeFileSync(outside, 'secret');
  symlinkSync(outside, join(dir, 'references', 'secret.md'));
  await setSkillEnabled(workspace, 'review-code', false);
  await expect(listSkillFiles(workspace, 'review-code')).rejects.toThrow(/désactivé|skill/i);
  await setSkillEnabled(workspace, 'review-code', true);
  expect(await listSkillFiles(workspace, 'review-code', 'references')).toEqual([]);
  symlinkSync(join(dir, 'references'), join(dir, 'linked-references'), 'dir');
  await expect(listSkillFiles(workspace, 'review-code', 'linked-references')).rejects.toThrow(/symboliques/);
});

test('rejects symlinked SKILL.md and symlink resource escapes', async () => {
  const dir = install();
  const outside = join(root, 'secret.md');
  writeFileSync(outside, 'secret');
  rmSync(join(dir, 'SKILL.md'));
  symlinkSync(outside, join(dir, 'SKILL.md'));
  await expect(getSkill(workspace, 'review-code')).rejects.toThrow();
  writeFileSync(join(dir, 'SKILL.md'), manifest());
  symlinkSync(outside, join(dir, 'references', 'secret.md'));
  await expect(readSkillResource(workspace, 'review-code', 'references/secret.md')).rejects.toThrow();
});

test('creates a Skill manually through the API and refuses duplicates or invalid input', async () => {
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: workspace });
  try {
    const payload = { name: 'manual-review', description: 'Analyse un changement de code.', instructions: '# Objectif\\n\\nAnalyse les changements et signale les risques.' };
    const created = await app.inject({ method: 'POST', url: '/api/skills', payload });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ skill: { name: 'manual-review', description: payload.description, enabled: true } });
    expect((await getSkill(workspace, 'manual-review')).body).toContain('Analyse les changements');
    const duplicate = await app.inject({ method: 'POST', url: '/api/skills', payload });
    expect(duplicate.statusCode).toBe(409);
    const invalid = await app.inject({ method: 'POST', url: '/api/skills', payload: { ...payload, name: '../unsafe' } });
    expect(invalid.statusCode).toBe(400);
  } finally { await app.close(); db.close(); }
});

test('updates a Skill and manages text resources through the API', async () => {
  install();
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: workspace });
  try {
    const updated = await app.inject({ method: 'PUT', url: '/api/skills/review-code', payload: { description: 'Description modifiée.', instructions: '# Nouvelle consigne', metadata: { license: 'MIT', compatibility: 'MarionIA', allowedTools: ['file_read', 'file_propose'], argumentHint: '[fichier]', userInvocable: false, disableModelInvocation: true, paths: ['src/**/*.ts'] } } });
    expect(updated.statusCode).toBe(200);
    expect((await getSkill(workspace, 'review-code')).body).toBe('# Nouvelle consigne');
    expect((await getSkill(workspace, 'review-code')).info.description).toBe('Description modifiée.');
    expect((await getSkill(workspace, 'review-code')).info.metadata).toMatchObject({ license: 'MIT', compatibility: 'MarionIA', 'allowed-tools': ['file_read', 'file_propose'], 'argument-hint': '[fichier]', 'user-invocable': false, 'disable-model-invocation': true, paths: ['src/**/*.ts'], metadata: { author: 'Marion', version: '1.0' } });
    expect((await app.inject({ method: 'POST', url: '/api/skills/review-code/validate' })).json()).toMatchObject({ valid: true, errors: [] });
    const saved = await app.inject({ method: 'PUT', url: '/api/skills/review-code/file', payload: { path: 'references/extra.md', content: 'Contenu ajouté' } });
    expect(saved.statusCode).toBe(200);
    expect((await app.inject('/api/skills/review-code/files')).json()).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'references/extra.md' })]));
    expect((await app.inject('/api/skills/review-code/file?path=references%2Fextra.md')).json()).toMatchObject({ content: 'Contenu ajouté' });
    const removed = await app.inject({ method: 'DELETE', url: '/api/skills/review-code/file?path=references%2Fextra.md' });
    expect(removed.statusCode).toBe(204);
  } finally { await app.close(); db.close(); }
});

test('skills API lists, returns details, toggles and rejects traversal', async () => {
  install();
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: workspace });
  try {
    expect((await app.inject('/api/skills')).json()).toHaveLength(1);
    expect((await app.inject('/api/skills/review-code')).json()).toMatchObject({ name: 'review-code', instructions: expect.stringContaining('# Revue') });
    expect((await app.inject({ method: 'POST', url: '/api/skills/review-code/disable' })).json()).toEqual({ enabled: false });
    expect((await app.inject('/api/skills/Bad_Name/validate')).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: '/api/skills/review-code' })).statusCode).toBe(204);
    expect((await app.inject('/api/skills')).json()).toHaveLength(0);
  } finally { db.close(); }
});

test('rejects a skills directory symlink that escapes the workspace', async () => {
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(workspace, 'skills'), 'dir');
  await expect(skillsRoot(workspace)).rejects.toThrow();
});


test('reads bounded ZIP archives and rejects traversal, symlinks and missing root manifest', () => {
  const valid = zipArchive([{ name: 'SKILL.md', content: manifest() }, { name: 'references/guide.md', content: 'Guide' }]);
  expect(readSkillZip(valid).map((file) => file.path)).toEqual(['SKILL.md', 'references/guide.md']);
  expect(readSkillZip(valid)[1].content.toString()).toBe('Guide');
  expect(() => readSkillZip(zipArchive([{ name: '../escape.txt', content: 'no' }, { name: 'SKILL.md', content: manifest() }]))).toThrow(/dangereux/);
  expect(() => readSkillZip(zipArchive([{ name: 'SKILL.md', content: manifest(), mode: 0o120777 }]))).toThrow(/symboliques/);
  expect(() => readSkillZip(zipArchive([{ name: 'folder/SKILL.md', content: manifest() }]))).toThrow(/racine/);
  expect(() => readSkillZip(Buffer.from('not a zip'))).toThrow(/ZIP/);
});

test('imports a local ZIP through the Skills API without extracting outside the skill root', async () => {
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: workspace });
  try {
    const archive = zipArchive([{ name: 'SKILL.md', content: manifest('zip-review') }, { name: 'references/guide.md', content: 'Guide ZIP' }]);
    const response = await app.inject({ method: 'POST', url: '/api/skills/import-zip', headers: { 'content-type': 'application/zip' }, payload: archive });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ skill: { name: 'zip-review' }, files: 2, source: 'zip' });
    expect(await readSkillResource(workspace, 'zip-review', 'references/guide.md')).toBe('Guide ZIP');
    const duplicate = await app.inject({ method: 'POST', url: '/api/skills/import-zip', headers: { 'content-type': 'application/zip' }, payload: archive });
    expect(duplicate.statusCode).toBe(409);
  } finally { await app.close(); db.close(); }
});

test('imports a GitHub skill folder atomically and validates its manifest', async () => {
  const skillText = manifest();
  const files = [
    { path: 'skills/review-code/SKILL.md', type: 'blob', mode: '100644', size: Buffer.byteLength(skillText), sha: 'manifest-sha' },
    { path: 'skills/review-code/references/guide.md', type: 'blob', mode: '100644', size: Buffer.byteLength('Guide interne'), sha: 'guide-sha' },
  ];
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    const payload = url.includes('/git/trees/')
      ? { truncated: false, tree: files }
      : url.endsWith('/manifest-sha')
        ? { encoding: 'base64', content: Buffer.from(skillText).toString('base64') }
        : { encoding: 'base64', content: Buffer.from('Guide interne').toString('base64') };
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: workspace });
  try {
    const response = await app.inject({ method: 'POST', url: '/api/skills/import', payload: { url: 'https://github.com/acme/agent-skills/tree/main/skills/review-code' } });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ skill: { name: 'review-code' }, files: 2 });
    expect(await readSkillResource(workspace, 'review-code', 'references/guide.md')).toBe('Guide interne');
    expect((await listSkills(workspace)).map((skill) => skill.name)).toEqual(['review-code']);
  } finally { await app.close(); db.close(); vi.unstubAllGlobals(); }
});

test('GitHub import rejects non-GitHub URLs', async () => {
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: workspace });
  try {
    const response = await app.inject({ method: 'POST', url: '/api/skills/import', payload: { url: 'https://example.com/acme/repo/tree/main/skill' } });
    expect(response.statusCode).toBe(400);
  } finally { await app.close(); db.close(); }
});

test('expands Claude Code argument placeholders with quoted positional arguments', () => {
  const template = 'All: $ARGUMENTS\\nFirst: $ARGUMENTS[0]\\nSecond: $2\\nThird: $3';
  expect(expandSkillArguments(template, 'review "two words" three')).toBe(
    'All: review "two words" three\\nFirst: review\\nSecond: two words\\nThird: three',
  );
  expect(expandSkillArguments('$1|$2|$10|$ARGUMENTS[9]', 'one two three four five six seven eight nine ten')).toBe(
    'one|two|ten|ten',
  );
  expect(expandSkillArguments('$1 $ARGUMENTS[8] $ARGUMENTS', 'one')).toBe('one  one');
  expect(expandSkillArguments('$1 $2', 'one "two words"')).toBe('one two words');
});

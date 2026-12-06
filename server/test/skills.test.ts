import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSkillFrontmatter, validateSkill, listSkills, getSkill, readSkillResource, setSkillEnabled, skillsRoot } from '../src/skills.ts';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let root: string, workspace: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'marion-skills-')); workspace = join(root, 'workspace'); mkdirSync(workspace); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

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
  await expect(readSkillResource(workspace, 'review-code', '../outside.txt')).rejects.toThrow();
  await expect(readSkillResource(workspace, 'review-code', '/etc/passwd')).rejects.toThrow();
});

test('enable and disable state is reflected by discovery', async () => {
  install();
  await setSkillEnabled(workspace, 'review-code', false);
  expect((await getSkill(workspace, 'review-code')).info.enabled).toBe(false);
  await setSkillEnabled(workspace, 'review-code', true);
  expect((await getSkill(workspace, 'review-code')).info.enabled).toBe(true);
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

test('skills API lists, returns details, toggles and rejects traversal', async () => {
  install();
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: workspace });
  try {
    expect((await app.inject('/api/skills')).json()).toHaveLength(1);
    expect((await app.inject('/api/skills/review-code')).json()).toMatchObject({ name: 'review-code', instructions: expect.stringContaining('# Revue') });
    expect((await app.inject({ method: 'POST', url: '/api/skills/review-code/disable' })).json()).toEqual({ enabled: false });
    expect((await app.inject('/api/skills/Bad_Name/validate')).statusCode).toBe(400);
  } finally { db.close(); }
});

test('rejects a skills directory symlink that escapes the workspace', async () => {
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(workspace, 'skills'), 'dir');
  await expect(skillsRoot(workspace)).rejects.toThrow();
});

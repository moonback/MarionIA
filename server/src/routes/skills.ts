import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getSkill, listSkills, parseSkillFrontmatter, setSkillEnabled, skillsRoot, validateSkill } from '../skills.ts';

export function register(app: FastifyInstance, { workspaceDir }: AppDeps): void {
  app.get('/api/skills', async () => listSkills(workspaceDir));
  app.get('/api/skills/:name', async (req, reply) => {
    try {
      const skill = await getSkill(workspaceDir, (req.params as { name: string }).name);
      return { ...skill.info, instructions: skill.body };
    } catch (e) { return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.post('/api/skills/:name/enable', async (req, reply) => {
    try { await setSkillEnabled(workspaceDir, (req.params as { name: string }).name, true); return { enabled: true }; }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.post('/api/skills/:name/disable', async (req, reply) => {
    try { await setSkillEnabled(workspaceDir, (req.params as { name: string }).name, false); return { enabled: false }; }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.post('/api/skills/:name/validate', async (req, reply) => {
    const name = (req.params as { name: string }).name;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return reply.code(400).send({ valid: false, errors: ['Nom de skill invalide.'] });
    try {
      const root = await skillsRoot(workspaceDir), dir = path.join(root, name), file = path.join(dir, 'SKILL.md');
      const realDir = await fs.realpath(dir), realFile = await fs.realpath(file);
      if (!realDir.startsWith(root + path.sep) || !realFile.startsWith(realDir + path.sep)) throw new Error('Chemin de skill hors de la racine autorisée.');
      const stat = await fs.stat(realFile);
      if (!stat.isFile() || stat.size > 200 * 1024) throw new Error('SKILL.md absent ou supérieur à 200 Ko.');
      const parsed = parseSkillFrontmatter(await fs.readFile(realFile, 'utf8'));
      const errors = validateSkill(parsed.metadata, name);
      return { valid: errors.length === 0, errors, metadata: parsed.metadata };
    } catch (e) { return reply.code(400).send({ valid: false, errors: [e instanceof Error ? e.message : String(e)] }); }
  });t fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getSkill, listSkills, parseSkillFrontmatter, setSkillEnabled, skillsRoot, validateSkill } from '../skills.ts';

export function register(app: FastifyInstance, { workspaceDir }: AppDeps): void {
  app.get('/api/skills', async () => listSkills(workspaceDir));
  app.get('/api/skills/:name', async (req, reply) => {
    try {
      const skill = await getSkill(workspaceDir, (req.params as { name: string }).name);
      return { ...skill.info, instructions: skill.body };
    } catch (e) { return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.post('/api/skills/:name/enable', async (req, reply) => {
    try { await setSkillEnabled(workspaceDir, (req.params as { name: string }).name, true); return { enabled: true }; }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.post('/api/skills/:name/disable', async (req, reply) => {
    try { await setSkillEnabled(workspaceDir, (req.params as { name: string }).name, false); return { enabled: false }; }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.post('/api/skills/:name/validate', async (req, reply) => {
    const name = (req.params as { name: string }).name;
    try {
      const root = await skillsRoot(workspaceDir), file = path.join(root, name, 'SKILL.md');
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size > 200 * 1024) throw new Error('SKILL.md absent ou supérieur à 200 Ko.');
      const parsed = parseSkillFrontmatter(await fs.readFile(realFile, 'utf8'));
      const errors = validateSkill(parsed.metadata, name);
      return { valid: errors.length === 0, errors, metadata: parsed.metadata };
    } catch (e) { return reply.code(400).send({ valid: false, errors: [e instanceof Error ? e.message : String(e)] }); }
  });
}

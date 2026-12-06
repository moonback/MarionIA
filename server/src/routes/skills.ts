import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { readSkillZip } from '../skill-archive.ts';

import { deleteSkillResource, getSkill, listSkillFiles, listSkills, parseSkillFrontmatter, readSkillResource, setSkillEnabled, skillsRoot, validateSkill, writeSkillResource } from '../skills.ts';

export function register(app: FastifyInstance, { workspaceDir }: AppDeps): void {
  app.get('/api/skills', async () => listSkills(workspaceDir));
  app.get('/api/skills/:name', async (req, reply) => {
    try {
      const skill = await getSkill(workspaceDir, (req.params as { name: string }).name);
      return { ...skill.info, instructions: skill.body };
    } catch (e) { return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) }); }
  });

  app.post('/api/skills', async (req, reply) => {
    const body = req.body as { name?: unknown; description?: unknown; instructions?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const description = typeof body?.description === 'string' ? body.description.trim() : '';
    const instructions = typeof body?.instructions === 'string' ? body.instructions.trim() : '';
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64)
      return reply.code(400).send({ error: 'Le nom doit contenir uniquement des minuscules, chiffres et tirets simples (64 caractères maximum).' });
    if (!description || description.length > 1024)
      return reply.code(400).send({ error: 'La description est obligatoire (1024 caractères maximum).' });
    if (!instructions || Buffer.byteLength(instructions, 'utf8') > 180 * 1024)
      return reply.code(400).send({ error: 'Les instructions sont obligatoires et limitées à 180 Ko.' });
    const root = await skillsRoot(workspaceDir);
    const destination = path.join(root, name);
    if (await fs.lstat(destination).catch(() => null))
      return reply.code(409).send({ error: `Le Skill « ${name} » existe déjà.` });
    const quote = (value: string) => JSON.stringify(value);
    const manifest = `---\nname: ${quote(name)}\ndescription: ${quote(description)}\nuser-invocable: true\ndisable-model-invocation: false\n---\n\n${instructions}\n`;
    const parsed = parseSkillFrontmatter(manifest);
    const errors = validateSkill(parsed.metadata, name);
    if (errors.length) return reply.code(400).send({ error: errors.join(' ') });
    const staging = path.join(root, `.create-${crypto.randomUUID()}`);
    let destinationCreated = false;
    try {
      await fs.mkdir(destination, { recursive: false });
      destinationCreated = true;
      await fs.mkdir(staging, { recursive: false });
      await fs.writeFile(path.join(staging, 'SKILL.md'), manifest, { flag: 'wx', mode: 0o600 });
      await fs.rename(path.join(staging, 'SKILL.md'), path.join(destination, 'SKILL.md'));
      await fs.rm(staging, { recursive: true, force: true });
      const installed = await getSkill(workspaceDir, name);
      return reply.code(201).send({ skill: installed.info });
    } catch (error) {
      await fs.rm(staging, { recursive: true, force: true });
      if (destinationCreated) await fs.rm(destination, { recursive: true, force: true });
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        return reply.code(409).send({ error: `Le Skill « ${name} » existe déjà.` });
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.put('/api/skills/:name', async (req, reply) => {
    try {
      const name = (req.params as { name: string }).name;
      const body = req.body as {
        description?: unknown; instructions?: unknown;
        metadata?: { license?: unknown; compatibility?: unknown; allowedTools?: unknown; argumentHint?: unknown; userInvocable?: unknown; disableModelInvocation?: unknown; paths?: unknown };
      } | null;
      const description = typeof body?.description === 'string' ? body.description.trim() : '';
      const instructions = typeof body?.instructions === 'string' ? body.instructions.trim() : '';
      if (!description || description.length > 1024 || !instructions || Buffer.byteLength(instructions, 'utf8') > 180 * 1024)
        return reply.code(400).send({ error: 'Description et instructions obligatoires ; instructions limitées à 180 Ko.' });
      const skill = await getSkill(workspaceDir, name);
      const current = await fs.readFile(path.join(skill.root, 'SKILL.md'), 'utf8');
      const match = current.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
      if (!match) return reply.code(400).send({ error: 'Frontmatter SKILL.md invalide.' });
      const metadata = body?.metadata ?? {};
      const allowedKeys = ['license', 'compatibility', 'allowedTools', 'argumentHint', 'userInvocable', 'disableModelInvocation', 'paths'] as const;
      const yamlKey = (key: string) => key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
      let lines = match[0].replace(/\r\n/g, '\n').split('\n');
      const setYaml = (key: string, value: unknown) => {
        const index = lines.findIndex((line) => new RegExp('^' + key + ':').test(line));
        if (index >= 0) {
          let end = index + 1;
          while (end < lines.length - 1 && (/^\s+/.test(lines[end]) || !lines[end].trim())) end++;
          lines.splice(index, end - index);
        }
        if (value === undefined) return;
        const output = Array.isArray(value)
          ? [key + ':', ...value.map((item) => '  - ' + JSON.stringify(item))]
          : value && typeof value === 'object' ? [] : [key + ': ' + JSON.stringify(value)];
        if (!output.length) throw new Error(key + ' doit être un scalaire ou une liste.');
        lines.splice(lines.lastIndexOf('---'), 0, ...output);
      };
      setYaml('description', description);
      for (const key of allowedKeys) {
        const value = metadata[key];
        if (value === undefined) continue;
        if (['license', 'compatibility', 'argumentHint'].includes(key) && value !== null && typeof value !== 'string')
          return reply.code(400).send({ error: key + ' doit être une chaîne.' });
        if (key === 'allowedTools' && value !== null && !(typeof value === 'string' || (Array.isArray(value) && value.every((item) => typeof item === 'string'))))
          return reply.code(400).send({ error: 'allowed-tools doit être une chaîne ou une liste de chaînes.' });
        if (['userInvocable', 'disableModelInvocation'].includes(key) && typeof value !== 'boolean')
          return reply.code(400).send({ error: key + ' doit être booléen.' });
        if (key === 'paths' && value !== null && !(Array.isArray(value) && value.every((item) => typeof item === 'string')))
          return reply.code(400).send({ error: 'paths doit être une liste de chaînes.' });
        setYaml(yamlKey(key), value === null || value === '' ? undefined : value);
      }
      const updatedFrontmatter = lines.join('\n');
      const parsed = parseSkillFrontmatter(updatedFrontmatter + instructions);
      const errors = validateSkill(parsed.metadata, name);
      if (errors.length) return reply.code(400).send({ error: errors.join(' ') });
      const next = updatedFrontmatter + instructions + '\n';
      const temp = path.join(skill.root, `.skill-${crypto.randomUUID()}.tmp`);
      try { await fs.writeFile(temp, next, { flag: 'wx', mode: 0o600 }); await fs.rename(temp, path.join(skill.root, 'SKILL.md')); }
      finally { await fs.rm(temp, { force: true }); }
      return { skill: (await getSkill(workspaceDir, name)).info };
    } catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.get('/api/skills/:name/files', async (req, reply) => {
    try {
      const name = (req.params as { name: string }).name;
      const directory = typeof (req.query as { directory?: unknown }).directory === 'string' ? (req.query as { directory: string }).directory : '';
      return await listSkillFiles(workspaceDir, name, directory);
    } catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.get('/api/skills/:name/file', async (req, reply) => {
    try {
      const name = (req.params as { name: string }).name;
      const file = (req.query as { path?: string }).path ?? '';
      if (!file) return reply.code(400).send({ error: 'Chemin de fichier requis.' });
      return { path: file, content: await readSkillResource(workspaceDir, name, file) };
    } catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.put('/api/skills/:name/file', async (req, reply) => {
    try {
      const body = req.body as { path?: unknown; content?: unknown } | null;
      if (typeof body?.path !== 'string' || typeof body.content !== 'string') return reply.code(400).send({ error: 'Chemin et contenu texte requis.' });
      await writeSkillResource(workspaceDir, (req.params as { name: string }).name, body.path, body.content);
      return { saved: true };
    } catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.delete('/api/skills/:name/file', async (req, reply) => {
    try {
      const file = (req.query as { path?: string }).path ?? '';
      if (!file) return reply.code(400).send({ error: 'Chemin de fichier requis.' });
      await deleteSkillResource(workspaceDir, (req.params as { name: string }).name, file);
      return reply.code(204).send();
    } catch (error) { return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) }); }
  });

  app.post('/api/skills/:name/enable', async (req, reply) => {
    try { await setSkillEnabled(workspaceDir, (req.params as { name: string }).name, true); return { enabled: true }; }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.post('/api/skills/:name/disable', async (req, reply) => {
    try { await setSkillEnabled(workspaceDir, (req.params as { name: string }).name, false); return { enabled: false }; }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.post('/api/skills/import', async (req, reply) => {
    const url = (req.body as { url?: unknown } | null)?.url;
    if (typeof url !== 'string' || url.length > 2000) return reply.code(400).send({ error: 'URL GitHub requise.' });
    let parsedUrl: URL;
    try { parsedUrl = new URL(url); } catch { return reply.code(400).send({ error: 'URL invalide.' }); }
    if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'github.com' || parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
      return reply.code(400).send({ error: 'Seules les URL https://github.com/owner/repo/tree/branche/dossier sont acceptées.' });
    }
    const parts = parsedUrl.pathname.split('/').filter(Boolean);
    if (parts.length < 5 || parts[2] !== 'tree') return reply.code(400).send({ error: 'Fournis le lien GitHub vers le dossier du Skill (/tree/branche/dossier).'});
    const [owner, repository, , ref, ...folderParts] = parts;
    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repository) || !ref || !folderParts.length
      || folderParts.some((p) => p === '.' || p === '..' || p.startsWith('.git'))) return reply.code(400).send({ error: 'Chemin GitHub invalide.' });
    const folder = folderParts.join('/');
    const apiBase = `https://api.github.com/repos/${owner}/${repository}`;
    const headers = { accept: 'application/vnd.github+json', 'user-agent': 'MarionIA-Agent-Skills' };
    const getJson = async (target: string) => {
      const response = await fetch(target, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(response.status === 404 ? 'Dossier GitHub introuvable.' : `GitHub a répondu HTTP ${response.status}.`);
      return response.json() as Promise<any>;
    };
    try {
      const tree = await getJson(`${apiBase}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
      if (tree.truncated) throw new Error('Dépôt trop volumineux pour une importation sécurisée.');
      const prefix = folder + '/';
      const entries = (tree.tree as any[]).filter((entry) => typeof entry.path === 'string' && entry.path.startsWith(prefix));
      const files = entries.filter((entry) => entry.type === 'blob' && entry.mode !== '120000' && !entry.path.slice(prefix.length).split('/').some((part: string) => !part || part === '.' || part === '..' || part.includes(String.fromCharCode(92)) || part.includes(':')));
      if (!files.some((entry) => entry.path === prefix + 'SKILL.md')) throw new Error('Le dossier sélectionné ne contient pas de SKILL.md à sa racine.');
      if (files.length > 50) throw new Error('Un Skill ne peut pas contenir plus de 50 fichiers importés.');
      const total = files.reduce((n: number, entry: any) => n + (Number(entry.size) || 0), 0);
      if (total > 1024 * 1024 || files.some((entry: any) => Number(entry.size) > 200 * 1024)) throw new Error('Import limité à 1 Mo au total et 200 Ko par fichier.');
      const downloaded = await Promise.all(files.map(async (entry: any) => {
        const blob = await getJson(`${apiBase}/git/blobs/${entry.sha}`);
        if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new Error('Format de fichier GitHub non pris en charge.');
        const bytes = Buffer.from(blob.content.replace(/\\s/g, ''), 'base64');
        if (bytes.length !== Number(entry.size) || bytes.length > 200 * 1024) throw new Error('Taille de fichier GitHub incohérente.');
        return { relative: entry.path.slice(prefix.length), content: bytes };
      }));
      const manifest = downloaded.find((entry) => entry.relative === 'SKILL.md');
      if (!manifest) throw new Error('SKILL.md absent.');
      const metadata = parseSkillFrontmatter(manifest.content.toString('utf8')).metadata;
      if (typeof metadata.name !== 'string') throw new Error('Le champ name du SKILL.md est obligatoire.');
      const errors = validateSkill(metadata, metadata.name);
      if (errors.length) throw new Error(errors.join(' '));
      const root = await skillsRoot(workspaceDir);
      const destination = path.join(root, metadata.name);
      if (await fs.lstat(destination).catch(() => null)) return reply.code(409).send({ error: `Le Skill « ${metadata.name} » existe déjà.` });
      const staging = path.join(root, `.import-${crypto.randomUUID()}`);
      try {
        await fs.mkdir(staging, { recursive: false });
        for (const entry of downloaded) {
          const target = path.resolve(staging, entry.relative);
          const relative = path.relative(staging, target);
          if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Chemin de fichier importé invalide.');
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, entry.content, { flag: 'wx' });
        }
        await fs.rename(staging, destination);
      } catch (error) {
        await fs.rm(staging, { recursive: true, force: true });
        throw error;
      }
      const installed = await getSkill(workspaceDir, metadata.name);
      return reply.code(201).send({ skill: installed.info, files: downloaded.length, source: `https://github.com/${owner}/${repository}/tree/${ref}/${folder}` });
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/skills/import-zip', async (req, reply) => {
    if (!Buffer.isBuffer(req.body)) return reply.code(400).send({ error: 'Envoie un fichier ZIP avec le type application/zip.' });
    try {
      const files = readSkillZip(req.body);
      const manifest = files.find((file) => file.path === 'SKILL.md')!;
      const metadata = parseSkillFrontmatter(manifest.content.toString('utf8')).metadata;
      if (typeof metadata.name !== 'string') throw new Error('Le champ name du SKILL.md est obligatoire.');
      const errors = validateSkill(metadata, metadata.name);
      if (errors.length) throw new Error(errors.join(' '));
      const root = await skillsRoot(workspaceDir);
      const destination = path.join(root, metadata.name);
      if (await fs.lstat(destination).catch(() => null))
        return reply.code(409).send({ error: `Le Skill « ${metadata.name} » existe déjà.` });
      const staging = path.join(root, `.zip-import-${crypto.randomUUID()}`);
      try {
        await fs.mkdir(staging, { recursive: false });
        for (const file of files) {
          const target = path.resolve(staging, file.path);
          const relative = path.relative(staging, target);
          if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Chemin de fichier ZIP invalide.');
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, file.content, { flag: 'wx', mode: 0o600 });
        }
        await fs.rename(staging, destination);
      } catch (error) {
        await fs.rm(staging, { recursive: true, force: true });
        throw error;
      }
      const installed = await getSkill(workspaceDir, metadata.name);
      return reply.code(201).send({ skill: installed.info, files: files.length, source: 'zip' });
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/skills/:name', async (req, reply) => {
    try {
      const skill = await getSkill(workspaceDir, (req.params as { name: string }).name);
      await fs.rm(skill.root, { recursive: true, force: true });
      return reply.code(204).send();
    } catch (e) { return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) }); }
  });

  app.post('/api/skills/:name/validate', async (req, reply) => {
    const name = (req.params as { name: string }).name;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))
      return reply.code(400).send({ valid: false, errors: ['Nom de skill invalide.'] });
    try {
      const skill = await getSkill(workspaceDir, name);
      return { valid: true, errors: [], metadata: skill.info.metadata };
    } catch (error) {
      return { valid: false, errors: [error instanceof Error ? error.message : String(error)] };
    }
  });
}

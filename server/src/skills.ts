import fs from 'node:fs/promises';
import path from 'node:path';

export type SkillMetadata = {
  name: string; description: string; license?: string; compatibility?: string;
  metadata?: Record<string, string>; 'allowed-tools'?: string | string[];
  'disable-model-invocation'?: boolean; 'user-invocable'?: boolean;
  'argument-hint'?: string; paths?: string[]; context?: string; agent?: string;
  [key: string]: unknown;
};
export type SkillInfo = { name: string; description: string; enabled: boolean; directory: string; metadata: SkillMetadata; warnings: string[] };
export type SkillFileEntry = { name: string; path: string; directory: boolean; size: number };
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SKILL_FILE = 200 * 1024;
const MAX_RESOURCE_FILE = 200 * 1024;
const MAX_RESOURCE_ENTRIES = 500;

function scalar(raw: string): unknown {
  const s = raw.trim();
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith('"') && s.endsWith('"')) { try { return JSON.parse(s); } catch { return s.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\'); } }
  if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1);
  if (s.startsWith('[') && s.endsWith(']')) return s.slice(1, -1).split(',').map((x) => String(scalar(x)));
  return s.replace(/\s+#.*$/, '');
}

/** Small, dependency-free YAML subset covering Agent Skills frontmatter (scalars, lists, maps and block strings). */
export function parseSkillFrontmatter(source: string): { metadata: SkillMetadata; body: string } {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (!match) throw new Error('Frontmatter YAML absent ou mal délimité (--- attendu).');
  const lines = match[1].split('\n');
  const out: Record<string, any> = {};
  let current: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const pair = line.match(/^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
    if (pair) {
      const key = pair[1], value = pair[2] ?? '';
      current = key;
      if (value === '|' || value === '|-' || value === '>' || value === '>-') {
        const block: string[] = [];
        while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || !lines[i + 1].trim())) block.push(lines[++i].replace(/^\s{2}/, ''));
        out[key] = value.startsWith('>') ? block.join(' ').trim() : block.join('\n') + (value.endsWith('-') ? '' : '\n');
      } else if (value) out[key] = scalar(value);
      else {
        const next = lines[i + 1] ?? '';
        if (/^\s+-\s+/.test(next)) out[key] = [];
        else if (/^\s+[A-Za-z][\w-]*:/.test(next)) out[key] = {};
        else out[key] = '';
      }
      continue;
    }
    const list = line.match(/^\s+-\s+(.*)$/);
    if (list && current) { if (!Array.isArray(out[current])) out[current] = []; out[current].push(scalar(list[1])); continue; }
    const nested = line.match(/^\s{2}([A-Za-z][\w-]*):\s*(.*)$/);
    if (nested && current && out[current] && !Array.isArray(out[current])) { out[current][nested[1]] = scalar(nested[2]); continue; }
    if (line.trim()) throw new Error(`Frontmatter YAML invalide ligne ${i + 1}.`);
  }
  return { metadata: out as SkillMetadata, body: normalized.slice(match[0].length).trim() };
}

/** Expand Claude Code argument placeholders for explicit /skill invocations. */
export function expandSkillArguments(body: string, rawArguments: string): string {
  const tokens: string[] = [];
  let token = '', quote: '"' | "'" | null = null, escaped = false, started = false;
  for (const char of rawArguments) {
    if (escaped) { token += char; escaped = false; started = true; continue; }
    if (char === '\\' && quote !== "'") { escaped = true; started = true; continue; }
    if (quote) {
      if (char === quote) quote = null;
      else token += char;
      started = true;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; started = true; continue; }
    if (/\s/.test(char)) {
      if (started) { tokens.push(token); token = ''; started = false; }
      continue;
    }
    token += char; started = true;
  }
  if (escaped) token += '\\';
  if (started) tokens.push(token);
  const indexed = (index: number) => tokens[index] ?? '';
  return body
    .replace(/\$ARGUMENTS\[(\d+)\]/g, (_match, index: string) => indexed(Number(index)))
    .replace(/\$ARGUMENTS\b/g, rawArguments)
    .replace(/\$(\d+)\b/g, (_match, index: string) => indexed(Number(index)));
}

export function validateSkill(metadata: SkillMetadata, directoryName: string): string[] {
  const errors: string[] = [];
  if (typeof metadata.name !== 'string' || metadata.name.length > 64 || !NAME.test(metadata.name)) errors.push('name doit contenir 1 à 64 caractères minuscules, chiffres et tirets simples.');
  else if (metadata.name !== directoryName) errors.push(`name « ${metadata.name} » doit correspondre au dossier « ${directoryName} ».`);
  if (typeof metadata.description !== 'string' || !metadata.description.trim() || metadata.description.length > 1024) errors.push('description doit contenir 1 à 1024 caractères.');
  if (metadata.license !== undefined && (typeof metadata.license !== 'string' || metadata.license.length > 500)) errors.push('license ne peut pas dépasser 500 caractères.');
  if (metadata.compatibility !== undefined && (typeof metadata.compatibility !== 'string' || metadata.compatibility.length > 500)) errors.push('compatibility ne peut pas dépasser 500 caractères.');
  if (metadata['argument-hint'] !== undefined && (typeof metadata['argument-hint'] !== 'string' || metadata['argument-hint'].length > 500)) errors.push('argument-hint ne peut pas dépasser 500 caractères.');
  if (metadata.paths !== undefined && (!Array.isArray(metadata.paths) || !metadata.paths.every((value) => typeof value === 'string'))) errors.push('paths doit être une liste de chaînes.');
  if (metadata.metadata !== undefined && (!metadata.metadata || typeof metadata.metadata !== 'object' || Array.isArray(metadata.metadata) || Object.values(metadata.metadata).some((value) => typeof value !== 'string'))) errors.push('metadata doit être une map de chaînes.');
  if (metadata['allowed-tools'] !== undefined && !(typeof metadata['allowed-tools'] === 'string' || (Array.isArray(metadata['allowed-tools']) && metadata['allowed-tools'].every((x) => typeof x === 'string')))) errors.push('allowed-tools doit être une chaîne ou une liste de chaînes.');
  for (const key of ['disable-model-invocation', 'user-invocable'] as const) if (metadata[key] !== undefined && typeof metadata[key] !== 'boolean') errors.push(`${key} doit être booléen.`);
  return errors;
}

const inside = (root: string, target: string) => { const rel = path.relative(root, target); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
function resourceSegments(relative: string, allowRoot = false): string[] {
  if (!relative && allowRoot) return [];
  const parts = relative.split(/[\\/]/);
  if (!relative || path.isAbsolute(relative) || parts.some((part) => !part || part === '.' || part === '..' || part.includes(':') || part.includes('\0'))) {
    throw new Error('Chemin de ressource invalide.');
  }
  return parts;
}
async function resolveNoSymlinks(root: string, segments: string[]): Promise<string> {
  let current = root;
  for (const segment of segments) {
    current = path.join(current, segment);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new Error('Les liens symboliques ne sont pas autorisés dans les ressources de Skills.');
  }
  const real = await fs.realpath(current);
  if (!inside(root, real)) throw new Error('La ressource sort du dossier du skill.');
  return real;
}
export async function skillsRoot(workspaceDir: string): Promise<string> {
  if (!workspaceDir) throw new Error('Espace de travail non configuré.');
  await fs.mkdir(workspaceDir, { recursive: true });
  const workspace = await fs.realpath(workspaceDir);
  const candidate = path.join(workspace, 'skills');
  await fs.mkdir(candidate, { recursive: true });
  const root = await fs.realpath(candidate);
  if (!inside(workspace, root)) throw new Error('Le dossier skills sort de l’espace de travail.');
  return root;
}
export async function getSkill(workspaceDir: string, name: string): Promise<{ info: SkillInfo; root: string; body: string }> {
  if (!NAME.test(name)) throw new Error('Nom de skill invalide.');
  const root = await skillsRoot(workspaceDir), dir = path.join(root, name);
  const dirStat = await fs.lstat(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new Error('Le dossier du skill doit être un dossier réel, sans lien symbolique.');
  const realDir = await fs.realpath(dir);
  if (!inside(root, realDir) || !(await fs.stat(realDir)).isDirectory()) throw new Error('Skill introuvable.');
  const file = path.join(realDir, 'SKILL.md');
  if ((await fs.lstat(file)).isSymbolicLink()) throw new Error('SKILL.md ne peut pas être un lien symbolique.');
  const realFile = await fs.realpath(file);
  if (!inside(root, realFile)) throw new Error('SKILL.md sort du dossier du skill.');
  const stat = await fs.stat(realFile);
  if (!stat.isFile() || stat.size > MAX_SKILL_FILE) throw new Error('SKILL.md absent ou supérieur à 200 Ko.');
  const parsed = parseSkillFrontmatter(await fs.readFile(realFile, 'utf8'));
  const errors = validateSkill(parsed.metadata, name);
  if (errors.length) throw new Error(errors.join(' '));
  const warnings: string[] = [];
  if (parsed.metadata.context === 'fork' || parsed.metadata.agent || parsed.metadata.hooks) warnings.push('Les hooks et sous-agents Claude Code ne sont pas exécutés par MarionIA.');
  if (parsed.metadata.paths) warnings.push('paths (filtrage par fichiers) est informatif : MarionIA ne filtre pas encore les activations automatiques selon les chemins.');
  if (parsed.metadata['argument-hint']) warnings.push('argument-hint est conservé dans les métadonnées ; aucune autocomplétion dédiée n’est encore proposée.');
  if (parsed.metadata.background) warnings.push('background est une extension Claude Code non prise en charge.');
  return { info: { name, description: parsed.metadata.description, enabled: !(await fs.access(path.join(realDir, '.disabled')).then(() => true).catch(() => false)), directory: name, metadata: parsed.metadata, warnings }, root: realDir, body: parsed.body };
}
export async function listSkills(workspaceDir: string): Promise<SkillInfo[]> {
  if (!workspaceDir) return [];
  const root = await skillsRoot(workspaceDir), entries = await fs.readdir(root, { withFileTypes: true }), out: SkillInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !NAME.test(entry.name)) continue;
    try { out.push((await getSkill(workspaceDir, entry.name)).info); } catch { /* invalid skills are reported by validate endpoint when opened */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
export async function readSkillResource(workspaceDir: string, name: string, relative: string): Promise<string> {
  const { root, info } = await getSkill(workspaceDir, name);
  if (!info.enabled) throw new Error('Ce skill est désactivé.');
  const real = await resolveNoSymlinks(root, resourceSegments(relative));
  const stat = await fs.stat(real);
  if (!stat.isFile() || stat.size > MAX_RESOURCE_FILE) throw new Error('Ressource absente, non textuelle ou supérieure à 200 Ko.');
  const content = await fs.readFile(real);
  if (content.includes(0)) throw new Error('Ressource binaire non prise en charge par la lecture texte.');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(content); }
  catch { throw new Error('La ressource ne contient pas un texte UTF-8 valide.'); }
}
export async function listSkillFiles(workspaceDir: string, name: string, relative = ''): Promise<SkillFileEntry[]> {
  const { root, info } = await getSkill(workspaceDir, name);
  if (!info.enabled) throw new Error('Ce skill est désactivé.');
  const real = await resolveNoSymlinks(root, resourceSegments(relative, true));
  const stat = await fs.stat(real);
  if (!stat.isDirectory()) throw new Error('Le chemin demandé n’est pas un dossier.');
  const entries = await fs.readdir(real, { withFileTypes: true });
  if (entries.length > MAX_RESOURCE_ENTRIES) throw new Error(`Le dossier contient plus de ${MAX_RESOURCE_ENTRIES} entrées ; réduisez le périmètre de la liste.`);
  const rows: SkillFileEntry[] = [];
  for (const entry of entries) {
    if (entry.name === '.disabled') continue;
    const child = path.join(real, entry.name), childStat = await fs.lstat(child);
    if (childStat.isSymbolicLink()) continue;
    const childReal = await fs.realpath(child);
    if (!inside(root, childReal)) continue;
    rows.push({ name: entry.name, path: path.relative(root, childReal).split(path.sep).join('/'), directory: childStat.isDirectory(), size: childStat.isFile() ? childStat.size : 0 });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
export async function writeSkillResource(workspaceDir: string, name: string, relative: string, content: string): Promise<void> {
  const { root, info } = await getSkill(workspaceDir, name);
  if (!info.enabled) throw new Error('Ce skill est désactivé.');
  const segments = resourceSegments(relative);
  if (segments.length === 1 && segments[0] === 'SKILL.md') throw new Error('Modifiez SKILL.md depuis l’éditeur principal du Skill.');
  if (segments.some((part) => part.startsWith('.'))) throw new Error('Les fichiers cachés ne sont pas autorisés.');
  if (Buffer.byteLength(content, 'utf8') > MAX_RESOURCE_FILE || content.includes('\0')) throw new Error('Le fichier doit être du texte UTF-8 de 200 Ko maximum.');
  let parent = root;
  for (const segment of segments.slice(0, -1)) {
    parent = path.join(parent, segment);
    try {
      const st = await fs.lstat(parent);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('Chemin parent invalide ou lien symbolique.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await fs.mkdir(parent, { mode: 0o700 });
    }
  }
  const target = path.join(parent, segments.at(-1)!);
  try {
    const st = await fs.lstat(target);
    if (st.isSymbolicLink() || !st.isFile()) throw new Error('La cible doit être un fichier normal, sans lien symbolique.');
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const temp = path.join(parent, `.write-${crypto.randomUUID()}`);
  try {
    await fs.writeFile(temp, content, { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, target);
  } finally { await fs.rm(temp, { force: true }); }
}
export async function deleteSkillResource(workspaceDir: string, name: string, relative: string): Promise<void> {
  const { root, info } = await getSkill(workspaceDir, name);
  if (!info.enabled) throw new Error('Ce skill est désactivé.');
  const segments = resourceSegments(relative);
  if (segments.length === 1 && (segments[0] === 'SKILL.md' || segments[0] === '.disabled')) throw new Error('Ce fichier interne ne peut pas être supprimé ici.');
  if (segments.some((part) => part.startsWith('.'))) throw new Error('Les fichiers cachés ne sont pas accessibles.');
  const target = await resolveNoSymlinks(root, segments);
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error('Seuls les fichiers peuvent être supprimés.');
  await fs.rm(target);
}
export async function setSkillEnabled(workspaceDir: string, name: string, enabled: boolean): Promise<void> {
  const { root } = await getSkill(workspaceDir, name), marker = path.join(root, '.disabled');
  if (enabled) await fs.rm(marker, { force: true });
  else {
    try { await fs.writeFile(marker, 'disabled\n', { flag: 'wx' }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  }
}

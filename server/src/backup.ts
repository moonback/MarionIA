import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, migrate } from './db.ts';

export type BackupKind = 'auto' | 'manuel' | 'avant-restauration';
export type Backup = { name: string; kind: BackupKind; createdAt: string; size: number };
export type BackupOpts = { dir: string; workspaceDir: string; now: () => Date };

// <UTC timestamp>_<kind>; also the only names restore/delete accept, so no path can escape `dir`.
const NAME = /^(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})-(\d{3})_(auto|manuel|avant-restauration)$/;
export const KEEP_AUTO = 7;
export const AUTO_EVERY_MS = 24 * 3600 * 1000;

const sqlString = (s: string) => `'${s.replaceAll("'", "''")}'`;

function sizeOf(path: string): number {
  if (!statSync(path).isDirectory()) return statSync(path).size;
  return readdirSync(path, { recursive: true }).reduce((n, f) => {
    const s = statSync(join(path, String(f)));
    return n + (s.isFile() ? s.size : 0);
  }, 0);
}

function info(dir: string, name: string): Backup | null {
  const m = NAME.exec(name);
  if (!m || !existsSync(join(dir, name, 'marion.db'))) return null;
  return { name, kind: m[6] as BackupKind, createdAt: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, size: sizeOf(join(dir, name)) };
}

export function listBackups(dir: string): Backup[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((n) => info(dir, n)).filter((b): b is Backup => !!b).sort((a, b) => b.name.localeCompare(a.name));
}

/** Consistent copy of the live database (VACUUM INTO works while Marion runs) and of the workspace. */
export function createBackup(db: DatabaseSync, o: BackupOpts, kind: BackupKind): Backup {
  const name = `${o.now().toISOString().replace('T', '_').replace(/[:.]/g, '-').replace('Z', '')}_${kind}`;
  const target = join(o.dir, name);
  if (existsSync(target)) throw new Error('Une sauvegarde vient déjà d’être créée à cet instant');
  mkdirSync(target, { recursive: true });
  try {
    db.exec(`VACUUM INTO ${sqlString(join(target, 'marion.db'))}`);
    if (existsSync(o.workspaceDir)) cpSync(o.workspaceDir, join(target, 'workspace'), { recursive: true });
  } catch (e) {
    rmSync(target, { recursive: true, force: true }); // no half-written backup in the list
    throw e;
  }
  if (kind === 'auto') listBackups(o.dir).filter((b) => b.kind === 'auto').slice(KEEP_AUTO).forEach((b) => deleteBackup(o.dir, b.name));
  return info(o.dir, name)!;
}

export function deleteBackup(dir: string, name: string): boolean {
  if (!info(dir, name)) return false;
  rmSync(join(dir, name), { recursive: true, force: true });
  return true;
}

/**
 * Replaces every table's rows with the backup's, in one transaction, then the workspace.
 * A safety backup of the current state is taken first; it is returned so the restore can be undone.
 */
export function restoreBackup(db: DatabaseSync, o: BackupOpts, name: string): Backup {
  if (!info(o.dir, name)) throw new Error('Sauvegarde introuvable');
  // Work on a migrated copy so its schema matches this version (older backups gain the newer tables/columns).
  const tmp = mkdtempSync(join(o.dir, '.restore-'));
  const copy = join(tmp, 'marion.db');
  try {
    cpSync(join(o.dir, name, 'marion.db'), copy);
    const src = new DatabaseSync(copy);
    try {
      const { user_version } = src.prepare('PRAGMA user_version').get() as { user_version: number };
      if (user_version > MIGRATIONS.length) throw new Error('Cette sauvegarde vient d’une version plus récente de Marion');
      migrate(src);
    } finally { src.close(); }

    const safety = createBackup(db, o, 'avant-restauration');
    const virtual = (db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'").all() as { name: string }[]).map((r) => r.name);
    const tables = (db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
      .map((r) => r.name).filter((t) => !virtual.some((v) => t === v || t.startsWith(v + '_'))); // FTS indexes are rebuilt by triggers
    db.exec(`ATTACH DATABASE ${sqlString(copy)} AS bk`);
    try {
      db.exec('BEGIN');
      try {
        db.exec('PRAGMA defer_foreign_keys = ON');
        db.exec('DELETE FROM main.messages_fts'); // first: its delete trigger would otherwise scan the index once per message
        for (const t of tables) db.exec(`DELETE FROM main."${t}"`);
        for (const t of tables) {
          const cols = (db.prepare(`PRAGMA main.table_info("${t}")`).all() as { name: string }[]).map((c) => `"${c.name}"`).join(', ');
          db.exec(`INSERT INTO main."${t}" (${cols}) SELECT ${cols} FROM bk."${t}"`);
        }
        db.exec('UPDATE jobs SET running = 0'); // a run in progress when the backup was taken is not running now
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    } finally { db.exec('DETACH DATABASE bk'); }

    for (const e of existsSync(o.workspaceDir) ? readdirSync(o.workspaceDir) : []) rmSync(join(o.workspaceDir, e), { recursive: true, force: true });
    const ws = join(o.dir, name, 'workspace');
    if (existsSync(ws)) cpSync(ws, o.workspaceDir, { recursive: true });
    return safety;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Réinitialisation d'usine : toutes les tables sont vidées (les réglages reviennent aux valeurs par défaut) et le
 * workspace est effacé. Le dossier de connaissances choisi par l'utilisatrice n'est pas touché. Une sauvegarde
 * de l'état actuel est faite d'abord et renvoyée : restaurer cette sauvegarde annule la réinitialisation.
 */
export function factoryReset(db: DatabaseSync, o: BackupOpts): Backup {
  const safety = createBackup(db, o, 'avant-restauration');
  const virtual = (db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'").all() as { name: string }[]).map((r) => r.name);
  const tables = (db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
    .map((r) => r.name).filter((t) => !virtual.some((v) => t === v || t.startsWith(v + '_')));
  db.exec('BEGIN');
  try {
    db.exec('PRAGMA defer_foreign_keys = ON');
    db.exec('DELETE FROM main.messages_fts'); // first: its delete trigger would otherwise scan the index once per message
    for (const t of tables) db.exec(`DELETE FROM main."${t}"`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  for (const e of existsSync(o.workspaceDir) ? readdirSync(o.workspaceDir) : []) rmSync(join(o.workspaceDir, e), { recursive: true, force: true });
  return safety;
}

/** Daily backup: at start-up and every hour, one is made if the latest automatic one is a day old. */
export function startAutoBackup(db: DatabaseSync, o: BackupOpts): () => void {
  const tick = () => {
    try {
      const last = listBackups(o.dir).find((b) => b.kind === 'auto');
      if (!last || o.now().getTime() - Date.parse(last.createdAt) >= AUTO_EVERY_MS) createBackup(db, o, 'auto');
    } catch (e) { console.error('Sauvegarde automatique impossible :', e); }
  };
  tick();
  const t = setInterval(tick, 3600 * 1000);
  t.unref();
  return () => clearInterval(t);
}

import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getSettings } from '../db.ts';
import { createBackup, deleteBackup, factoryReset, listBackups, restoreBackup, type BackupOpts } from '../backup.ts';

export function register(app: FastifyInstance, { db, backupDir, workspaceDir, now, mcp }: AppDeps): void {
  if (!backupDir) return; // tests and tools that build the app without a data folder
  const o: BackupOpts = { dir: backupDir, workspaceDir, now: now ?? (() => new Date()) };
  const message = (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) });

  app.get('/api/backups', async () => listBackups(backupDir));

  app.post('/api/backups', async (_req, reply) => {
    try { return reply.code(201).send(createBackup(db, o, 'manuel')); } catch (e) { return reply.code(500).send(message(e)); }
  });

  app.post('/api/backups/:name/restore', async (req, reply) => {
    const { name } = req.params as { name: string };
    if (!listBackups(backupDir).some((b) => b.name === name)) return reply.code(404).send({ error: 'Sauvegarde introuvable' });
    try {
      const safety = restoreBackup(db, o, name);
      void mcp?.sync(getSettings(db).mcpServers); // the restored settings may list other MCP servers
      return { restored: name, safety };
    } catch (e) { return reply.code(500).send(message(e)); }
  });

  // Réinitialisation d'usine : une sauvegarde de sécurité est faite avant, et renvoyée.
  app.post('/api/factory-reset', async (req, reply) => {
    if ((req.body as { confirm?: unknown } | null)?.confirm !== true) return reply.code(400).send({ error: 'Confirmation requise' });
    try {
      const safety = factoryReset(db, o);
      void mcp?.sync(getSettings(db).mcpServers); // the defaults list no MCP server
      return { reset: true, safety };
    } catch (e) { return reply.code(500).send(message(e)); }
  });

  app.delete('/api/backups/:name', async (req, reply) => {
    const ok = deleteBackup(backupDir, (req.params as { name: string }).name);
    return ok ? reply.code(204).send() : reply.code(404).send({ error: 'Sauvegarde introuvable' });
  });
}

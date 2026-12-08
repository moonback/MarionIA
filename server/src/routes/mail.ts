import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { addMailAccount, ensureMailSchema, listMailAccounts, removeMailAccount, type MailAccountInput, setMailVaultDir } from '../mail.ts';

export function register(app: FastifyInstance, { db, dataDir, workspaceDir }: AppDeps): void {
  ensureMailSchema(db);
  const vaultDir = dataDir ?? workspaceDir;
  setMailVaultDir(vaultDir);
  app.get('/api/mail/accounts', async () => listMailAccounts(db));
  app.post('/api/mail/accounts', async (req, reply) => {
    const b = req.body as Partial<MailAccountInput> | null;
    if (!b || typeof b !== 'object') return reply.code(400).send({ error: 'Paramètres de compte requis.' });
    const input = b as MailAccountInput;
    if (typeof input.email !== 'string' || typeof input.imapHost !== 'string' || typeof input.smtpHost !== 'string'
      || typeof input.username !== 'string' || typeof input.password !== 'string'
      || !Number.isInteger(input.imapPort) || !Number.isInteger(input.smtpPort)
      || typeof input.imapSecure !== 'boolean' || typeof input.smtpSecure !== 'boolean')
      return reply.code(400).send({ error: 'Configuration IMAP/SMTP incomplète.' });
    try { return reply.code(201).send(addMailAccount(db, vaultDir, input)); }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : 'Impossible d’ajouter ce compte.' }); }
  });
  app.delete('/api/mail/accounts/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    return removeMailAccount(db, id) ? reply.code(204).send() : reply.code(404).send({ error: 'Compte introuvable.' });
  });
}

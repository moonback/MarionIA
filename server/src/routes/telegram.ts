import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getSettings, setSettings } from '../db.ts';

const NOT_CONFIGURED = { configured: false, enabled: false, bot: null, state: 'off', error: null, lastUpdateAt: null, chats: [], pairing: null };

export function register(app: FastifyInstance, { db, telegram }: AppDeps): void {
  // Never returns the bot token: only what the settings page shows.
  app.get('/api/telegram', async () => telegram?.status() ?? NOT_CONFIGURED);

  app.post('/api/telegram/pairing', async (_req, reply) => {
    if (!telegram?.api) return reply.code(409).send({ error: 'Telegram n’est pas configuré : ajoute TELEGRAM_BOT_TOKEN dans .env puis redémarre Marion.' });
    if (!getSettings(db).telegramEnabled) return reply.code(409).send({ error: 'Active d’abord Telegram.' });
    const code = telegram.pairing.create();
    const username = telegram.status().bot?.username ?? null;
    return { ...code, botUsername: username, link: username ? `https://t.me/${username}?start=${code.code}` : null };
  });

  app.delete('/api/telegram/pairing', async (_req, reply) => { telegram?.pairing.cancel(); return reply.code(204).send(); });

  const chatId = (raw: string) => (/^-?\d{1,20}$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null);

  app.delete('/api/telegram/chats/:chatId', async (req, reply) => {
    const id = chatId((req.params as { chatId: string }).chatId);
    if (id === null || !telegram?.pairing.revoke(id)) return reply.code(404).send({ error: 'Discussion inconnue' });
    return reply.code(204).send();
  });

  app.patch('/api/telegram/chats/:chatId', async (req, reply) => {
    const id = chatId((req.params as { chatId: string }).chatId);
    const { notify } = (req.body ?? {}) as { notify?: unknown };
    if (typeof notify !== 'boolean') return reply.code(400).send({ error: 'notify doit être un booléen' });
    const chats = getSettings(db).telegramChats;
    if (id === null || !chats.some((c) => c.chatId === id)) return reply.code(404).send({ error: 'Discussion inconnue' });
    return setSettings(db, { telegramChats: chats.map((c) => (c.chatId === id ? { ...c, notify } : c)) }).telegramChats.find((c) => c.chatId === id);
  });
}

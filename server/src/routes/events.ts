import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { listNotifications, markAllRead } from '../tools/notify.ts';

export function register(app: FastifyInstance, { db, bus }: AppDeps): void {
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    raw.write(': ok\n\n');
    const off = bus.subscribe((e) => raw.write(`data: ${JSON.stringify(e)}\n\n`));
    const ping = setInterval(() => raw.write(': ping\n\n'), 25_000);
    const cleanup = () => { off(); clearInterval(ping); }; // idempotent: off() and clearInterval() are safe to repeat
    for (const s of [req.raw, raw]) { s.on('close', cleanup); s.on('error', cleanup); }
  });
  app.get('/api/notifications', async () => listNotifications(db));
  app.post('/api/notifications/read-all', async (_req, reply) => { markAllRead(db); return reply.code(204).send(); });
}

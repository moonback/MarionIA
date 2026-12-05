import type { FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { isLocalOrigin, type AppDeps } from '../app.ts';
import { getConversation } from '../conversations.ts';
import { startLiveSession } from '../live.ts';

export function register(app: FastifyInstance, deps: AppDeps): void {
  app.register(async (scoped) => {
    await scoped.register(websocket, { options: { maxPayload: 1024 * 1024 } });
    scoped.get('/api/live', {
      websocket: true,
      // An upgrade is a GET without CORS: any site open in the browser could otherwise drive Marion's tools and spend the key.
      onRequest: async (req, reply) => {
        if (!isLocalOrigin(req.headers.origin)) return reply.code(403).send({ error: 'Forbidden' });
        const id = (req.query as { conversationId?: string }).conversationId;
        const conv = id ? getConversation(deps.db, id) : null;
        if (!conv || conv.kind !== 'chat') return reply.code(404).send({ error: 'Conversation introuvable' });
      },
    }, (socket, req) => {
      startLiveSession({ ...deps, now: deps.now ?? (() => new Date()), geminiKey: deps.geminiKey ?? '' },
        (req.query as { conversationId: string }).conversationId, socket);
    });
  });
}

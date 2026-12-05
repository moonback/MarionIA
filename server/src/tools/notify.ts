import type { DatabaseSync } from 'node:sqlite';
import type { AppNotification, EventBus } from '../events.ts';
import type { ToolDef } from '../types.ts';

const toNotification = (r: any): AppNotification => ({
  id: Number(r.id), title: r.title, body: r.body, conversationId: r.conversation_id, read: !!r.read, createdAt: r.created_at,
});

export function notify(db: DatabaseSync, bus: EventBus, n: { title: string; body: string; conversationId?: string }): AppNotification {
  const createdAt = new Date().toISOString();
  const r = db.prepare('INSERT INTO notifications (title, body, conversation_id, read, created_at) VALUES (?,?,?,0,?)')
    .run(n.title, n.body, n.conversationId ?? null, createdAt);
  const notification: AppNotification = { id: Number(r.lastInsertRowid), title: n.title, body: n.body, conversationId: n.conversationId ?? null, read: false, createdAt };
  bus.emit({ type: 'notification', notification });
  return notification;
}

export const listNotifications = (db: DatabaseSync, limit = 50): AppNotification[] =>
  db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?').all(limit).map(toNotification);

export const markAllRead = (db: DatabaseSync): void => { db.prepare('UPDATE notifications SET read = 1 WHERE read = 0').run(); };

export const notifyTools: ToolDef[] = [
  {
    name: 'notify', autonomousSafe: true,
    description: "Envoie une notification à l'utilisatrice (cloche dans l'application et notification système).",
    parameters: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } }, required: ['title', 'body'] },
    async run(args, ctx) {
      const title = String(args?.title ?? '').trim();
      const body = String(args?.body ?? '').trim();
      if (!title || !body) throw new Error('title et body sont requis');
      notify(ctx.db, ctx.bus, { title, body, conversationId: ctx.conversationId });
      return 'Notification envoyée.';
    },
  },
];

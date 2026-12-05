import { randomInt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings, setSettings } from '../db.ts';

export const PAIRING_TTL_MS = 10 * 60_000;
export const MAX_TRIES = 5;

export type RedeemResult = 'ok' | 'invalid' | 'expired' | 'locked' | 'none';

/**
 * One-time pairing codes. Kept in memory only: a restart forgets them, which is the safe side.
 * Telegram chats are added to settings.telegramChats only through redeem().
 */
export class Pairing {
  #db: DatabaseSync;
  #now: () => Date;
  #makeCode: () => string;
  #pending: { code: string; expiresAt: number; tries: number } | null = null;

  constructor(o: { db: DatabaseSync; now: () => Date; makeCode?: () => string }) {
    this.#db = o.db;
    this.#now = o.now;
    this.#makeCode = o.makeCode ?? (() => String(randomInt(0, 1_000_000)).padStart(6, '0'));
  }

  /** A new 6-digit code valid for 10 minutes; replaces the previous one. */
  create(): { code: string; expiresAt: string } {
    const expiresAt = this.#now().getTime() + PAIRING_TTL_MS;
    this.#pending = { code: this.#makeCode(), expiresAt, tries: 0 };
    return { code: this.#pending.code, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** Current code, if any (for the settings page). */
  current(): { code: string; expiresAt: string } | null {
    const p = this.#pending;
    if (!p || p.expiresAt <= this.#now().getTime()) return null;
    return { code: p.code, expiresAt: new Date(p.expiresAt).toISOString() };
  }

  cancel(): void { this.#pending = null; }

  redeem(chat: { id: number; name: string }, code: string): RedeemResult {
    const p = this.#pending;
    if (!p) return 'none';
    if (p.expiresAt <= this.#now().getTime()) { this.#pending = null; return 'expired'; }
    const a = Buffer.from(code.trim().padEnd(p.code.length, ' ').slice(0, 64));
    const b = Buffer.from(p.code.padEnd(a.length, ' '));
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      if (++p.tries >= MAX_TRIES) { this.#pending = null; return 'locked'; }
      return 'invalid';
    }
    this.#pending = null;
    const chats = getSettings(this.#db).telegramChats.filter((c) => c.chatId !== chat.id);
    setSettings(this.#db, { telegramChats: [...chats, { chatId: chat.id, name: chat.name.slice(0, 100), pairedAt: this.#now().toISOString(), notify: true }] });
    return 'ok';
  }

  isAllowed(chatId: number): boolean {
    return getSettings(this.#db).telegramChats.some((c) => c.chatId === chatId);
  }

  revoke(chatId: number): boolean {
    const chats = getSettings(this.#db).telegramChats;
    if (!chats.some((c) => c.chatId === chatId)) return false;
    setSettings(this.#db, { telegramChats: chats.filter((c) => c.chatId !== chatId) });
    this.#db.prepare('DELETE FROM telegram_links WHERE chat_id = ?').run(chatId);
    return true;
  }
}

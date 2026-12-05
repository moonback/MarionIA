import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb, getSettings } from '../src/db.ts';
import { Pairing, PAIRING_TTL_MS } from '../src/telegram/pairing.ts';

let db: ReturnType<typeof openDb>;
let t: number;
let pairing: Pairing;
beforeEach(() => {
  db = openDb(':memory:');
  t = Date.parse('2026-12-05T10:00:00Z');
  pairing = new Pairing({ db, now: () => new Date(t), makeCode: () => '123456' });
});
afterEach(() => db.close());
const chat = { id: 42, name: 'Marie' };

test('a valid code pairs the chat once', () => {
  expect(pairing.redeem(chat, '123456')).toBe('none');
  pairing.create();
  expect(pairing.isAllowed(42)).toBe(false);
  expect(pairing.redeem(chat, ' 123456 ')).toBe('ok');
  expect(pairing.isAllowed(42)).toBe(true);
  expect(getSettings(db).telegramChats).toEqual([{ chatId: 42, name: 'Marie', pairedAt: '2026-12-05T10:00:00.000Z', notify: true }]);
  expect(pairing.redeem({ id: 7, name: 'x' }, '123456')).toBe('none'); // single use
  expect(pairing.isAllowed(7)).toBe(false);
});

test('codes expire after 10 minutes', () => {
  pairing.create();
  t += PAIRING_TTL_MS;
  expect(pairing.current()).toBeNull();
  expect(pairing.redeem(chat, '123456')).toBe('expired');
  expect(pairing.isAllowed(42)).toBe(false);
});

test('locks after 5 wrong tries', () => {
  pairing.create();
  for (let i = 0; i < 4; i++) expect(pairing.redeem(chat, '000000')).toBe('invalid');
  expect(pairing.redeem(chat, '000000')).toBe('locked');
  expect(pairing.redeem(chat, '123456')).toBe('none');
  expect(pairing.isAllowed(42)).toBe(false);
});

test('wrong lengths and garbage are just invalid', () => {
  pairing.create();
  for (const c of ['', '1', '1234567', 'x'.repeat(500)]) expect(pairing.redeem(chat, c)).toBe('invalid');
});

test('revoke removes the chat and its conversation link', () => {
  pairing.create();
  pairing.redeem(chat, '123456');
  db.prepare('INSERT INTO telegram_links (chat_id, conversation_id, updated_at) VALUES (42, NULL, ?)').run('x');
  expect(pairing.revoke(42)).toBe(true);
  expect(pairing.isAllowed(42)).toBe(false);
  expect(db.prepare('SELECT count(*) AS n FROM telegram_links').get()).toEqual({ n: 0 });
  expect(pairing.revoke(42)).toBe(false);
});

import { expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TelegramPanel, type TelegramPanelProps } from '../src/components/TelegramSettings.tsx';

const noop = () => {};
const base = { pairing: null, now: Date.parse('2026-12-05T10:00:00Z'), error: null, onPair: noop, onCancelPairing: noop, onNotify: noop, onRemove: noop };
const status = (o: Partial<NonNullable<TelegramPanelProps['status']>> = {}): TelegramPanelProps['status'] => ({
  configured: true, enabled: true, bot: { username: 'marion_bot' }, state: 'running', error: null, lastUpdateAt: '2026-12-05T09:45:00Z', chats: [], pairing: null, ...o,
});
const render = (p: Partial<TelegramPanelProps>) => renderToStaticMarkup(<TelegramPanel {...base} status={status()} {...p} />);

test('explains the setup when no token is configured', () => {
  const html = render({ status: status({ configured: false, enabled: false, bot: null, state: 'off' }) });
  expect(html).toContain('@BotFather');
  expect(html).toContain('TELEGRAM_BOT_TOKEN');
  expect(html).not.toContain('Appairer');
});

test('shows bot account, connection state, last communication and pairing action', () => {
  const html = render({});
  expect(html).toContain('@marion_bot');
  expect(html).toContain('mcp-status ready');
  expect(html).toContain('Dernière communication reçue');
  expect(html).toContain('5 décembre 2026');
  expect(html).toContain('>Appairer un compte Telegram<');
  expect(html).toContain('Aucun compte Telegram associé');
});

test('a pending code is shown with its countdown and link', () => {
  const pairing = { code: '042317', expiresAt: '2026-12-05T10:09:30Z', botUsername: 'marion_bot', link: 'https://t.me/marion_bot?start=042317' };
  const html = render({ pairing });
  expect(html).toContain('/start 042317');
  expect(html).toContain('9 min 30 s');
  expect(html).toContain('href="https://t.me/marion_bot?start=042317"');
  expect(html).not.toContain('Appairer un compte Telegram');
  expect(render({ pairing, now: Date.parse('2026-12-05T10:10:00Z') })).toContain('Appairer un compte Telegram'); // expired
});

test('shows the linked Telegram account ID, pairing date and notification state', () => {
  const html = render({ status: status({ chats: [{ chatId: 123456789, name: 'Marie Dupont', pairedAt: '2026-12-01T08:00:00Z', notify: true }] }) });
  expect(html).toContain('Comptes Telegram associés');
  expect(html).toContain('Marie Dupont');
  expect(html).toContain('123456789');
  expect(html).toContain('1 décembre 2026');
  expect(html).toContain('Notifications');
  expect(html).toContain('Activées');
  expect(html).toContain('aria-label="Retirer Marie Dupont"');
  expect(html).toContain('checked=""');
});

test('shows disabled notifications and announces Telegram errors', () => {
  const html = render({ status: status({ enabled: false, state: 'conflict', error: 'Conflit (409)', chats: [{ chatId: 42, name: 'Marie', pairedAt: '2026-12-01T08:00:00Z', notify: false }] }) });
  expect(html).toContain('Désactivé dans les réglages');
  expect(html).toContain('Désactivées');
  expect(html).toContain('role="alert">Conflit (409)');
  expect(html).toContain('mcp-status error');
});

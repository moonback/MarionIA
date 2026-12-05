import type { ToolDef } from '../types.ts';

/** Set by the Telegram service while the bot runs: sends to the paired chats that receive notifications, returns how many. */
let sender: ((text: string) => Promise<number>) | null = null;
export function setTelegramSender(fn: ((text: string) => Promise<number>) | null): void { sender = fn; }

const MAX_TEXT = 4000;

export const telegramTools: ToolDef[] = [
  {
    name: 'telegram_send', autonomousSafe: true,
    available: () => sender !== null,
    description: "Envoie un message (Markdown) à l'utilisatrice sur Telegram, dans les discussions appairées qui reçoivent les notifications. Utile dans les routines (briefing, rappels) quand elle demande à recevoir quelque chose sur son téléphone.",
    parameters: { type: 'object', properties: { text: { type: 'string', description: 'Le message, 4000 caractères maximum.' } }, required: ['text'] },
    async run(args) {
      const text = String(args?.text ?? '').trim();
      if (!text) throw new Error('text est requis');
      if (text.length > MAX_TEXT) throw new Error(`Message trop long (${MAX_TEXT} caractères maximum)`);
      if (!sender) throw new Error("Telegram n'est pas actif.");
      const n = await sender(text);
      if (!n) throw new Error('Aucune discussion Telegram ne reçoit les notifications (Réglages → Telegram).');
      return `Message envoyé sur Telegram (${n} discussion${n > 1 ? 's' : ''}).`;
    },
  },
];

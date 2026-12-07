import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getSettings, recordUsage } from '../db.ts';
import type { ToolDef } from '../types.ts';
import { resolveInWorkspace } from './files.ts';

const EXTENSIONS: Record<string, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif' };

/** The prompt of a message typed as `image=<prompt>`; null for any other message (or an empty prompt). */
export function imagePromptOf(text: string): string | null {
  const prompt = /^image=([\s\S]*)$/.exec(text.trim())?.[1].trim();
  return prompt ? prompt : null;
}

/** Up to three prompt ideas from the model's reply (a JSON array of strings, possibly inside prose); [] when none is readable. */
export function parseImageSuggestions(reply: string): string[] {
  const m = /\[[\s\S]*\]/.exec(reply);
  if (!m) return [];
  try {
    const list: unknown = JSON.parse(m[0]);
    if (!Array.isArray(list)) return [];
    return [...new Set(list.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter(Boolean))].slice(0, 3);
  } catch { return []; }
}

export const imageTools: ToolDef[] = [
  {
    name: 'generate_image', autonomousSafe: false,
    description: "Crée une image à partir d'une description, avec le modèle de génération d'images choisi dans Réglages. L'image est enregistrée dans images/ de l'espace de travail et affichée dans la conversation.",
    parameters: { type: 'object', properties: { prompt: { type: 'string', description: "Description détaillée de l'image à créer." } }, required: ['prompt'] },
    async run(args, ctx) {
      const model = getSettings(ctx.db).imageModel;
      if (!model) throw new Error("Aucun modèle de génération d'images : choisis-en un dans Réglages.");
      const prompt = String(args?.prompt ?? '').trim();
      if (!prompt) throw new Error('prompt requis');
      if (!ctx.client.generateImage) throw new Error("Le client ne sait pas générer d'images.");
      const { dataUrl, usage } = await ctx.client.generateImage(model, prompt);
      recordUsage(ctx.db, { conversationId: ctx.conversationId, model, ...usage }); // billed even when the file is unusable
      const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl);
      if (!m) throw new Error('Image reçue dans un format inattendu.');
      // The model only gets the path: base64 in the tool result would be truncated and costs tokens.
      const rel = `images/${Date.now()}-${randomUUID().slice(0, 8)}.${EXTENSIONS[m[1]]}`;
      const file = resolveInWorkspace(ctx.workspaceDir, rel);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, Buffer.from(m[2], 'base64'));
      return { path: rel };
    },
  },
];

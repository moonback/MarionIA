/** Détails optionnels saisis avec la description d'une image. */
export type ImageDetails = { description: string; style?: string; colors?: string; mood?: string; format?: string };

/** Un seul prompt pour le modèle : la description, suivie des détails remplis (les champs vides sont ignorés). */
export function buildImagePrompt({ description, style, colors, mood, format }: ImageDetails): string {
  const parts = [
    style?.trim() && `style : ${style.trim()}`,
    colors?.trim() && `couleurs : ${colors.trim()}`,
    mood?.trim() && `ambiance : ${mood.trim()}`,
    format?.trim() && `format ${format.trim()}`,
  ].filter(Boolean);
  return [description.trim(), ...parts].join(', ');
}

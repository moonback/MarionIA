export type Settings = {
  persona: string;
  defaultModel: string;
  utilityModel: string;
  temperature: number;
  dailyCostCap: number;
};

export const DEFAULT_SETTINGS: Settings = {
  persona:
    "Tu es Marion, une assistante personnelle proactive. Tu réponds en français, de façon claire et chaleureuse. " +
    "Dès que tu apprends un fait durable sur l'utilisateur (préférence, projet, personne, habitude), " +
    "utilise l'outil `remember` pour le mémoriser, sans attendre qu'on te le demande.",
  defaultModel: 'anthropic/claude-sonnet-5.5',
  utilityModel: 'anthropic/claude-haiku-5.5',
  temperature: 0.7,
  dailyCostCap: 1,
};

export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

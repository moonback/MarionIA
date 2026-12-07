import type { PersonaInput } from './api.ts';

export async function generatePersona(prompt: string): Promise<PersonaInput> {
  const response = await fetch('/api/personas/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });
  const result = await response.json() as PersonaInput & { error?: string };
  if (!response.ok) throw new Error(result.error || 'La génération du persona a échoué.');
  return result;
}

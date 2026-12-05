export function parseCap(raw: string): { value: number } | { error: string } {
  const v = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(v)) return { error: 'Saisissez un nombre' };
  if (v < 0) return { error: 'Le plafond doit être ≥ 0' };
  return { value: v };
}

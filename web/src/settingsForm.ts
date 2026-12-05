import type { McpServerConfig } from '../../server/src/types.ts';

export function parseCap(raw: string): { value: number } | { error: string } {
  const v = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(v)) return { error: 'Saisissez un nombre' };
  if (v < 0) return { error: 'Le plafond doit être ≥ 0' };
  return { value: v };
}

/** Argument and variable lines are edited as text: drop blank lines and surrounding spaces before saving. */
export function cleanMcp(servers: McpServerConfig[]): McpServerConfig[] {
  const lines = (l: string[]) => l.map((x) => x.trim()).filter(Boolean);
  return servers.map((s) => ({ ...s, name: s.name.trim(), command: s.command.trim(), args: lines(s.args), env: lines(s.env) }));
}

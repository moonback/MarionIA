import type { Schedule } from '../../server/src/types.ts';

const p2 = (n: number) => String(n).padStart(2, '0');
export const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

export function scheduleLabel(s: Schedule): string {
  if (s.type === 'daily') return `Chaque jour à ${s.time}`;
  if (s.type === 'weekly') return `Chaque ${DAYS[s.day] ?? '?'} à ${s.time}`;
  if (s.type === 'interval') return s.minutes % 60 === 0 ? `Toutes les ${s.minutes / 60} h` : `Toutes les ${s.minutes} min`;
  const d = new Date(s.at);
  if (!s.at || Number.isNaN(d.getTime())) return 'Dès que possible';
  return `Une fois, le ${p2(d.getDate())}/${p2(d.getMonth() + 1)} à ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

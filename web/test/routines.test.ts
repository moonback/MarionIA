import { expect, test } from 'vitest';
import { ROUTINES } from '../src/pages/Jobs.tsx';
import { parseSchedule } from '../../server/src/tools/jobs.ts';

test('every ready-made routine has a schedule the server accepts', () => {
  expect(ROUTINES.map((r) => r.name)).toEqual(['Briefing du matin', 'Revue de la semaine', 'Rappel de tâches']);
  for (const r of ROUTINES) expect(parseSchedule(r.schedule), r.name).toEqual(r.schedule);
});

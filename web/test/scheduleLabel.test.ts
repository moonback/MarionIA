import { expect, test } from 'vitest';
import { scheduleLabel } from '../src/scheduleLabel.ts';

test('scheduleLabel', () => {
  expect(scheduleLabel({ type: 'interval', minutes: 120 })).toBe('Toutes les 2 h');
  expect(scheduleLabel({ type: 'interval', minutes: 30 })).toBe('Toutes les 30 min');
  expect(scheduleLabel({ type: 'daily', time: '09:00' })).toBe('Chaque jour à 09:00');
  expect(scheduleLabel({ type: 'weekly', day: 0, time: '18:00' })).toBe('Chaque dimanche à 18:00');
  expect(scheduleLabel({ type: 'once', at: new Date('2026-12-04T10:00:00').toISOString() })).toBe('Une fois, le 04/12 à 10:00');
  expect(scheduleLabel({ type: 'once', at: '' })).toBe('Dès que possible');
});

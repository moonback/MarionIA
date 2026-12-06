import { expect, test } from 'vitest';
import { LABEL_KEYS } from '../../server/src/types.ts';
import { LABELS, labelInfo } from '../src/labels.ts';

test('every label the server accepts has a name and a colour in the web app', () => {
  expect(LABELS.map((l) => l.key)).toEqual([...LABEL_KEYS]);
  for (const l of LABELS) expect(labelInfo(l.key)).toMatchObject({ name: l.name, color: expect.stringMatching(/^#[0-9a-f]{6}$/) });
});

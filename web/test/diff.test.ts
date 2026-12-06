import { expect, test } from 'vitest';
import { diffLines, normalizeEol } from '../src/diff.ts';

const changed = (before: string, after: string) => diffLines(before, after)!.filter((l) => l.type !== 'same');

test('a CRLF file compared with its LF edit shows only the real change', () => {
  expect(changed(normalizeEol('a\r\nb\r\nc'), 'a\nB\nc')).toEqual([
    { type: 'del', text: 'b' },
    { type: 'add', text: 'B' },
  ]);
});

test('identical texts have no change', () => {
  expect(changed('a\nb', 'a\nb')).toEqual([]);
});

test('a replaced line shows as one deletion and one addition, in order', () => {
  expect(changed('a\nb\nc', 'a\nB\nc')).toEqual([
    { type: 'del', text: 'b' },
    { type: 'add', text: 'B' },
  ]);
});

test('inserted and removed lines in the middle of a long file', () => {
  const before = ['1', '2', '3', '4', '5', '6'].join('\n');
  const after = ['1', '2', 'nouveau', '3', '5', '6', 'fin'].join('\n');
  expect(changed(before, after)).toEqual([
    { type: 'add', text: 'nouveau' },
    { type: 'del', text: '4' },
    { type: 'add', text: 'fin' },
  ]);
});

test('the diff keeps every line of both texts, in order', () => {
  const before = 'x\nhello\ny\nz', after = 'hello\nw\ny\nz\nq';
  const lines = diffLines(before, after)!;
  expect(lines.filter((l) => l.type !== 'add').map((l) => l.text)).toEqual(before.split('\n'));
  expect(lines.filter((l) => l.type !== 'del').map((l) => l.text)).toEqual(after.split('\n'));
});

test('a change too large for the line table gives null', () => {
  const big = Array.from({ length: 3000 }, (_, i) => `ligne ${i}`).join('\n');
  const other = Array.from({ length: 3000 }, (_, i) => `autre ${i}`).join('\n');
  expect(diffLines(big, other)).toBeNull();
});

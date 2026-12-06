export type DiffLine = { type: 'same' | 'add' | 'del'; text: string };

/** Line endings as a textarea reports them (LF), so a CRLF file compares equal to its LF edit. */
export const normalizeEol = (text: string) => text.replace(/\r\n/g, '\n');

// Above this many cells the LCS table gets too big for the page; the editor then shows no line diff.
const MAX_CELLS = 4_000_000;

/**
 * Line diff from `before` to `after`. Common lines at the start and end are skipped first, so the
 * longest-common-subsequence table only covers the part that changed. Null when that part is too big.
 */
export function diffLines(before: string, after: string): DiffLine[] | null {
  const a = before.split('\n'), b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

  const x = a.slice(start, endA), y = b.slice(start, endB);
  const n = x.length, m = y.length;
  if (n * m > MAX_CELLS) return null;
  // lcs[i][j]: length of the longest common subsequence of x[i..] and y[j..].
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);

  const out: DiffLine[] = a.slice(0, start).map((text) => ({ type: 'same', text }));
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { out.push({ type: 'same', text: x[i] }); i++; j++; }
    else if (i < n && (j === m || lcs[i + 1][j] >= lcs[i][j + 1])) { out.push({ type: 'del', text: x[i] }); i++; }
    else { out.push({ type: 'add', text: y[j] }); j++; }
  }
  for (const text of a.slice(endA)) out.push({ type: 'same', text });
  return out;
}

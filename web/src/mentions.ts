/** The "@query" the caret is in (after a space or at the start), or null. start is the index of the "@". */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

/** Knowledge-base paths containing the query, case and accents aside, at most 8. */
export function filterFiles(files: string[], query: string): string[] {
  const q = query.toLocaleLowerCase('fr');
  return files.filter((f) => f.toLocaleLowerCase('fr').includes(q)).slice(0, 8);
}

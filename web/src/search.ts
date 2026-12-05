/** Splits a server snippet (matches wrapped in \u0002…\u0003) into plain and highlighted runs. */
export function snippetParts(snippet: string): { text: string; hit: boolean }[] {
  return snippet.split(/(\u0002[^\u0003]*\u0003)/).filter(Boolean).map((s) =>
    s.startsWith('\u0002') ? { text: s.slice(1, -1), hit: true } : { text: s.replace(/[\u0002\u0003]/g, ''), hit: false });
}

import type { UiMessage } from './chatState.ts';
import { parseFileBlock } from './files.ts';

/** Plain text of a message: text parts joined, images and documents reduced to a marker. */
export function messageText(m: Pick<UiMessage, 'content'>): string {
  if (typeof m.content === 'string') return m.content;
  return m.content.map((p) => {
    if (p.type !== 'text') return '[image jointe]';
    const doc = parseFileBlock(p.text);
    return doc === null ? p.text : `[fichier joint : ${doc}]`;
  }).join('\n');
}

export function toMarkdown(title: string, messages: UiMessage[]): string {
  const blocks = messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => [m.role === 'user' ? 'Vous' : 'Marion', messageText(m).trim()] as const)
    .filter(([, t]) => t)
    .map(([who, t]) => `## ${who}\n\n${t}`);
  return `# ${title}\n\n${blocks.join('\n\n')}\n`;
}

/** A name Windows accepts: no reserved characters, never empty. */
export const fileName = (title: string) => title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim().slice(0, 80) || 'conversation';

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

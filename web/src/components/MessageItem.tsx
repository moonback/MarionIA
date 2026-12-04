import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { UiMessage } from '../chatState.ts';
import { ToolCard } from './ToolCard.tsx';

// Remote images from model output are an exfiltration vector: show alt text instead.
const MD: Components = {
  img: ({ alt }) => <span>{alt ? `[image : ${alt}]` : '[image]'}</span>,
  a: ({ node: _n, ...p }) => <a {...p} target="_blank" rel="noreferrer" />,
};

export function MessageItem({ m }: { m: UiMessage }) {
  const text = typeof m.content === 'string' ? m.content : m.content.map((p) => (p.type === 'text' ? p.text : '[image]')).join('\n');
  return (
    <article className={'msg ' + m.role}>
      {m.toolRuns?.map((t) => <ToolCard key={t.id} run={t} />)}
      {m.role === 'user'
        ? <div className="bubble">{text}</div>
        : (text || m.pending) && <div className={'prose' + (m.pending ? ' streaming' : '')}><Markdown remarkPlugins={[remarkGfm]} components={MD}>{text}</Markdown></div>}
    </article>
  );
}

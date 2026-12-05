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
  const parts = typeof m.content === 'string' ? [] : m.content;
  const text = typeof m.content === 'string' ? m.content : parts.map((p) => (p.type === 'text' ? p.text : '')).filter(Boolean).join('\n');
  // Only the user's own inline images are rendered; never remote URLs.
  const images = m.role === 'user' ? parts.flatMap((p) => (p.type === 'image_url' && p.image_url?.url?.startsWith?.('data:image/') ? [p.image_url.url] : [])) : [];
  return (
    <article className={'msg ' + m.role}>
      {m.toolRuns?.map((t) => <ToolCard key={t.id} run={t} />)}
      {m.role === 'user'
        ? <div className="bubble">{images.map((u, i) => <img key={i} className="attached" src={u} alt={`Image jointe ${i + 1}`} />)}{text}</div>
        : (text || m.pending) && <div className={'prose' + (m.pending ? ' streaming' : '')}><Markdown remarkPlugins={[remarkGfm]} components={MD}>{text}</Markdown></div>}
    </article>
  );
}

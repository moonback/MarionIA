import { isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { planOf, type UiMessage } from '../chatState.ts';
import { JobLine, jobChange, TaskLine, taskChange, ToolCard } from './ToolCard.tsx';
import { parseFileBlock } from '../files.ts';
import { IconBranch, IconCheck, IconCopy, IconEdit, IconFile, Logo } from './Icons.tsx';
import { MessageRewrite } from './MessageRewrite.tsx';
import type { RewriteAction } from '../../../server/src/variants.ts';

export function CopyButton({ get, label = 'Copier' }: { get(): string; label?: string }) {
  const [status, setStatus] = useState<'idle' | 'done' | 'error'>('idle');
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (reset.current) clearTimeout(reset.current); }, []);
  const copy = async () => {
    if (!navigator.clipboard?.writeText) { setStatus('error'); return; }
    try {
      await navigator.clipboard.writeText(get());
      setStatus('done');
    } catch { setStatus('error'); }
    if (reset.current) clearTimeout(reset.current);
    reset.current = setTimeout(() => { setStatus('idle'); reset.current = null; }, 2200);
  };
  return <button type="button" className={'copy-btn' + (status === 'done' ? ' copied' : '')} onClick={() => void copy()} aria-live="polite">
    <span className="copy-icon" aria-hidden>{status === 'done' ? <IconCheck size={15} /> : <IconCopy size={15} />}</span>
    <span>{status === 'done' ? 'Copié' : status === 'error' ? 'Copie impossible' : label}</span>
  </button>;
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null);
  const cls = isValidElement<{ className?: string }>(children) ? children.props.className ?? '' : '';
  const lang = /language-([\w+#-]+)/.exec(cls)?.[1] ?? 'texte';
  return (
    <div className="code-block">
      <div className="code-head"><span>{lang}</span><CopyButton get={() => pre.current?.textContent ?? ''} /></div>
      <pre ref={pre}>{children}</pre>
    </div>
  );
}

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };
/** Source references [1], [2]… in prose become citation links, rendered as chips below. Code and links are left alone. */
export function remarkCitations() {
  const walk = (node: MdNode) => {
    if (!node.children || node.type === 'link') return;
    node.children = node.children.flatMap((c): MdNode[] => {
      if (c.type !== 'text') { walk(c); return [c]; }
      const parts = (c.value ?? '').split(/\[(\d{1,2})\]/);
      return parts.length === 1 ? [c] : parts.flatMap((p, i): MdNode[] => i % 2
        ? [{ type: 'link', url: `#source-${p}`, children: [{ type: 'text', value: p }] }]
        : p ? [{ type: 'text', value: p }] : []);
    });
  };
  return walk;
}

// Remote images from model output are an exfiltration vector: show alt text instead.
const MD: Components = {
  img: ({ alt }) => <span>{alt ? `[image : ${alt}]` : '[image]'}</span>,
  a: ({ node: _n, href, children, ...p }) => href?.startsWith('#source-')
    ? <sup className="cite" title={`Source ${href.slice(8)}`}>{children}</sup>
    : <a href={href} {...p} target="_blank" rel="noreferrer">{children}</a>,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
};

function EditBox({ initial, onSave, onCancel }: { initial: string; onSave(text: string): void; onCancel(): void }) {
  const [draft, setDraft] = useState(initial);
  const save = () => { if (draft.trim()) onSave(draft.trim()); };
  return (
    <form className="edit-box" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <textarea autoFocus value={draft} aria-label="Modifier le message" onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.setSelectionRange(draft.length, draft.length)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); save(); }
        }} />
      <p className="edit-hint">Les messages suivants seront remplacés par la nouvelle réponse.</p>
      <div className="edit-actions">
        <button type="button" className="copy-btn" onClick={onCancel}>Annuler</button>
        <button type="submit" className="primary" disabled={!draft.trim()}>Envoyer</button>
      </div>
    </form>
  );
}

function BranchButton({ onBranch }: { onBranch(): void }) {
  return <button type="button" className="copy-btn" title="Créer une nouvelle conversation à partir de ce message" onClick={onBranch}>
    <span className="copy-icon" aria-hidden><IconBranch size={15} /></span><span>Brancher</span>
  </button>;
}

export function MessageItem({ m, onEdit, onDecide, onBranch, onOpenBrowser, onRewrite }: { m: UiMessage; onEdit?(text: string): void; onDecide?(callId: string, approved: boolean): Promise<unknown>; onBranch?(): void; onOpenBrowser?(tab: { id: string; url: string; title: string }): void; onRewrite?(text: string, action: RewriteAction): Promise<string> }) {
  const [editing, setEditing] = useState(false);
  const parts = typeof m.content === 'string' ? [] : m.content;
  const text = typeof m.content === 'string' ? m.content : parts.map((p) => (p.type === 'text' && !parseFileBlock(p.text) ? p.text : '')).filter(Boolean).join('\n');
  const docs = parts.flatMap((p) => (p.type === 'text' ? parseFileBlock(p.text) ?? [] : []));
  // Only the user's own inline images are rendered; never remote URLs.
  const images = m.role === 'user' ? parts.flatMap((p) => (p.type === 'image_url' && p.image_url?.url?.startsWith?.('data:image/') ? [p.image_url.url] : [])) : [];
  if (editing && onEdit) {
    return <article className="msg user editing"><EditBox initial={text} onCancel={() => setEditing(false)} onSave={(t) => { setEditing(false); onEdit(t); }} /></article>;
  }
  return (
    <article className={'msg ' + m.role + (m.pending ? ' pending' : '')}>
      {m.role === 'assistant' && <div className="msg-avatar" aria-hidden><Logo size={26} /></div>}
      <div className="msg-body">
      {m.toolRuns?.map((t) => {
        const steps = planOf(t); // the plan itself is shown above the composer: here, one line per update
        if (steps) return <div key={t.id} className="plan-line">Plan mis à jour · {steps.filter((s) => s.status === 'done').length}/{steps.length}</div>;
        const task = taskChange(t); // a task Marion added, changed or completed: one readable line instead of the raw tool card
        if (task) return <TaskLine key={t.id} change={task} />;
        const job = jobChange(t); // same for a scheduled run Marion created or cancelled
        return job ? <JobLine key={t.id} change={job} /> : <ToolCard key={t.id} run={t} onDecide={onDecide && ((ok) => onDecide(t.id, ok))} onOpenBrowser={onOpenBrowser} />;
      })}
      {m.role === 'user'
        ? <div className="bubble-wrap">
            {docs.length > 0 && <div className="bubble-files">{docs.map((d, i) => <span key={i} className="file-chip"><span className="file-icon" aria-hidden><IconFile size={15} /></span><span className="file-name">{d}</span></span>)}</div>}
            {(text || images.length > 0) && <div className="bubble">{images.map((u, i) => <img key={i} className="attached" src={u} alt={`Image jointe ${i + 1}`} />)}{text}</div>}
            {(onEdit || onBranch) && <div className="msg-actions"><CopyButton get={() => text} />{onEdit && <button type="button" className="copy-btn" onClick={() => setEditing(true)}><span className="copy-icon" aria-hidden><IconEdit size={15} /></span><span>Modifier</span></button>}{onBranch && <BranchButton onBranch={onBranch} />}</div>}{onRewrite && <MessageRewrite text={text} onRewrite={onRewrite} />}
          </div>
        : (text || m.pending) && <div className={'prose' + (m.pending ? ' streaming' : '') + (m.pending && !text ? ' thinking' : '')}><Markdown remarkPlugins={[remarkGfm, remarkCitations]} rehypePlugins={[rehypeHighlight]} components={MD}>{text}</Markdown></div>}
      {m.role === 'assistant' && text && !m.pending && <><div className="msg-actions"><CopyButton get={() => text} />{onBranch && <BranchButton onBranch={onBranch} />}</div>{onRewrite && <MessageRewrite text={text} onRewrite={onRewrite} />}</>}
      </div>
    </article>
  );
}

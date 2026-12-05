import { useState } from 'react';
import type { Conversation } from '../../../server/src/types.ts';
import { useTheme, type Theme } from '../hooks/useTheme.ts';

const THEME_LABEL: Record<Theme, string> = { auto: 'Auto', light: 'Clair', dark: 'Sombre' };
const NEXT_THEME: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };

export type Page = 'chat' | 'memory' | 'tasks' | 'jobs' | 'usage' | 'settings';

const LINKS: [Page, string][] = [['memory', 'Mémoire'], ['tasks', 'Tâches'], ['jobs', 'Planifiées'], ['usage', 'Consommation'], ['settings', 'Réglages']];

type Props = {
  convs: Conversation[]; jobConvs: Conversation[]; activeId: string | null; page: Page;
  onNew(): void; onGoal(prompt: string): void; onSelect(id: string): void; onPage(p: Page): void;
  onRename(id: string, title: string): void; onDelete(id: string): void;
};

export function Sidebar({ convs, jobConvs, activeId, page, onNew, onGoal, onSelect, onPage, onRename, onDelete }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [theme, setTheme] = useTheme();

  return (
    <aside className="sidebar">
      <div className="brand">Marion</div>
      <button className="new-btn" onClick={onNew}>+ Nouvelle conversation</button>
      <nav className="conv-list" aria-label="Conversations">
        {convs.map((c) => (
          <div key={c.id} className={'conv' + (c.id === activeId && page === 'chat' ? ' active' : '')}>
            {editing === c.id ? (
              <input
                className="conv-edit" autoFocus defaultValue={c.title ?? ''} aria-label="Renommer la conversation"
                onBlur={(e) => { const t = e.target.value.trim(); setEditing(null); if (t && t !== c.title) onRename(c.id, t); }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(null); }}
              />
            ) : (
              <button className="conv-title" onClick={() => onSelect(c.id)} onDoubleClick={() => setEditing(c.id)} title="Double-clic pour renommer">
                {c.title ?? 'Nouvelle conversation'}
              </button>
            )}
            <button className="icon-btn conv-del" aria-label="Supprimer la conversation"
              onClick={() => { if (confirm(`Supprimer « ${c.title ?? 'Nouvelle conversation'} » ?`)) onDelete(c.id); }}>×</button>
          </div>
        ))}
      </nav>
      <button className="new-btn" onClick={() => { const g = prompt('Objectif pour Marion :')?.trim(); if (g) onGoal(g); }}>🎯 Objectif</button>
      {jobConvs.length > 0 && (
        <nav className="conv-list" aria-label="Exécutions autonomes">
          <small className="muted">Exécutions autonomes</small>
          {jobConvs.map((c) => (
            <div key={c.id} className={'conv' + (c.id === activeId && page === 'chat' ? ' active' : '')}>
              <button className="conv-title" onClick={() => onSelect(c.id)}>{c.title ?? 'Exécution'}</button>
            </div>
          ))}
        </nav>
      )}
      <nav className="page-links" aria-label="Pages">
        {LINKS.map(([p, label]) => (
          <button key={p} className={p === page ? 'active' : ''} onClick={() => onPage(p)}>{label}</button>
        ))}
        <button onClick={() => setTheme(NEXT_THEME[theme])} aria-label={`Thème : ${THEME_LABEL[theme]}. Cliquer pour changer`}>
          {theme === 'light' ? '☀' : theme === 'dark' ? '☾' : '◐'} Thème : {THEME_LABEL[theme]}
        </button>
      </nav>
    </aside>
  );
}

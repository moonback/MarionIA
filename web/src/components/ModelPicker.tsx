import { useEffect, useMemo, useRef, useState } from 'react';
import type { ModelInfo } from '../../../server/src/types.ts';
import { listModels } from '../api.ts';

const price = (n: number) => `$${n < 1 ? n.toFixed(2) : n.toFixed(1)}`;

export function ModelPicker({ value, onChange, disabled, onModels }: { value: string; onChange(id: string): void; disabled?: boolean; onModels?(m: ModelInfo[]): void }) {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { listModels().then((m) => { setModels(m); onModels?.(m); }).catch(() => {}); }, []);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return models.filter((m) => m.id.toLowerCase().includes(s) || m.name.toLowerCase().includes(s)).slice(0, 80);
  }, [models, q]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  const close = (restoreFocus = true) => {
    setOpen(false); setQ(''); setActive(0);
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };
  const choose = (id: string) => { onChange(id); close(); };

  return (
    <div className="picker" ref={rootRef}>
      <button ref={triggerRef} type="button" className="picker-btn" disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? "model-picker-list" : undefined}
        onClick={() => { if (open) close(false); else { setOpen(true); setQ(''); setActive(0); } }}>{value}</button>
      {open && (
        <div className="picker-pop" onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); close(); }
          else if (e.key === 'ArrowDown' && shown.length) { e.preventDefault(); setActive((i) => Math.min(i + 1, shown.length - 1)); }
          else if (e.key === 'ArrowUp' && shown.length) { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === 'Enter' && shown[active]) { e.preventDefault(); choose(shown[active].id); }
        }}>
          <input ref={searchRef} autoFocus aria-label="Rechercher un modèle" placeholder="Rechercher un modèle"
            value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }}
            role="combobox" aria-expanded="true" aria-controls="model-picker-list" aria-activedescendant={shown[active] ? `model-option-${active}` : undefined} />
          <ul id="model-picker-list" role="listbox" aria-label="Modèles disponibles">
            {shown.map((m, i) => (
              <li key={m.id} id={`model-option-${i}`} role="option" aria-selected={m.id === value} className={i === active ? 'active' : undefined}>
                <button type="button" tabIndex={-1} onMouseEnter={() => setActive(i)} onClick={() => choose(m.id)}>
                  <span className="m-name">{m.name}</span>
                  <span className="m-price">{price(m.promptPrice)} / {price(m.completionPrice)} par M tokens</span>
                </button>
              </li>
            ))}
            {!shown.length && <li className="m-none" role="presentation">Aucun modèle correspondant</li>}
          </ul>
          <div className="picker-hint"><kbd>↑</kbd><kbd>↓</kbd> naviguer <kbd>Entrée</kbd> sélectionner <kbd>Échap</kbd> fermer</div>
        </div>
      )}
    </div>
  );
}

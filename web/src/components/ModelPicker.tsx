import { useEffect, useMemo, useRef, useState } from 'react';
import type { ModelInfo } from '../../../server/src/types.ts';
import { listModels } from '../api.ts';

const price = (n: number) => `$${n < 1 ? n.toFixed(2) : n.toFixed(1)}`;

export function ModelPicker({ value, onChange, disabled, onModels }: { value: string; onChange(id: string): void; disabled?: boolean; onModels?(m: ModelInfo[]): void }) {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { listModels().then((m) => { setModels(m); onModels?.(m); }).catch(() => {}); }, []);
  const shown = useMemo(() => {
    const s = q.toLowerCase();
    return models.filter((m) => m.id.toLowerCase().includes(s) || m.name.toLowerCase().includes(s)).slice(0, 80);
  }, [models, q]);

  return (
    <div className="picker">
      <button ref={triggerRef} type="button" className="picker-btn" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? "model-picker-list" : undefined} onClick={() => { setOpen(!open); setQ(''); }}>{value}</button>
      {open && (
        <div className="picker-pop" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); triggerRef.current?.focus(); } }}>
          <input autoFocus aria-label="Rechercher un modèle" placeholder="Rechercher un modèle" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul id="model-picker-list" role="listbox" aria-label="Modèles disponibles">
            {shown.map((m) => (
              <li key={m.id} role="option" aria-selected={m.id === value}>
                <button type="button" onClick={() => { onChange(m.id); setOpen(false); setQ(''); triggerRef.current?.focus(); }}>
                  <span className="m-name">{m.name}</span>
                  <span className="m-price">{price(m.promptPrice)} / {price(m.completionPrice)} par M tokens</span>
                </button>
              </li>
            ))}
            {!shown.length && <li className="m-none">Aucun modèle</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Memory } from '../../../server/src/tools/memory.ts';
import type { Persona } from '../../../server/src/personas.ts';
import * as api from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';

const SHARED = 'shared';

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function MemoryPage() {
  const [items, setItems] = useState<Memory[]>([]);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState('all');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [target, setTarget] = useState(SHARED);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Memory | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyIds, setBusyIds] = useState<number[]>([]);
  const [deleting, setDeleting] = useState(false);

  const personaName = (id: number | null) => id === null ? 'Partagée' : personas.find((p) => p.id === id)?.name ?? `Persona ${id}`;
  const toScope = (value: string) => value === SHARED ? null : Number(value);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await api.listMemories(q, scope));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [q, scope]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api.listPersonas().then(setPersonas).catch(() => setPersonas([])); }, []);

  const sharedCount = useMemo(() => items.filter((item) => item.personaId === null).length, [items]);
  const privateCount = items.length - sharedCount;

  const add = async () => {
    if (!content.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await api.addMemory(content.trim(), tags.trim(), toScope(target));
      setContent('');
      setTags('');
      setCreateOpen(false);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const move = async (memory: Memory, value: string) => {
    setBusyIds((ids) => [...ids, memory.id]);
    setError(null);
    try {
      await api.setMemoryPersona(memory.id, toScope(value));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyIds((ids) => ids.filter((id) => id !== memory.id));
    }
  };

  const remove = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteMemory(deleteTarget.id);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="memory-page memories-page memory-workspace">
      <section className="memory-intro">
        <div className="memory-intro-copy">
          <span className="memory-kicker">CENTRE DE CONNAISSANCES</span>
          <h2>La mémoire de Marion</h2>
          <p>Retrouvez les informations utiles conservées au fil des conversations et choisissez ce que chaque persona peut retenir.</p>
        </div>
        <button type="button" className="primary memory-add-button" onClick={() => { setContent(''); setTags(''); setTarget(SHARED); setError(null); setCreateOpen(true); }}>
          <span aria-hidden="true">＋</span> Ajouter un souvenir
        </button>
      </section>

      <section className="memory-metrics" aria-label="Résumé de la mémoire">
        <div className="memory-metric"><span className="memory-metric-icon" aria-hidden="true">▤</span><div><strong>{loading ? '—' : items.length}</strong><span>Souvenirs affichés</span></div></div>
        <div className="memory-metric"><span className="memory-metric-icon shared" aria-hidden="true">◎</span><div><strong>{loading ? '—' : sharedCount}</strong><span>Partagés</span></div></div>
        <div className="memory-metric"><span className="memory-metric-icon private" aria-hidden="true">◈</span><div><strong>{loading ? '—' : privateCount}</strong><span>Liés à une persona</span></div></div>
      </section>

      {error && <div className="banner memory-error" role="alert"><span>{error}</span><button type="button" className="icon-btn" aria-label="Fermer le message" onClick={() => setError(null)}>×</button></div>}

      <section className="memory-library">
        <div className="memory-library-heading">
          <div><h3>Bibliothèque</h3><p>Filtrez, recherchez et gérez les souvenirs enregistrés.</p></div>
          <label className="memory-scope">Portée
            <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Filtrer par portée">
              <option value="all">Toutes les mémoires</option>
              <option value={SHARED}>Souvenirs partagés</option>
              {personas.map((persona) => <option key={persona.id} value={String(persona.id)}>Persona : {persona.name}</option>)}
            </select>
          </label>
        </div>

        <div className="memory-search-row">
          <div className="memory-search-wrap">
            <input className="memory-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un souvenir, un mot-clé…" aria-label="Rechercher dans la mémoire" />
            {q && <button type="button" className="memory-clear-search" aria-label="Effacer la recherche" onClick={() => setQ('')}>×</button>}
          </div>
          <span className="memory-result-count">{loading ? 'Chargement…' : `${items.length} résultat${items.length === 1 ? '' : 's'}`}</span>
        </div>

        {loading ? (
          <div className="memory-loading" role="status"><span className="spinner" /> Chargement de la mémoire…</div>
        ) : items.length === 0 ? (
          <div className="memory-empty">
            <span className="memory-empty-icon" aria-hidden="true">✧</span>
            <h3>{q ? 'Aucun résultat' : 'Votre mémoire commence ici'}</h3>
            <p>{q ? 'Aucun souvenir ne correspond à cette recherche. Essayez un autre terme.' : 'Ajoutez une préférence, un détail de projet ou une information que Marion devra garder en tête.'}</p>
            {q ? <button type="button" className="secondary" onClick={() => setQ('')}>Effacer la recherche</button> : <button type="button" className="primary" onClick={() => setCreateOpen(true)}>＋ Ajouter le premier souvenir</button>}
          </div>
        ) : (
          <ul className="memory-library-list">
            {items.map((memory) => {
              const busy = busyIds.includes(memory.id);
              return (
                <li className="memory-entry" key={memory.id}>
                  <div className="memory-entry-mark" aria-hidden="true">{memory.personaId === null ? '◎' : '◈'}</div>
                  <div className="memory-entry-content">
                    <p>{memory.content}</p>
                    <div className="memory-entry-meta">
                      <span className={memory.personaId === null ? 'memory-owner shared' : 'memory-owner'}>{personaName(memory.personaId)}</span>
                      {memory.tags && <span className="memory-tags">{memory.tags.split(',').map((tag) => tag.trim()).filter(Boolean).map((tag) => <span key={tag}>#{tag}</span>)}</span>}
                      {formatDate(memory.createdAt) && <time dateTime={memory.createdAt}>{formatDate(memory.createdAt)}</time>}
                    </div>
                  </div>
                  <div className="memory-entry-actions">
                    <label className="sr-only" htmlFor={`memory-scope-${memory.id}`}>Portée du souvenir</label>
                    <select id={`memory-scope-${memory.id}`} value={memory.personaId === null ? SHARED : String(memory.personaId)} disabled={busy} onChange={(e) => void move(memory, e.target.value)}>
                      <option value={SHARED}>Partagé</option>
                      {personas.map((persona) => <option key={persona.id} value={String(persona.id)}>{persona.name}</option>)}
                    </select>
                    <button type="button" className="icon-btn memory-delete" aria-label="Supprimer ce souvenir" title="Supprimer" onClick={() => setDeleteTarget(memory)}>×</button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Dialog open={createOpen} title="Ajouter un souvenir" description="Enregistrez une information que Marion pourra retrouver dans ses prochaines conversations." onClose={() => { if (!saving) setCreateOpen(false); }} actions={<><button type="button" className="secondary" disabled={saving} onClick={() => setCreateOpen(false)}>Annuler</button><button type="button" className="primary" disabled={!content.trim() || saving} onClick={() => void add()}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button></>}>
        <form className="memory-modal-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <label>Souvenir<textarea autoFocus rows={4} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Une préférence, un projet, une information utile…" /></label>
          <label>Mots-clés<input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Ex. projet, préférence, travail" /></label>
          <label>Portée<select value={target} onChange={(e) => setTarget(e.target.value)}><option value={SHARED}>Partagé avec toutes les personas</option>{personas.map((persona) => <option key={persona.id} value={String(persona.id)}>Propre à {persona.name}</option>)}</select></label>
        </form>
      </Dialog>

      <Dialog open={!!deleteTarget} title="Supprimer ce souvenir ?" description="Cette information ne sera plus disponible dans la mémoire de Marion." onClose={() => { if (!deleting) setDeleteTarget(null); }} actions={<><button type="button" className="secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" disabled={deleting} onClick={() => void remove()}>{deleting ? 'Suppression…' : 'Supprimer'}</button></>}>
        <blockquote>{deleteTarget?.content}</blockquote>
      </Dialog>
    </div>
  );
}

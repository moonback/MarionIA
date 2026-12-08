import { useCallback, useEffect, useState } from 'react';
import * as api from '../api.ts';

const STATUS:Record<string,string>={draft:'Brouillon',planned:'Plan à valider',queued:'En attente',running:'En cours',paused:'Suspendue',completed:'Terminée',failed:'Échec',cancelled:'Annulée'};
export function AutonomyPage({onOpenConversation,initialObjectiveId}:{onOpenConversation(id:string):void;initialObjectiveId?:string|null}) {
  const [items,setItems]=useState<api.AutonomousObjective[]>([]);
  const [title,setTitle]=useState('');
  const [goal,setGoal]=useState('');
  const [budget,setBudget]=useState(0.5);
  const [selected,setSelected]=useState<api.AutonomousObjective|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const reload=useCallback(async()=>{const list=await api.listAutonomousObjectives();setItems(list);},[]);
  useEffect(()=>{void reload().catch((e:Error)=>setError(e.message));},[reload]);
  useEffect(()=>{if(!initialObjectiveId)return;void api.getAutonomousObjective(initialObjectiveId).then(setSelected).catch((e:Error)=>setError(e.message));},[initialObjectiveId]);
  useEffect(()=>{
    if(!items.some(x=>x.status==='queued'||x.status==='running'))return;
    const t=window.setInterval(()=>{void reload().catch(()=>{});if(selected)void api.getAutonomousObjective(selected.id).then(setSelected).catch(()=>{});},1500);
    return()=>window.clearInterval(t);
  },[items,selected?.id,reload]);
  const act=async(fn:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await fn();await reload();if(selected)setSelected(await api.getAutonomousObjective(selected.id));}catch(e){setError(e instanceof Error?e.message:'Une erreur est survenue.');}finally{setBusy(false);}};
  const create=()=>act(async()=>{const x=await api.createAutonomousObjective({title:title.trim(),goal:goal.trim(),budget});setTitle('');setGoal('');setSelected(x);});
  const open=(id:string)=>void api.getAutonomousObjective(id).then(setSelected).catch((e:Error)=>setError(e.message));
  return <div className="tasks-page autonomy-page">
    <div className="page-intro"><h1>Autonomie de Marion</h1><p>Définis un résultat. Marion prépare un plan, attend ton approbation, exécute les étapes, vérifie les livrables et conserve ses points de reprise.</p></div>
    {error&&<div className="banner" role="alert">{error}<button className="icon-btn" onClick={()=>setError('')} aria-label="Fermer">×</button></div>}
    <section className="autonomy-create panel">
      <h2>Nouvel objectif</h2>
      <label>Titre<input value={title} maxLength={120} onChange={e=>setTitle(e.target.value)} placeholder="Ex. Préparer le lancement du projet"/></label>
      <label>Résultat attendu<textarea rows={4} maxLength={8000} value={goal} onChange={e=>setGoal(e.target.value)} placeholder="Décris le résultat final, les contraintes et les critères de réussite…"/></label>
      <label>Budget maximal de la mission ($)<input type="number" min={0.01} max={100} step={0.05} value={budget} onChange={e=>setBudget(Number(e.target.value))}/></label>
      <button className="primary" disabled={busy||!title.trim()||!goal.trim()||budget<=0||budget>100} onClick={()=>void create()}>Créer l’objectif</button>
    </section>
    <div className="autonomy-layout">
      <section className="autonomy-list">
        <div className="prompt-toolbar"><strong>Historique des missions</strong><span>{items.length}</span></div>
        {items.length===0&&<p className="hint">Aucune mission autonome pour le moment.</p>}
        {items.map(x=><button key={x.id} className={'autonomy-item'+(selected?.id===x.id?' active':'')} onClick={()=>open(x.id)}>
          <span><strong>{x.title}</strong><small>{new Date(x.updatedAt).toLocaleString('fr-FR')}</small></span><span className={'status-pill status-'+x.status}>{STATUS[x.status]??x.status}</span>
        </button>)}
      </section>
      {selected&&<section className="autonomy-detail panel">
        <div className="autonomy-detail-head"><div><h2>{selected.title}</h2><p className="hint">{STATUS[selected.status]} · Budget {selected.budget.toFixed(2)} $</p></div>
          {['queued','running'].includes(selected.status)?<button className="danger-btn" disabled={busy} onClick={()=>void act(()=>api.cancelAutonomousObjective(selected.id))}>Arrêter</button>:null}
        </div>
        <p>{selected.goal}</p>
        {selected.error&&<div className="banner" role="status">{selected.error}</div>}
        {selected.status==='draft'&&<button className="primary" disabled={busy} onClick={()=>void act(()=>api.planAutonomousObjective(selected.id))}>Générer le plan</button>}
        {selected.status==='planned'&&<><p className="hint">Vérifie les étapes avant de lancer l’exécution.</p><button className="primary" disabled={busy} onClick={()=>void act(()=>api.approveAutonomousObjective(selected.id))}>Approuver et exécuter</button></>}
        {['paused','failed'].includes(selected.status)&&<button className="primary" disabled={busy} onClick={()=>void act(()=>api.resumeAutonomousObjective(selected.id))}>Reprendre la mission</button>}
        <ol className="autonomy-steps">{(selected.steps??[]).map(step=><li key={step.id} className={'autonomy-step step-'+step.status}>
          <div className="autonomy-step-title"><strong>{step.position}. {step.title}</strong><span>{step.status==='completed'?'Validée':step.status==='running'?'En cours':step.status==='failed'?'Échec':'À faire'}</span></div>
          <p>{step.instructions}</p><small>Critère : {step.successCriteria}</small>
          {step.error&&<p className="error-text">{step.error}</p>}
          {step.result&&<details><summary>Voir le résultat vérifié</summary><pre>{step.result}</pre></details>}
          {step.conversationId&&<button className="copy-btn" onClick={()=>onOpenConversation(step.conversationId!)}>Ouvrir la conversation de l’étape</button>}
        </li>)}</ol>
      </section>}
    </div>
  </div>;
}

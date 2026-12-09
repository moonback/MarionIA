import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.ts';

const statusLabel: Record<string,string> = {
  queued:'En attente', running:'En cours', paused:'En pause', completed:'Terminé',
  failed:'Échec', cancelled:'Annulé', proposed:'Proposé', adopted:'Mis en staging',
  rolled_back:'Annulé', rejected:'Rejeté', active:'Actif',
};
const dateLabel = (value:string|null|undefined) => value ? new Date(value).toLocaleString('fr-FR') : '—';
const money = (value:number) => value.toLocaleString('fr-FR',{style:'currency',currency:'USD'});

export function SelfImprovementPage() {
  const [data,setData] = useState<api.SelfImprovementOverview|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [hypothesis,setHypothesis] = useState('');
  const [budget,setBudget] = useState('2');
  const [daily,setDaily] = useState('5');
  const [monthly,setMonthly] = useState('25');
  const [selectedTeam,setSelectedTeam] = useState('');
  const [lastPlan,setLastPlan] = useState<Awaited<ReturnType<typeof api.planSelfImprovementObjective>>['plan']|null>(null);
  const [candidatePrompt,setCandidatePrompt] = useState('');
  const [candidateStrategy,setCandidateStrategy] = useState('{\n  "maxMembers": 4,\n  "maxArbitrationRounds": 3,\n  "maxStepsPerAgent": 6\n}');
  const [candidateTemperature,setCandidateTemperature] = useState('0.4');
  const budgetsInitialized = useRef(false);

  const refresh = useCallback(async () => {
    try { const next = await api.getSelfImprovementOverview(); setData(next); setSelectedTeam(current=>current || next.teams[0]?.id || ''); if (!budgetsInitialized.current) { setDaily(String(next.scheduler.dailyBudgetUsd)); setMonthly(String(next.scheduler.monthlyBudgetUsd)); budgetsInitialized.current = true; } setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Chargement impossible.'); }
  }, []);
  useEffect(() => { void refresh(); const timer=window.setInterval(()=>void refresh(),10000); return ()=>window.clearInterval(timer); },[refresh]);

  const action = async (fn:()=>Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); await refresh(); }
    catch(e) { setError(e instanceof Error ? e.message : 'Opération impossible.'); }
    finally { setBusy(false); }
  };
  if (!data) return <div className="self-improvement-page"><p className="empty">{error || 'Chargement du tableau de bord…'}</p></div>;
  const s=data.scheduler;
  const create = () => {
    const amount=Number(budget);
    if (!hypothesis.trim() || !Number.isFinite(amount) || amount<=0 || amount>100) { setError('Indiquez une hypothèse et un budget compris entre 0 et 100 $.'); return; }
    void action(async()=>{ await api.createSelfImprovementCycle(hypothesis.trim(),amount); setHypothesis(''); });
  };
  const proposeStrategy = (experimentId:string) => {
    let policy:unknown;
    try { policy=JSON.parse(candidateStrategy); }
    catch { setError('La stratégie doit être un JSON valide.'); return; }
    if (!policy || typeof policy!=='object' || Array.isArray(policy)) { setError('La stratégie doit être un objet JSON.'); return; }
    void action(()=>api.proposeSelfImprovementStrategyCandidate(experimentId,policy as {maxMembers:number;maxArbitrationRounds:number;maxStepsPerAgent:number}));
  };
  const proposeConfiguration = (experimentId:string) => {
    const temperature=Number(candidateTemperature);
    if(!Number.isFinite(temperature)||temperature<0||temperature>2){setError('La température candidate doit être comprise entre 0 et 2.');return;}
    void action(()=>api.proposeSelfImprovementConfigurationCandidate(experimentId,temperature));
  };
  const saveBudgets = () => {
    const d=Number(daily),m=Number(monthly);
    if(!Number.isFinite(d)||!Number.isFinite(m)||d<0.1||m<0.1||d>1000||m>1000){setError('Les budgets doivent être compris entre 0,1 et 1 000 $.');return;}
    void action(()=>api.updateSelfImprovementScheduler({dailyBudgetUsd:d,monthlyBudgetUsd:m}));
  };

  return <div className="self-improvement-page">
    <header className="page-intro">
      <h1>Auto-amélioration</h1>
      <p>Supervision des cycles, expériences, évaluations et versions candidates. Les protections restent indépendantes du moteur.</p>
    </header>
    {error && <div className="banner" role="alert">{error}</div>}
    <section className="si-alert" aria-live="polite">
      <div><strong>{s.killSwitch ? 'Kill switch activé' : s.paused ? 'Ordonnanceur en pause' : 'Ordonnanceur activé'}</strong>
        <p>{s.killSwitch ? 'Toute réservation de cycle est bloquée.' : 'Le worker traite les diagnostics agrégés. Les prompts, stratégies et le réglage temperature disposent de suites de benchmark hôte ; le staging reste isolé.'}</p>
      </div>
      <div className="si-actions">
        {s.killSwitch
          ? <button className="secondary" disabled={busy} onClick={()=>void action(()=>api.resetSelfImprovementKillSwitch())}>Réinitialiser le kill switch</button>
          : <button className="danger" disabled={busy} onClick={()=>void action(()=>api.selfImprovementKillSwitch())}>Activer le kill switch</button>}
        <button className="secondary" disabled={busy||s.killSwitch} onClick={()=>void action(()=>api.updateSelfImprovementScheduler({paused:!s.paused}))}>{s.paused?'Reprendre l’ordonnanceur':'Mettre en pause'}</button>
        <button className="primary" disabled={busy||!s.canRun} onClick={()=>void action(()=>api.tickSelfImprovementScheduler())}>Lancer le diagnostic suivant</button>
      </div>
    </section>

    <section className="si-stats" aria-label="Budgets et état">
      <article className="panel"><span>Cycles actifs</span><strong>{s.activeCycles}</strong><small>{data.cycles.length} cycles enregistrés</small></article>
      <article className="panel"><span>Budget journalier</span><strong>{money(s.dailySpentUsd)} / {money(s.dailyBudgetUsd)}</strong><small>Disponible : {money(s.dailyRemainingUsd)}</small></article>
      <article className="panel"><span>Budget mensuel</span><strong>{money(s.monthlySpentUsd)} / {money(s.monthlyBudgetUsd)}</strong><small>Disponible : {money(s.monthlyRemainingUsd)}</small></article>
      <article className="panel"><span>Expériences</span><strong>{data.experiments.length}</strong><small>{data.candidates.length} candidats</small></article>
    </section>

    <section className="panel si-budget">
      <div><h2>Plafonds globaux</h2><p>Les limites s’appliquent aux dépenses enregistrées dans le journal d’audit.</p></div>
      <label>Journalier (USD)<input type="number" min="0.1" max="1000" step="0.1" value={daily} onChange={e=>setDaily(e.target.value)}/></label>
      <label>Mensuel (USD)<input type="number" min="0.1" max="1000" step="0.1" value={monthly} onChange={e=>setMonthly(e.target.value)}/></label>
      <button className="secondary" disabled={busy} onClick={saveBudgets}>Enregistrer les plafonds</button>
    </section>

    <section className="panel si-create">
      <h2>Nouveau cycle</h2>
      <label>Hypothèse d’amélioration<textarea rows={2} maxLength={4000} value={hypothesis} onChange={e=>setHypothesis(e.target.value)} placeholder="Ex. Réduire le taux d’échec des plans d’agents."/></label>
      <label>Budget du cycle (USD)<input type="number" min="0.1" max="100" step="0.1" value={budget} onChange={e=>setBudget(e.target.value)}/></label>
      <button className="primary" disabled={busy||!hypothesis.trim()} onClick={create}>Créer le cycle</button>
    </section>

    <section className="panel">
      <h2>Cycles récents</h2>
      {data.cycles.length===0 ? <p className="empty">Aucun cycle enregistré.</p> : <div className="si-table-wrap"><table className="si-table"><thead><tr><th>Hypothèse</th><th>État</th><th>Budget</th><th>Créé</th></tr></thead><tbody>
        {data.cycles.map(c=><tr key={c.id}><td><strong>{c.hypothesis}</strong>{c.error&&<small className="si-error">{c.error}</small>}</td><td><span className={'status-pill status-'+c.status}>{statusLabel[c.status]??c.status}</span></td><td>{money(c.spentUsd)} / {money(c.budgetUsd)}</td><td>{dateLabel(c.createdAt)}</td></tr>)}
      </tbody></table></div>}
    </section>

    <section className="panel">
      <h2>Objectifs diagnostiqués</h2>
      {data.objectives.length===0 ? <p className="empty">Aucun objectif détecté sur les fenêtres observées.</p> : <div className="si-table-wrap"><table className="si-table"><thead><tr><th>Objectif</th><th>État</th><th>Créé</th></tr></thead><tbody>
        {data.objectives.map(o=><tr key={o.id}><td><strong>{o.title}</strong><small>{o.description}</small><small>Cycle : {o.cycle_id}</small></td><td><span className={'status-pill status-'+o.status}>{statusLabel[o.status]??o.status}</span></td><td>{dateLabel(o.created_at)}</td></tr>)}
      </tbody></table></div>}
      <div className="si-plan-controls">
        <label>Équipe de planification
          <select value={selectedTeam} onChange={e=>setSelectedTeam(e.target.value)} disabled={busy||data.teams.length===0}>
            {data.teams.length===0&&<option value="">Aucune équipe disponible</option>}
            {data.teams.map(team=><option key={team.id} value={team.id}>{team.name} · {team.memberCount} agents</option>)}
          </select>
        </label>
      </div>
      {data.objectives.filter(o=>o.status==='proposed'||o.status==='accepted').map(o=><div className="si-objective-action" key={o.id}>
        <span><strong>{o.title}</strong><small>{o.description}</small></span>
        <button className="secondary" disabled={busy||!selectedTeam||!s.canRun} title={!s.canRun?'Activez l’ordonnanceur et vérifiez les budgets pour planifier.':'Générer un plan sans exécuter d’agent.'} onClick={()=>void action(async()=>{const result=await api.planSelfImprovementObjective(o.id,o.cycle_id,selectedTeam);setLastPlan(result.plan);})}>Générer un plan</button>
      </div>)}
      {lastPlan&&<div className="si-plan-preview">
        <h3>{lastPlan.title}</h3><p>{lastPlan.hypothesis}</p>
        <small>Type : {lastPlan.kind} · {lastPlan.requiresSandbox?'Sandbox obligatoire':'Aucune exécution activée'}</small>
        <ol>{lastPlan.steps.map((step,i)=><li key={i}><strong>{step.title}</strong><p>{step.description}</p><small>Validation : {step.validation}</small></li>)}</ol>
        {lastPlan.risks.length>0&&<p>Risques : {lastPlan.risks.join(' · ')}</p>}
      </div>}
      <p className="si-note">Les plans sont générés par l’équipe sélectionnée, sans lui donner accès aux outils. Ils sont enregistrés comme expériences en attente ; aucune expérience n’est exécutée à ce stade.</p>
    </section>

    <section className="panel">
      <h2>Expériences et candidats</h2>
      <label>Contenu du candidat prompt<textarea rows={4} maxLength={8000} value={candidatePrompt} onChange={e=>setCandidatePrompt(e.target.value)} placeholder="Saisissez le prompt complet à comparer à la persona active."/></label>
      <label>Politique candidate d’orchestration (JSON)<textarea rows={5} maxLength={2000} value={candidateStrategy} onChange={e=>setCandidateStrategy(e.target.value)} spellCheck={false}/></label>
      <label>Température candidate (0 à 2)<input type="number" min="0" max="2" step="0.1" value={candidateTemperature} onChange={e=>setCandidateTemperature(e.target.value)}/></label>
      <p className="si-note">Les candidats sont figés avant mesure. Le replay stratégie est déterministe et limité à 18 scénarios synthétiques. Le benchmark temperature compare 12 tâches avec le même modèle et 24 appels ; il ne modifie pas les réglages live.</p>
      {data.experiments.length===0 ? <p className="empty">Aucune expérience pour le moment.</p> : <div className="si-table-wrap"><table className="si-table"><thead><tr><th>Type</th><th>État</th><th>Coût</th><th>Créée</th><th>Actions</th></tr></thead><tbody>
        {data.experiments.map(e=>{const candidate=data.candidates.find(c=>c.experiment_id===e.id&&c.status==='proposed');const benchmark=data.benchmarks.find(b=>b.experiment_id===e.id);const evaluation=data.evaluations.find(v=>v.experiment_id===e.id);return <tr key={e.id}><td>{e.kind}</td><td><span className={'status-pill status-'+e.status}>{statusLabel[e.status]??e.status}</span>{evaluation&&<small>{evaluation.passed?'Évaluation positive':'Évaluation négative'}</small>}</td><td>{money(e.cost_usd)}</td><td>{dateLabel(e.created_at)}</td><td>{e.kind==='prompt'&&['completed','queued'].includes(e.status)&&!candidate&&<button className="secondary" disabled={busy||!s.canRun||!candidatePrompt.trim()} onClick={()=>void action(()=>api.proposeSelfImprovementCandidate(e.id,candidatePrompt))}>Figer le prompt</button>}{e.kind==='strategy'&&['completed','queued'].includes(e.status)&&!candidate&&<button className="secondary" disabled={busy||!s.canRun||!candidateStrategy.trim()} onClick={()=>proposeStrategy(e.id)}>Figer la stratégie</button>}{e.kind==='configuration'&&['completed','queued'].includes(e.status)&&!candidate&&<button className="secondary" disabled={busy||!s.canRun||!candidateTemperature.trim()} onClick={()=>proposeConfiguration(e.id)}>Figer temperature</button>}{['prompt','strategy','configuration'].includes(e.kind)&&['completed','queued'].includes(e.status)&&candidate&&!benchmark&&<button className="secondary" disabled={busy||!s.canRun} onClick={()=>void action(()=>api.benchmarkSelfImprovementExperiment(e.id))}>Lancer benchmark</button>}{['prompt','strategy','configuration'].includes(e.kind)&&['completed','queued'].includes(e.status)&&candidate&&benchmark&&!evaluation&&<button className="secondary" disabled={busy||s.killSwitch} onClick={()=>void action(()=>api.evaluateSelfImprovementExperiment(e.id))}>Évaluer</button>}</td></tr>})}
      </tbody></table></div>}
      {data.candidates.length>0&&<div className="si-candidates">{data.candidates.map(c=><div key={c.id}><span><strong>{c.kind}</strong> · {c.version}<small>{statusLabel[c.status]??c.status}</small></span>{c.status==='proposed'&&<button className="secondary" disabled={busy||c.kind==='code'} title={c.kind==='code'?'Adoption du code désactivée sans sandbox auditée.':'Placer en staging isolé'} onClick={()=>void action(()=>api.adoptSelfImprovementCandidate(c.id))}>Mettre en staging</button>}</div>)}</div>}
    </section>

    <section className="panel">
      <h2>Preuves de benchmark</h2>
      {data.benchmarks.length===0 ? <p className="empty">Aucune preuve de benchmark serveur n’a encore été enregistrée.</p> : <div className="si-table-wrap"><table className="si-table"><thead><tr><th>Suite</th><th>Fournisseur</th><th>Modèle</th><th>Dataset SHA-256</th><th>Baseline SHA-256</th><th>Date</th></tr></thead><tbody>
        {data.benchmarks.map(b=><tr key={b.id}><td>{b.suite_id}</td><td>{b.provider_id}</td><td>{b.model_id||'—'}</td><td><code>{b.dataset_sha256.slice(0,12)}…</code></td><td><code>{b.baseline_sha256?b.baseline_sha256.slice(0,12)+'…':'—'}</code></td><td>{dateLabel(b.completed_at)}</td></tr>)}
      </tbody></table></div>}
      <p className="si-note">Les métriques sont calculées par le runner hôte sur une suite fixe. Le modèle, le hash du dataset, le hash de la baseline et le hash du candidat sont conservés avec la preuve.</p>
    </section>

    <section className="panel">
      <h2>Déploiements en staging</h2>
      {data.deployments.length===0 ? <p className="empty">Aucun déploiement.</p> : <div className="si-table-wrap"><table className="si-table"><thead><tr><th>Version</th><th>Type</th><th>État</th><th>Date</th><th></th></tr></thead><tbody>
        {data.deployments.map(d=><tr key={d.id}><td>{d.version}</td><td>{d.kind}</td><td>{statusLabel[d.status]??d.status}</td><td>{dateLabel(d.deployed_at)}</td><td>{d.status==='active'&&<button className="secondary" disabled={busy} onClick={()=>void action(()=>api.rollbackSelfImprovementDeployment(d.id))}>Rollback</button>}</td></tr>)}
      </tbody></table></div>}
      <p className="si-note">Le staging reste isolé dans SQLite : aucun prompt, paramètre applicatif ou comportement de production n’est modifié.</p>
    </section>

    <section className="panel">
      <h2>Métriques agrégées</h2>
      {data.metrics.length===0 ? <p className="empty">Aucune métrique enregistrée.</p> : <div className="si-metrics">{data.metrics.map(m=><div key={m.name+'-'+m.unit}><strong>{m.name}</strong><span>{m.value.toFixed(3)} {m.unit}</span><small>{m.samples} mesures · {dateLabel(m.recordedAt)}</small></div>)}</div>}
    </section>

    <section className="panel">
      <h2>Journal d’audit récent</h2>
      <div className="si-audit">{data.audit.slice(0,30).map(a=><div key={a.id}><strong>{a.event}</strong><span>{dateLabel(a.createdAt)}</span><small>{a.cycleId??'Système'}</small></div>)}</div>
    </section>
  </div>;
}

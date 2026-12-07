import { useCallback, useEffect, useState } from 'react';
import * as api from '../api.ts';
import type { AgentTeam, AgentContract, AgentRun } from '../../../server/src/agentOrchestration.ts';
import type { Persona } from '../../../server/src/personas.ts';

type MemberDraft = { name: string; role: string; instructions: string; model: string; tools: string[]; inputContractId: string; outputContractId: string };
const emptyMember = (): MemberDraft => ({ name: '', role: '', instructions: '', model: '', tools: [], inputContractId: '', outputContractId: '' });
const statusLabels: Record<string, string> = { simulated: 'Simulation à confirmer', queued: 'En attente', running: 'En cours', completed: 'Terminée', failed: 'Échec', cancelled: 'Annulée' };

export function AgentsPage() {
  const [teams, setTeams] = useState<AgentTeam[]>([]);
  const [contracts, setContracts] = useState<AgentContract[]>([]);
  const [tools, setTools] = useState<{ name: string; description: string }[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [panelPersonaIds, setPanelPersonaIds] = useState<number[]>([]);
  const [panelTask, setPanelTask] = useState('');
  const [panelResult, setPanelResult] = useState<api.PersonaBrainstormResult | null>(null);
  const [selectedTeam, setSelectedTeam] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamDescription, setTeamDescription] = useState('');
  const [teamPrompt, setTeamPrompt] = useState('');
  const [generatedTeam, setGeneratedTeam] = useState<api.AgentTeamInput | null>(null);
  const [draftApplied, setDraftApplied] = useState(false);
  const [allowedTools, setAllowedTools] = useState<string[]>([]);
  const [members, setMembers] = useState<MemberDraft[]>([emptyMember()]);
  const [task, setTask] = useState('');
  const [objectiveIdea, setObjectiveIdea] = useState('');
  const [generatedObjective, setGeneratedObjective] = useState<{ title: string; content: string } | null>(null);
  const [priority, setPriority] = useState(1);
  const [rounds, setRounds] = useState(1);
  const [selectedRun, setSelectedRun] = useState<api.AgentRunDetail | null>(null);
  const [contractName, setContractName] = useState('');
  const [contractSchema, setContractSchema] = useState('{"type":"object","properties":{"task":{"type":"string"}},"required":["task"],"additionalProperties":false}');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'teams' | 'brainstorm' | 'missions' | 'contracts'>('overview');

  const reload = useCallback(async () => {
    const [t, c, r] = await Promise.all([api.listAgentTeams(), api.listAgentContracts(), api.listAgentRuns()]);
    setTeams(t); setContracts(c); setRuns(r);
    setSelectedTeam((current) => current && t.some((x) => x.id === current) ? current : (t[0]?.id ?? ''));
  }, []);
  useEffect(() => {
    void reload().catch((e: Error) => setError(e.message));
    api.listAgentTools().then(setTools).catch((e: Error) => setError(e.message));
    api.listPersonas().then(setPersonas).catch((e: Error) => setError(e.message));
  }, [reload]);
  useEffect(() => {
    if (!runs.some((r) => r.status === 'queued' || r.status === 'running')) return;
    const timer = window.setInterval(() => { void reload().catch(() => {}); }, 2000);
    return () => window.clearInterval(timer);
  }, [runs, reload]);

  useEffect(() => {
    if (!selectedRun || (selectedRun.status !== 'queued' && selectedRun.status !== 'running')) return;
    const timer = window.setInterval(() => { void api.getAgentRun(selectedRun.id).then(setSelectedRun).catch(() => {}); }, 1500);
    return () => window.clearInterval(timer);
  }, [selectedRun?.id, selectedRun?.status]);

  const withBusy = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); await reload(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const createTeam = () => withBusy(async () => {
    const created = await api.createAgentTeam({ name: teamName, description: teamDescription, allowedTools,
      members: members.map((m) => ({ ...m, model: m.model.trim() || null, inputContractId: m.inputContractId || null, outputContractId: m.outputContractId || null })) });
    setSelectedTeam(created.id); setTeamName(''); setTeamDescription(''); setAllowedTools([]); setMembers([emptyMember()]);
    setDraftApplied(false); setGeneratedTeam(null); setTeamPrompt('');
  });
  const generateTeam = () => withBusy(async () => {
    const proposal = await api.generateAgentTeam(teamPrompt);
    setGeneratedTeam(proposal);
    setDraftApplied(false);
  });
  const applyGeneratedTeam = () => {
    if (!generatedTeam) return;
    setTeamName(generatedTeam.name);
    setTeamDescription(generatedTeam.description);
    setAllowedTools(generatedTeam.allowedTools);
    setMembers(generatedTeam.members.map((member) => ({
      name: member.name, role: member.role, instructions: member.instructions, model: member.model ?? '',
      tools: member.tools, inputContractId: member.inputContractId ?? '', outputContractId: member.outputContractId ?? '',
    })));
    setGeneratedTeam(null);
    setDraftApplied(true);
  };
  const createContract = () => withBusy(async () => {
    const schema = JSON.parse(contractSchema);
    await api.createAgentContract(contractName, schema);
    setContractName('');
  });
  const generateObjective = () => withBusy(async () => {
    const proposal = await api.generateAgentObjective(objectiveIdea);
    setGeneratedObjective(proposal);
  });
  const simulate = () => withBusy(async () => {
    const run = await api.simulateAgentRun({ teamId: selectedTeam, task, priority, rounds });
    setSelectedRun(await api.getAgentRun(run.id));
  });
  const execute = () => selectedRun && withBusy(async () => {
    await api.executeAgentRun(selectedRun.id, selectedRun.approvalHash);
    setSelectedRun(await api.getAgentRun(selectedRun.id));
  });
  const togglePanelPersona = (id: number, checked: boolean) => {
    setPanelPersonaIds((current) => checked ? [...current, id].slice(0, 8) : current.filter((x) => x !== id));
  };
  const brainstorm = () => withBusy(async () => {
    const result = await api.runPersonaBrainstorm(panelTask, panelPersonaIds);
    setPanelResult(result);
  });
  const inspect = async (id: string) => {
    try { setSelectedRun(await api.getAgentRun(id)); setError(null); }
    catch (e) { setError((e as Error).message); }
  };
  const toggleTeamTool = (name: string, checked: boolean) => {
    setAllowedTools((current) => checked ? [...current, name] : current.filter((x) => x !== name));
    if (!checked) setMembers((current) => current.map((m) => ({ ...m, tools: m.tools.filter((x) => x !== name) })));
  };
  const updateMember = (index: number, patch: Partial<MemberDraft>) => setMembers((current) => current.map((m, i) => i === index ? { ...m, ...patch } : m));

  return <div className="agents-page">
    {error && <div className="banner" role="alert">{error}</div>}
    <header className="agent-hero">
      <div className="agent-hero-copy"><span className="page-eyebrow">ESPACE DE TRAVAIL · ORCHESTRATION</span><h1>Équipes d’agents</h1><p>Configurez vos équipes, confrontez des expertises et pilotez vos missions depuis un espace de travail organisé.</p></div>
      <div className="agent-hero-mark" aria-hidden="true"><span>✳</span><small>MARIONIA<br/>ORCHESTRATION</small></div>
    </header>
    <nav className="agent-workspace-tabs" role="tablist" aria-label="Sections de l’orchestration">
      {([
        ['overview', 'Vue d’ensemble', 'Vue globale'],
        ['teams', 'Équipes', String(teams.length) + ' équipe(s)'],
        ['brainstorm', 'Brainstorm', 'Panel de personas'],
        ['missions', 'Missions', String(runs.length) + ' mission(s)'],
        ['contracts', 'Contrats JSON', String(contracts.length) + ' contrat(s)'],
      ] as const).map(([id, label, hint]) => <button key={id} type="button" role="tab" id={`agent-tab-${id}`} aria-selected={activeTab === id} aria-controls={`agent-panel-${id}`} className={activeTab === id ? 'active' : ''} onClick={() => setActiveTab(id)}>
        <span>{label}</span><small>{hint}</small>
      </button>)}
    </nav>
    {activeTab === 'overview' && <section className="agent-tab-content" role="tabpanel" id="agent-panel-overview" aria-labelledby="agent-tab-overview">
    <div className="agent-overview-stats">
      <div><span className="agent-overview-icon">◈</span><strong>{teams.length}</strong><small>Équipes configurées</small></div>
      <div><span className="agent-overview-icon">◎</span><strong>{teams.reduce((n, t) => n + t.members.length, 0)}</strong><small>Agents spécialisés</small></div>
      <div><span className="agent-overview-icon">↗</span><strong>{runs.filter((r) => r.status === 'running' || r.status === 'queued').length}</strong><small>Missions actives</small></div>
      <div><span className="agent-overview-icon">✓</span><strong>{runs.filter((r) => r.status === 'completed').length}</strong><small>Missions terminées</small></div>
    </div>
      <section className="agent-panel agent-overview-summary">
        <div className="agent-section-head"><div><span className="page-eyebrow">ESPACE DE PILOTAGE</span><h2>Votre orchestration en un coup d’œil</h2><p className="agent-muted">Retrouvez les principaux espaces de travail depuis les onglets ci-dessus.</p></div></div>
        <div className="agent-overview-shortcuts">
          <button type="button" onClick={() => setActiveTab('teams')}><strong>Configurer les équipes</strong><span>Définir les agents, rôles et outils</span></button>
          <button type="button" onClick={() => setActiveTab('brainstorm')}><strong>Confronter des personas</strong><span>Comparer plusieurs expertises en parallèle</span></button>
          <button type="button" onClick={() => setActiveTab('missions')}><strong>Piloter une mission</strong><span>Simuler, valider et suivre l’exécution</span></button>
        </div>
      </section>
    </section>}
    {activeTab === 'teams' && <section className="agent-tab-content" role="tabpanel" id="agent-panel-teams" aria-labelledby="agent-tab-teams">
    <section className="agent-panel agent-teams-panel">
      <div className="agent-section-head"><div><span className="page-eyebrow">01 · CONFIGURATION</span><h2>Vos équipes</h2><p className="agent-muted">Sélectionnez une équipe pour l’utiliser dans une mission, ou créez une nouvelle organisation d’agents.</p></div><span className="agent-count">{teams.length} équipe{teams.length === 1 ? '' : 's'}</span></div>
      {teams.length > 0 && <label className="agent-field agent-active-team">Équipe sélectionnée<select value={selectedTeam} onChange={(e) => setSelectedTeam(e.target.value)}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.members.length} agents</option>)}</select></label>}
      <div className="agent-team-grid">{teams.map((t) => <div className={'agent-team-card' + (t.id === selectedTeam ? ' active' : '')} key={t.id} onClick={() => setSelectedTeam(t.id)} role="button" tabIndex={0} aria-pressed={t.id === selectedTeam} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedTeam(t.id); } }}>
        <div className="agent-team-card-top"><span className="agent-team-symbol">✳</span><span className={'agent-team-selected'+(t.id===selectedTeam?' visible':'')}>{t.id===selectedTeam?'Sélectionnée':'Choisir'}</span></div>
        <strong>{t.name}</strong><p>{t.description || 'Aucune description.'}</p>
        <div className="agent-member-list">{t.members.map((m) => <span key={m.id}>{m.name} <small>· {m.role}</small></span>)}</div>
        <div className="agent-team-card-foot"><small>{t.members.length} agents</small><small>{t.allowedTools.length} outils autorisés</small></div>
      </div>)}
      {teams.length===0&&<div className="agent-empty-teams"><span>✳</span><strong>Aucune équipe configurée</strong><p>Créez votre première équipe pour répartir les missions entre plusieurs agents spécialisés.</p></div>}</div>
      <section className="agent-team-builder">
        <div className="agent-section-head"><div><span className="page-eyebrow">ASSISTANT DE CONCEPTION</span><h3>Créer une équipe avec l’IA</h3><p className="agent-muted">Décris le résultat que tu veux obtenir. MarionIA proposera les agents, leurs responsabilités, leurs consignes et les outils nécessaires.</p></div></div>
        <label className="agent-field">Quel travail cette équipe doit-elle accomplir ?
          <textarea rows={4} value={teamPrompt} onChange={(e) => setTeamPrompt(e.target.value)} maxLength={5000} placeholder="Ex. : Je veux une équipe capable de concevoir une application web complète : analyser le besoin, définir l’architecture, développer le frontend et le backend, écrire les tests, auditer la sécurité et préparer le déploiement." />
        </label>
        <div className="agent-actions"><button className="primary" type="button" disabled={busy || teamPrompt.trim().length < 10} onClick={() => void generateTeam()}>{busy ? 'Génération en cours…' : 'Générer une équipe IA'}</button><span className="agent-muted">La proposition est prévisualisée avant tout enregistrement.</span></div>
        {generatedTeam && <div className="agent-team-proposal">
          <div className="agent-section-head"><div><span className="page-eyebrow">PROPOSITION À VALIDER</span><h3>{generatedTeam.name}</h3><p className="agent-muted">{generatedTeam.description}</p></div><span className="agent-count">{generatedTeam.members.length} agents</span></div>
          <div className="agent-proposal-members">{generatedTeam.members.map((member, index) => <article key={index}>
            <strong>{index + 1}. {member.name}</strong><span>{member.role}</span><p>{member.instructions}</p>
            <small>{member.tools.length ? member.tools.join(' · ') : 'Aucun outil attribué'}</small>
          </article>)}</div>
          <div className="agent-actions"><button className="secondary" type="button" onClick={() => setGeneratedTeam(null)}>Écarter la proposition</button><button className="primary" type="button" onClick={applyGeneratedTeam}>Utiliser et modifier cette équipe</button></div>
        </div>}
      </section>
      <details className="agent-details" open={draftApplied}>
        <summary>{draftApplied ? 'Modifier la proposition avant enregistrement' : 'Créer une équipe manuellement'}</summary>
        <div className="agent-form-grid">
          <label className="agent-field">Nom<input value={teamName} onChange={(e) => setTeamName(e.target.value)} maxLength={60} placeholder="Équipe produit" /></label>
          <label className="agent-field">Description<input value={teamDescription} onChange={(e) => setTeamDescription(e.target.value)} maxLength={2000} placeholder="Mission de l’équipe" /></label>
        </div>
        <div className="agent-tools"><strong>Outils autorisés pour l’équipe</strong><div>{tools.map((tool) => <label key={tool.name}><input type="checkbox" checked={allowedTools.includes(tool.name)} onChange={(e) => toggleTeamTool(tool.name, e.target.checked)} /><span title={tool.description}>{tool.name}</span></label>)}</div></div>
        {members.map((m, i) => <div className="agent-member-editor" key={i}>
          <div className="agent-section-head"><strong>Agent {i + 1}</strong>{members.length > 1 && <button className="text-button" type="button" onClick={() => setMembers((v) => v.filter((_, n) => n !== i))}>Retirer</button>}</div>
          <div className="agent-form-grid">
            <label className="agent-field">Nom<input value={m.name} onChange={(e) => updateMember(i, { name: e.target.value })} placeholder="Chercheur" /></label>
            <label className="agent-field">Rôle<input value={m.role} onChange={(e) => updateMember(i, { role: e.target.value })} placeholder="Recherche et vérification" /></label>
            <label className="agent-field wide">Consignes<textarea rows={3} value={m.instructions} onChange={(e) => updateMember(i, { instructions: e.target.value })} placeholder="Responsabilités, méthode, limites…" /></label>
            <label className="agent-field">Modèle (vide = modèle par défaut)<input value={m.model} onChange={(e) => updateMember(i, { model: e.target.value })} placeholder="provider/model-id" /></label>
            <label className="agent-field">Contrat d’entrée<select value={m.inputContractId} onChange={(e) => updateMember(i, { inputContractId: e.target.value })}><option value="">Aucun</option>{contracts.map((c) => <option key={c.id} value={c.id}>{c.name} v{c.version}</option>)}</select></label>
            <label className="agent-field">Contrat de sortie<select value={m.outputContractId} onChange={(e) => updateMember(i, { outputContractId: e.target.value })}><option value="">Aucun</option>{contracts.map((c) => <option key={c.id} value={c.id}>{c.name} v{c.version}</option>)}</select></label>
          </div>
          <div className="agent-tools"><strong>Outils de cet agent</strong><div>{tools.filter((t) => allowedTools.includes(t.name)).map((tool) => <label key={tool.name}><input type="checkbox" checked={m.tools.includes(tool.name)} onChange={(e) => updateMember(i, { tools: e.target.checked ? [...m.tools, tool.name] : m.tools.filter((x) => x !== tool.name) })} /><span>{tool.name}</span></label>)}</div></div>
        </div>)}
        <div className="agent-actions"><button className="secondary" type="button" disabled={members.length >= 8} onClick={() => setMembers((v) => [...v, emptyMember()])}>＋ Ajouter un agent</button><button className="primary" type="button" disabled={busy || !teamName.trim() || members.some((m) => !m.name.trim() || !m.role.trim() || !m.instructions.trim())} onClick={() => void createTeam()}>Enregistrer l’équipe complète</button></div>
      </details>
    </section>

    </section>}
    {activeTab === 'brainstorm' && <section className="agent-tab-content" role="tabpanel" id="agent-panel-brainstorm" aria-labelledby="agent-tab-brainstorm">
    <section className="agent-panel agent-teams-panel">
      <div className="agent-section-head"><div><span className="page-eyebrow">BRAINSTORM · PANEL DE PERSONAS</span><h2>Confronter plusieurs expertises</h2><p className="agent-muted">Chaque persona répond indépendamment et en parallèle. Une synthèse distingue ensuite les convergences, les désaccords et les incertitudes, sans prendre un consensus pour une preuve. Aucune équipe n’est créée.</p></div><span className="agent-count">{panelPersonaIds.length}/8 sélectionnés</span></div>
      <label className="agent-field">Question à examiner<textarea rows={3} value={panelTask} onChange={(e) => setPanelTask(e.target.value)} placeholder="Quelle décision souhaitez-vous analyser sous plusieurs angles ?" /></label>
      <div className="agent-tools"><strong>Personas à consulter (2 à 8)</strong>
        {personas.length ? <div>{personas.map((p) => <label key={p.id}><input type="checkbox" checked={panelPersonaIds.includes(p.id)} disabled={!panelPersonaIds.includes(p.id) && panelPersonaIds.length >= 8} onChange={(e) => togglePanelPersona(p.id, e.target.checked)} /><span>{p.name}</span></label>)}</div> : <p className="agent-muted">Créez d’abord des personas dans la page Personas.</p>}
      </div>
      <button className="primary" type="button" disabled={busy || !panelTask.trim() || panelPersonaIds.length < 2} onClick={() => void brainstorm()}>Lancer le brainstorm parallèle</button>
      {panelResult && <div className="agent-run-detail">
        <div className="agent-section-head"><strong>Synthèse du panel</strong><button className="secondary" type="button" onClick={() => setPanelResult(null)}>Effacer</button></div>
        <pre>{panelResult.synthesis}</pre>
        <h3>Réponses individuelles</h3>
        {panelResult.agents.map((a) => <article className="agent-output" key={a.personaId}><strong>{a.name}</strong>{a.output ? <pre>{a.output}</pre> : <p className="banner" role="status">Réponse indisponible : {a.error}</p>}</article>)}
      </div>}
    </section>
    </section>}
    {activeTab === 'missions' && <section className="agent-tab-content" role="tabpanel" id="agent-panel-missions" aria-labelledby="agent-tab-missions">
      <div className="agent-workspace-grid">
    <section className="agent-panel agent-launch-panel">
      <div className="agent-section-head"><div><span className="page-eyebrow">03 · PILOTAGE</span><h2>Nouvelle mission</h2><p className="agent-muted">Décrivez le résultat attendu. Le plan sera simulé avant toute exécution.</p></div></div>
      <section className="agent-team-builder">
        <div className="agent-section-head"><div><span className="page-eyebrow">ASSISTANT DE RÉDACTION</span><h3>Construire une demande avec l’IA</h3><p className="agent-muted">Explique librement ce que tu souhaites obtenir. MarionIA transformera ton idée en une mission claire, complète et exploitable par l’équipe sélectionnée.</p></div></div>
        <label className="agent-field">Que souhaites-tu accomplir ?
          <textarea rows={4} value={objectiveIdea} onChange={(e) => setObjectiveIdea(e.target.value)} maxLength={5000} placeholder="Ex. : Analyse mon projet, repère les problèmes, propose des améliorations concrètes et prépare un plan d’action priorisé avec les fichiers à modifier et les tests à effectuer…" />
        </label>
        <div className="agent-actions"><button className="primary" type="button" disabled={busy || objectiveIdea.trim().length < 10} onClick={() => void generateObjective()}>{busy ? 'Rédaction en cours…' : 'Structurer ma demande avec l’IA'}</button><span className="agent-muted">Aucune mission n’est lancée pendant cette étape.</span></div>
        {generatedObjective && <div className="agent-team-proposal">
          <div className="agent-section-head"><div><span className="page-eyebrow">DEMANDE STRUCTURÉE · MODIFIABLE</span><h3>{generatedObjective.title}</h3><p className="agent-muted">Relis et ajuste le contenu avant de l’utiliser pour la mission.</p></div></div>
          <label className="agent-field">Demande complète
            <textarea rows={14} value={generatedObjective.content} onChange={(e) => setGeneratedObjective((current) => current ? { ...current, content: e.target.value } : current)} maxLength={12000} />
          </label>
          <div className="agent-actions"><button className="secondary" type="button" onClick={() => setGeneratedObjective(null)}>Écarter</button><button className="primary" type="button" disabled={!generatedObjective.content.trim()} onClick={() => { setTask('# ' + generatedObjective.title + '\n\n' + generatedObjective.content); setGeneratedObjective(null); }}>Utiliser cette demande</button></div>
        </div>}
      </section>
      <label className="agent-field">Mission à simuler<textarea rows={6} value={task} onChange={(e) => setTask(e.target.value)} placeholder="La demande structurée apparaîtra ici. Tu peux aussi rédiger ou modifier la mission directement…" /></label>
      <div className="agent-form-grid">
        <label className="agent-field">Priorité<select value={priority} onChange={(e) => setPriority(Number(e.target.value))}><option value={0}>Basse</option><option value={1}>Normale</option><option value={2}>Haute</option><option value={3}>Urgente</option></select></label>
        <label className="agent-field">Tours d’arbitrage<select value={rounds} onChange={(e) => setRounds(Number(e.target.value))}><option value={1}>1 — Sans arbitrage</option><option value={2}>2 — Une confrontation</option><option value={3}>3 — Deux confrontations</option></select></label>
      </div>
      <button className="primary" disabled={busy || !selectedTeam || !task.trim()} onClick={() => void simulate()}>Prévisualiser le plan</button>
      {selectedRun?.status === 'simulated' && <div className="agent-simulation">
        <div className="agent-section-head"><strong>Plan simulé — aucune action exécutée</strong><span className="agent-status">{statusLabels[selectedRun.status]}</span></div>
        <pre>{JSON.stringify(selectedRun.plan, null, 2)}</pre>
        <p className="agent-muted">L’exécution utilisera exactement cette configuration. La confirmation place la mission dans la file persistante.</p>
        <div className="agent-actions"><button className="secondary" disabled={busy} onClick={() => void withBusy(async () => { await api.cancelAgentRun(selectedRun.id); setSelectedRun(await api.getAgentRun(selectedRun.id)); })}>Abandonner la simulation</button><button className="primary" disabled={busy} onClick={() => void execute()}>Confirmer et mettre en file</button></div>
      </div>}
    </section>

    <section className="agent-panel agent-runs-panel">
      <div className="agent-section-head"><div><span className="page-eyebrow">04 · SUIVI</span><h2>Historique des missions</h2><p className="agent-muted">Suivez la file persistante et consultez les résultats de chaque agent.</p></div><button className="secondary" onClick={() => void reload()}>↻ Actualiser</button></div>
      {runs.length === 0 && <p className="agent-muted">Aucune mission enregistrée.</p>}
      <div className="agent-runs">{runs.map((r) => <button type="button" key={r.id} className={'agent-run-row' + (selectedRun?.id === r.id ? ' active' : '')} onClick={() => void inspect(r.id)}>
        <span><strong>{teams.find((t) => t.id === r.teamId)?.name ?? 'Équipe supprimée'}</strong><small>{r.task}</small></span><span className={'agent-status status-' + r.status}>{statusLabels[r.status] ?? r.status}</span>
      </button>)}</div>
      {selectedRun && selectedRun.status !== 'simulated' && <div className="agent-run-detail">
        <div className="agent-section-head"><strong>Détail de la mission</strong>{['queued','simulated'].includes(selectedRun.status) && <button className="text-button" onClick={() => void withBusy(async () => { await api.cancelAgentRun(selectedRun.id); setSelectedRun(await api.getAgentRun(selectedRun.id)); })}>Annuler</button>}</div>
        <p className="agent-muted">{selectedRun.error ?? statusLabels[selectedRun.status]}</p>
        {Boolean(selectedRun.result) && <pre>{JSON.stringify(selectedRun.result, null, 2)}</pre>}
        {selectedRun.members?.map((m) => <article className="agent-output" key={m.id}><strong>{m.memberName} · {m.role}</strong>{m.output && <pre>{m.output}</pre>}{m.error && <p>{m.error}</p>}</article>)}
      </div>}
    </section>
      </div>
    </section>}
    {activeTab === 'contracts' && <section className="agent-tab-content" role="tabpanel" id="agent-panel-contracts" aria-labelledby="agent-tab-contracts">
    <section className="agent-panel agent-contracts-panel">
      <div className="agent-section-head"><div><span className="page-eyebrow">02 · FORMATS</span><h2>Contrats JSON</h2><p className="agent-muted">Des entrées et sorties structurées pour fiabiliser les échanges entre agents.</p></div><span className="agent-count">{contracts.length} version(s)</span></div>
      <p className="agent-muted">Un nouveau contrat portant le même nom crée une version supplémentaire. Les contrats utilisés par une équipe restent immuables.</p>
      <details className="agent-details"><summary>Créer une version de contrat</summary>
        <label className="agent-field">Nom du contrat<input value={contractName} onChange={(e) => setContractName(e.target.value)} placeholder="Mission standard" /></label>
        <label className="agent-field">Schéma JSON<textarea rows={6} value={contractSchema} onChange={(e) => setContractSchema(e.target.value)} /></label>
        <button className="primary" disabled={busy || !contractName.trim()} onClick={() => void createContract()}>Créer le contrat</button>
      </details>
      <div className="agent-contract-list">{contracts.map((c) => <div key={c.id}><strong>{c.name} v{c.version}</strong><code>{JSON.stringify(c.schema)}</code></div>)}</div>
    </section>

    </section>}

  </div>;
}

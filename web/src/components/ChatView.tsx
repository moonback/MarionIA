import { useEffect, useRef, useState } from 'react';
import * as api from '../api.ts';
import { readSSE } from '../sse.ts';
import { endRun, runOf, startRun, subscribeRun, updateRun } from '../runs.ts';
import { applyEvent, fromStored, latestPlan, truncateAtUser, withText, type UiMessage } from '../chatState.ts';
import type { PlanStep } from '../../../server/src/tools/plan.ts';
import { MessageItem } from './MessageItem.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { Composer } from './Composer.tsx';
import { MemorySuggestions } from './MemorySuggestions.tsx';
import { DotField } from './DotField.tsx';
import { useVoice } from '../hooks/useVoice.ts';
import type { useLiveVoice } from '../hooks/useLiveVoice.ts';
import { toSpeechText } from '../speech.ts';
import { download, fileName, toMarkdown } from '../exportChat.ts';
import type { ContentPart, Conversation, ModelInfo } from '../../../server/src/types.ts';
import type { RewriteAction, Variants } from '../../../server/src/variants.ts';
import type { Persona } from '../../../server/src/personas.ts';
import { Dialog } from './Dialog.tsx';
import { KnowledgeDialog } from './KnowledgeDialog.tsx';
import { IconBook, IconCamera, IconChevronLeft, IconChevronRight, IconDownload, IconRefresh, IconSliders, IconSpeaker, IconWave, Logo } from './Icons.tsx';

/** `live` vient de l'app : la voix continue quand l'utilisatrice change de page ou de conversation. */
/** Premiers messages proposés dans une conversation vide : un clic envoie le message. */
const STARTERS = ['Fais-moi un point sur ma journée', 'Rédige un e-mail professionnel', 'Explique-moi ce sujet simplement', 'Crée un document de synthèse'];

export function ChatView({ id, title, onTitle, onBranch, onOpenBrowser, reloadKey = 0, live }: { id: string; title: string; onTitle(): Promise<unknown>; onBranch?(c: Conversation): void; onOpenBrowser?(tab: { id: string; url: string; title: string }): void; reloadKey?: number; live: ReturnType<typeof useLiveVoice> }) {
  // Une réponse peut être en cours pour cette conversation alors qu'on y revient : on la reprend.
  const [messages, setMessages] = useState<UiMessage[]>(() => runOf(id)?.messages ?? []);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(() => !!runOf(id));
  const [readOnly, setReadOnly] = useState(false); // job runs are not chats: no composer
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [variants, setVariants] = useState<Variants>({ index: 1, count: 1 });
  const [personaId, setPersonaId] = useState<number | null>(null);
  const [projectName, setProjectName] = useState<string | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [kbOpen, setKbOpen] = useState(false);
  useEffect(() => { api.listPersonas().then(setPersonas).catch(() => {}); }, [id]);
  const voice = useVoice();
  // La session vocale appartient à une conversation : elle n'est « active ici » que dans celle-ci.
  const voiceHere = live.sessionConversationId === id;
  const voiceElsewhere = live.sessionConversationId !== null && !voiceHere;
  const liveActive = voiceHere && (live.status === 'connecting' || live.status === 'listening' || live.status === 'speaking');
  const [autoSpeak, setAutoSpeak] = useState(() => { try { return localStorage.getItem('marion.speak') === '1'; } catch { return false; } });
  const toggleSpeak = (on: boolean) => { setAutoSpeak(on); if (!on) voice.cancelSpeak(); try { localStorage.setItem('marion.speak', on ? '1' : '0'); } catch { /* storage unavailable */ } };
  const mounted = useRef(false); // a finished answer is read aloud only while its conversation is open
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const bottom = useRef<HTMLDivElement>(null);
  const latest = useRef(messages); // read synchronously in send(), to restore on failure
  latest.current = messages;

  useEffect(() => {
    let cancelled = false;
    setProjectName(null);
    api.getConversation(id).then(({ conversation, messages, variants }) => {
      if (cancelled) return;
      setModel(conversation.model); setReadOnly(conversation.kind === 'job'); if (!runOf(id)) setMessages(fromStored(messages)); setVariants(variants); setPersonaId(conversation.personaId);
      if (conversation.projectId) api.getProject(conversation.projectId).then((project) => { if (!cancelled) setProjectName(project.project.name); }).catch(() => {});
    }).catch((e: Error) => { if (!cancelled) setMessages([{ id: 'err', conversationId: id, role: 'assistant', content: '⚠️ ' + e.message, createdAt: '' }]); });
    return () => { cancelled = true; voice.cancelSpeak(); };
  }, [id, voice.cancelSpeak, live.stop]);

  // La réponse continue hors de cette vue : on suit ses messages et son état tant qu'on est ici.
  useEffect(() => {
    const unsubscribe = subscribeRun(id, (m, running) => { setMessages(m); setBusy(running); });
    const run = runOf(id);
    if (run) setMessages(run.messages);
    return unsubscribe;
  }, [id]);

  // Messages added from elsewhere (Telegram): reload, unless this page is itself streaming an answer.
  useEffect(() => {
    if (!reloadKey || busy) return;
    api.getConversation(id).then(({ messages, variants }) => { setMessages(fromStored(messages)); setVariants(variants); }).catch(() => {});
  }, [reloadKey]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [messages]);

  const refresh = () => { onTitle().catch(() => {}); };

  /** content null regenerates the last answer. */
  async function send(content: string | ContentPart[] | null, editIndex?: number): Promise<boolean> {
    if (liveActive || runOf(id)) return false;
    voice.cancelSpeak();
    let spoken = '';
    const ac = new AbortController();
    const before = latest.current;
    let start: UiMessage[];
    if (content === null) start = before.slice(0, before.findLastIndex((m) => m.role === 'user') + 1);
    else {
      const user: UiMessage = { id: `local-${crypto.randomUUID()}`, conversationId: id, role: 'user', content, createdAt: new Date().toISOString() };
      start = [...(editIndex === undefined ? before : truncateAtUser(before, editIndex)), user];
    }
    // The run lives in runs.ts: it goes on if the user switches conversation, and only Stop ends it.
    startRun(id, start, ac);
    let res: Response;
    try {
      res = await api.sendMessage(id, content, model, ac.signal, editIndex);
    } catch (e) {
      // failed before streaming (the server changed nothing): restore the previous messages, show the error, give the text back
      endRun(id, applyEvent(before, { type: 'error', message: (e as Error).message }));
      return false;
    }
    try {
      await readSSE(res, (e) => {
        if (e.type === 'title') refresh();
        if (e.type === 'delta') spoken += e.text;
        updateRun(id, (m) => applyEvent(m, e));
      });
    } catch (e) {
      updateRun(id, (m) => applyEvent(m, { type: 'error', message: (e as Error).message }));
    } finally {
      const last = runOf(id)?.messages ?? start;
      endRun(id, applyEvent(last, { type: 'done', reason: 'stop' })); // clears pending after stop / dropped stream
      refresh();
      api.getConversation(id).then((r) => setVariants(r.variants)).catch(() => {});
      if (autoSpeak && mounted.current) voice.speak(toSpeechText(spoken));
    }
    return true;
  }

  const choosePersona = (pid: number | null) => {
    api.updateConversation(id, { personaId: pid }).then((c) => { setPersonaId(c.personaId); setModel(c.model); })
      .catch((e: Error) => setMessages((m) => applyEvent(m, { type: 'error', message: e.message })));
  };

  const switchVariant = (n: number) => {
    voice.cancelSpeak();
    api.showVariant(id, n).then((r) => { setMessages(fromStored(r.messages)); setVariants(r.variants); })
      .catch((e: Error) => setMessages((m) => applyEvent(m, { type: 'error', message: e.message })));
  };

  let userIndex = -1;
  return (
    <>
      {!readOnly && <div className="chat-head">
        <ModelPicker value={model} onChange={setModel} disabled={busy || liveActive} onModels={setModels} />
        {projectName && <span className="project-context-badge" title={`Conversation du projet ${projectName}`}>Projet : {projectName}</span>}
        {personaId !== null && <span className="persona-badge" title="Persona actif">{personas.find((p) => p.id === personaId)?.name ?? 'Persona'}</span>}
        <div className="chat-head-actions">
          {live.error && <span className="live-voice-error" role="alert">{live.error}</span>}
          {liveActive && (
            <button type="button" className={'icon-btn live-camera-btn' + (live.cameraStream ? ' active' : '')} aria-pressed={!!live.cameraStream}
              aria-label={live.cameraStream ? 'Arrêter la caméra en direct' : 'Montrer la caméra à Marion'} title={live.cameraStream ? 'Arrêter la caméra' : 'Montrer la caméra à Marion pendant la conversation'}
              onClick={() => live.cameraStream ? live.stopCamera() : void live.startCamera()}><IconCamera /></button>
          )}
          <button type="button" className="icon-btn" aria-label="Base de connaissances : ajouter des documents" title="Base de connaissances"
            aria-haspopup="dialog" onClick={() => setKbOpen(true)}><IconBook /></button>
          <button type="button" className={'live-voice-btn' + (liveActive ? ' active' : '') + (live.status === 'speaking' ? ' speaking' : '')}
            disabled={busy || live.status === 'connecting' || voiceElsewhere} title={voiceElsewhere ? 'Une conversation vocale est déjà en cours dans une autre conversation' : undefined} onClick={() => liveActive ? (live.stop(), window.setTimeout(() => { void api.getConversation(id).then((r) => { setMessages(fromStored(r.messages)); setVariants(r.variants); }); refresh(); }, 250)) : void live.start()}
            aria-pressed={liveActive}>
            <span className="live-wave" aria-hidden><IconWave size={16} /></span>
            <span>{live.status === 'connecting' ? 'Connexion vocale…' : live.status === 'listening' ? 'Arrêter la voix' : live.status === 'speaking' ? 'Marion parle · Arrêter' : 'Conversation vocale'}</span>
          </button>
          <button type="button" className="icon-btn chat-options-btn" aria-label="Options de la conversation" title="Options de la conversation" aria-haspopup="dialog" onClick={() => setOptionsOpen(true)}><IconSliders /></button>
        </div>
      </div>}
      <KnowledgeDialog open={kbOpen} onClose={() => setKbOpen(false)} />
      <Dialog open={optionsOpen} title="Options de la conversation" description="Personnalise la façon dont Marion répond dans cette conversation." onClose={() => setOptionsOpen(false)}
        actions={<button type="button" className="primary" onClick={() => setOptionsOpen(false)}>Terminé</button>}>
        <div className="options-grid">
          <section className="option-row">
            <div><strong>Persona</strong><small>Remplace la personnalité de Marion dans cette conversation.</small></div>
            {personas.length > 0 ? (
              <label className="persona-pick"><span className="sr-only">Persona</span>
                <select value={personaId ?? ''} disabled={busy || liveActive} onChange={(e) => choosePersona(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Marion (par défaut)</option>
                  {personas.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            ) : <small className="muted">Aucun persona : créez-en depuis la page Personas.</small>}
          </section>
          {voice.canSpeak && (
            <section className="option-row">
              <div><strong><IconSpeaker size={16} /> Lecture vocale</strong><small>Marion lit ses réponses à voix haute.</small></div>
              <label className="switch"><input type="checkbox" role="switch" checked={autoSpeak} onChange={(e) => toggleSpeak(e.target.checked)} /><span className="switch-track" aria-hidden /><span className="sr-only">Lecture vocale</span></label>
            </section>
          )}
          <section className="option-row">
            <div><strong><IconDownload size={16} /> Exporter</strong><small>{messages.length ? 'Télécharge la conversation.' : 'La conversation est vide.'}</small></div>
            <div className="export">
              <button type="button" className="secondary" disabled={!messages.length || busy || liveActive} onClick={() => download(fileName(title) + '.md', toMarkdown(title, messages), 'text/markdown')}>Exporter .md</button>
              <button type="button" className="secondary" disabled={!messages.length || busy || liveActive} onClick={() => download(fileName(title) + '.json', JSON.stringify({ title, model, messages }, null, 2), 'application/json')}>JSON</button>
            </div>
          </section>
        </div>
      </Dialog>
      <div className={'messages' + (messages.length === 0 ? ' is-empty' : '')} role="log" aria-live="polite">
        {messages.length === 0 && <DotField />}
        {messages.length === 0 && <div className="empty chat-empty"><div className="empty-logo"><Logo size={48} /></div><h2>Que souhaites-tu faire aujourd’hui ?</h2><p>Je suis Marion. Une idée, une question ou un projet : commençons ici.</p>
          <div className="chat-starters" role="list" aria-label="Pour commencer">
            {STARTERS.map((s) => <button key={s} type="button" role="listitem" className="secondary" disabled={busy || liveActive} onClick={() => void send(s)}>{s}</button>)}
          </div></div>}
        {messages.map((m) => {
          const index = m.role === 'user' ? ++userIndex : -1;
          const turn = userIndex; // the exchange this message belongs to: what a branch from here keeps
          return <MessageItem key={m.id} m={m} onDecide={(callId, ok) => api.decideTool(id, callId, ok)} onOpenBrowser={onOpenBrowser}
            onRewrite={m.role === 'assistant' && !busy && !liveActive && !readOnly ? (text, action: RewriteAction) => api.rewriteMessage(id, text, action) : undefined}
            onEdit={index >= 0 && !busy && !liveActive && !readOnly ? (text) => void send(withText(m.content, text), index) : undefined}
            onBranch={onBranch && turn >= 0 && !busy && !liveActive ? () => void api.branchConversation(id, turn).then(onBranch)
              .catch((e: Error) => setMessages((cur) => applyEvent(cur, { type: 'error', message: e.message }))) : undefined} />;
        })}
        {busy && !liveActive && messages.at(-1)?.role === 'user' && (
          <div className="msg assistant pending" aria-hidden><div className="msg-avatar"><Logo size={26} /></div><div className="msg-body"><div className="prose thinking" /></div></div>
        )}
        {!readOnly && !busy && !liveActive && messages.at(-1)?.role === 'assistant' && messages.some((m) => m.role === 'user') && (
          <div className="variant-bar">
            {variants.count > 1 && (
              <span className="variant-nav" role="group" aria-label="Variantes de la réponse">
                <button type="button" className="copy-btn" aria-label="Variante précédente" disabled={variants.index <= 1} onClick={() => switchVariant(variants.index - 1)}><IconChevronLeft size={15} /></button>
                <span aria-live="polite">{variants.index}/{variants.count}</span>
                <button type="button" className="copy-btn" aria-label="Variante suivante" disabled={variants.index >= variants.count} onClick={() => switchVariant(variants.index + 1)}><IconChevronRight size={15} /></button>
              </span>
            )}
            <button type="button" className="copy-btn" onClick={() => void send(null)}><span className="copy-icon" aria-hidden><IconRefresh size={15} /></span><span>Régénérer</span></button>
            <MemorySuggestions conversationId={id} />
          </div>
        )}
        <div ref={bottom} />
      </div>
      {voiceHere && live.cameraStream && <LiveCameraPreview stream={live.cameraStream} />}
      <PlanPanel steps={latestPlan(messages)} />
      {readOnly && <ContinueObjective id={id} onContinued={() => { setReadOnly(false); refresh(); }} />}
      {!readOnly && <Composer busy={busy || liveActive} vision={models.find((m) => m.id === model)?.vision ?? false} voice={voice} onSend={send} suggestImage={(d) => api.suggestImagePrompts(id, d)}
        estimate={(t, signal) => api.estimateMessage(id, t, model, signal)} onStop={() => { if (liveActive) { live.stop(); window.setTimeout(() => { void api.getConversation(id).then((r) => { setMessages(fromStored(r.messages)); setVariants(r.variants); }); refresh(); }, 250); } else void api.stopAnswer(id).catch(() => {}); }} />}
    </>
  );
}

/** Aperçu de la caméra partagée avec Marion pendant la conversation vocale. */
/** Bottom bar of a finished objective: it is read-only until the user chooses to keep talking to it. */
function ContinueObjective({ id, onContinued }: { id: string; onContinued(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const continueChat = async () => {
    setBusy(true);
    setError('');
    try { await api.continueConversation(id); onContinued(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Impossible de continuer la discussion.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="continue-bar">
      <p>Objectif terminé : la discussion est en lecture seule.</p>
      <button type="button" className="primary" disabled={busy} onClick={() => void continueChat()}>{busy ? 'Ouverture…' : 'Continuer la discussion'}</button>
      {error && <p role="alert" className="continue-error">{error}</p>}
    </div>
  );
}

function LiveCameraPreview({ stream }: { stream: MediaStream }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (video.current) video.current.srcObject = stream; }, [stream]);
  return <video ref={video} className="live-camera-preview" autoPlay muted playsInline aria-label="Aperçu de ta caméra partagée avec Marion" />;
}

const MARK = { done: '✓', doing: '◐', todo: '○' } as const;

/** Marion's current plan, ticked as she goes. */
function PlanPanel({ steps }: { steps: PlanStep[] | null }) {
  if (!steps) return null;
  const done = steps.filter((s) => s.status === 'done').length;
  return (
    <details className="plan-panel" open={done < steps.length || undefined}>
      <summary><span className="plan-title">Plan de Marion</span> <span className="plan-progress" aria-hidden><span style={{ width: `${(done / steps.length) * 100}%` }} /></span> <span className="tool-status">{done === steps.length ? 'terminé' : `${done}/${steps.length}`}</span></summary>
      <ol>
        {steps.map((s, i) => (
          <li key={i} className={s.status}><span className="plan-mark" aria-hidden>{MARK[s.status]}</span> {s.text}
            <span className="sr-only">{s.status === 'done' ? ' (fait)' : s.status === 'doing' ? ' (en cours)' : ' (à faire)'}</span></li>
        ))}
      </ol>
    </details>
  );
}

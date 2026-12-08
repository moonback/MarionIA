import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../../../server/src/types.ts';
import * as api from '../api.ts';
import { cleanMcp, parseCap } from '../settingsForm.ts';
import { ModelPicker } from '../components/ModelPicker.tsx';
import { Backups } from '../components/Backups.tsx';
import { UpdateSettings } from '../components/UpdateSettings.tsx';
import { Knowledge } from '../components/Knowledge.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { McpServers } from '../components/McpServers.tsx';
import { TelegramSettings } from '../components/TelegramSettings.tsx';
import { MailSettings } from '../components/MailSettings.tsx';
import { loadSpeechPrefs, saveSpeechPrefs, SPEECH_LANGS, type SpeechPrefs } from '../speech.ts';
import { runningIds, subscribeRunning } from '../runs.ts';
import { useTheme, type Theme } from '../hooks/useTheme.ts';

const SECTIONS = [
  ['settings-appearance', 'Apparence'],
  ['settings-general', 'Général'],
  ['settings-voice', 'Voix'],
  ['settings-speech', 'Lecture'],
  ['settings-telegram', 'Telegram'],
  ['settings-mail', 'Messagerie'],
  ['settings-advanced', 'Modèles et coûts'],
  ['settings-knowledge', 'Base de connaissances'],
  ['settings-integrations', 'Outils et intégrations'],
  ['settings-backups', 'Sauvegardes'],
  ['settings-update', 'Mise à jour'],
  ['settings-data', 'Données'],
] as const;
/** Tabs whose controls are saved by the « Enregistrer » bar; the others apply immediately. */
const FORM_SECTIONS: string[] = ['settings-general', 'settings-voice', 'settings-telegram', 'settings-advanced', 'settings-knowledge', 'settings-integrations'];
/** Only the active tab's panel is shown; the others stay mounted so unsaved edits survive tab changes. */
const ActiveTabContext = createContext('');

const THEMES: [Theme, string, string][] = [
  ['auto', 'Automatique', 'Suit le système'],
  ['light', 'Clair', 'Fond blanc'],
  ['dark', 'Sombre', 'Fond sombre'],
];

/** Theme choice: applies immediately, like the theme menu in the sidebar. */
function AppearanceSettings() {
  const [theme, setTheme] = useTheme();
  return (
    <div className="setting-block">
      <span className="setting-text"><span className="setting-title">Thème</span><small>Clair, sombre, ou selon le réglage de ton système. Enregistré sur cet appareil.</small></span>
      <div className="theme-cards" role="radiogroup" aria-label="Thème">
        {THEMES.map(([value, label, hint]) => (
          <button key={value} type="button" role="radio" aria-checked={theme === value} className="theme-card" onClick={() => setTheme(value)}>
            <span className={`theme-swatch ${value}`} aria-hidden="true" />
            <span className="theme-card-label">{label}</span>
            <small>{hint}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

const VOICES = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'];

/** One setting: title and help on the left, control on the right (stacked on narrow screens). */
function Row({ title, help, children, label = true }: { title: ReactNode; help?: ReactNode; children: ReactNode; label?: boolean }) {
  const body = <>
    <span className="setting-text"><span className="setting-title">{title}</span>{help && <small>{help}</small>}</span>
    <span className="setting-control">{children}</span>
  </>;
  // ModelPicker is a button, not a labelable control: those rows use a plain div.
  return label ? <label className="setting-row">{body}</label> : <div className="setting-row">{body}</div>;
}

/** Read-aloud preferences (browser speech synthesis): stored on this device, applied immediately. */
function SpeechSettings() {
  const [prefs, setPrefs] = useState<SpeechPrefs>(loadSpeechPrefs);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    const synth: SpeechSynthesis | undefined = (globalThis as any).speechSynthesis;
    if (!synth) return;
    const load = () => setVoices(synth.getVoices());
    load();
    synth.addEventListener('voiceschanged', load); // Chrome loads voices asynchronously
    return () => synth.removeEventListener('voiceschanged', load);
  }, []);
  const update = (p: Partial<SpeechPrefs>) => { const next = { ...prefs, ...p }; setPrefs(next); saveSpeechPrefs(next); };
  const langVoices = voices.filter((v) => v.lang.toLowerCase().startsWith(prefs.lang.slice(0, 2).toLowerCase()));
  return (
    <>
      <Row title="Langue de lecture" help="Langue utilisée pour lire les réponses à voix haute.">
        <select value={prefs.lang} onChange={(e) => update({ lang: e.target.value, voice: '' })}>
          {SPEECH_LANGS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </Row>
      <Row title="Voix" help={langVoices.length ? 'Voix de cet appareil. « Automatique » prend la première voix de la langue.' : 'Aucune voix installée pour cette langue sur cet appareil.'}>
        <select value={prefs.voice} disabled={!langVoices.length} onChange={(e) => update({ voice: e.target.value })}>
          <option value="">Automatique</option>
          {langVoices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}
        </select>
      </Row>
      <Row title={<>Vitesse <output className="setting-value">{prefs.rate.toFixed(1)}×</output></>} help="De 0,5× (lent) à 2× (rapide).">
        <input type="range" min={0.5} max={2} step={0.1} value={prefs.rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
      </Row>
    </>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro: string; children: ReactNode }) {
  const active = useContext(ActiveTabContext);
  return (
    <section id={id} className="settings-section" hidden={active !== id} aria-labelledby={`${id}-title`}>
      <header className="settings-section-head"><h2 id={`${id}-title`}>{title}</h2><p>{intro}</p></header>
      {children}
    </section>
  );
}

export function SettingsPage({ onConversationsCleared }: { onConversationsCleared?(): void } = {}) {
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [cleared, setCleared] = useState<string | null>(null);
  const clearAll = () => {
    setClearing(true); setClearError(null);
    api.clearConversations().then(({ deleted }) => {
      setClearOpen(false);
      setCleared(`${deleted} conversation${deleted > 1 ? 's' : ''} supprimée${deleted > 1 ? 's' : ''}.`);
      onConversationsCleared?.();
    }).catch((e: Error) => setClearError(e.message)).finally(() => setClearing(false));
  };
  const running = useSyncExternalStore(subscribeRunning, runningIds);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const resetAll = () => {
    setResetting(true); setResetError(null);
    api.factoryReset().then(() => {
      // Everything reloads from the reset data: settings, lists, the open conversation.
      window.location.reload();
    }).catch((e: Error) => { setResetError(e.message); setResetting(false); });
  };
  const [s, setS] = useState<Settings | null>(null);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [version, setVersion] = useState(0);
  const [capRaw, setCapRaw] = useState('');
  const [tools, setTools] = useState<{ name: string; description: string; confirm?: boolean; autonomous?: boolean }[]>([]);
  const [active, setActive] = useState<string>(SECTIONS[0][0]);
  useEffect(() => { api.getSettings().then((r) => { setS(r); setCapRaw(String(r.dailyCostCap)); }).catch((e: Error) => setGeneral(e.message)); }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const load = () => api.listTools().then((items) => {
      if (!alive) return;
      setTools(items);
      return api.getMcpStatus().then((status) => {
        if (alive && status.some((server) => server.status === 'connecting')) timer = setTimeout(load, 1500);
      });
    }).catch(() => {});
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [version]);
  if (!s) return general ? <div className="banner" role="alert">{general}</div> : <p className="empty">Chargement…</p>;

  const touch = () => { setSaved(false); setDirty(true); };
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => { setS({ ...s, [k]: v }); touch(); setErrors((e) => ({ ...e, [k]: undefined })); };
  const err = (k: string) => errors[k] && <div className="field-error" role="alert">{errors[k]}</div>;
  const save = () => {
    setErrors({}); setGeneral(null);
    const cap = parseCap(capRaw);
    if ('error' in cap) { setErrors({ dailyCostCap: cap.error }); return; }
    // telegramChats is managed by the Telegram panel (pairing, removal): never resend a stale copy.
    const { telegramChats: _chats, ...rest } = s;
    api.putSettings({ ...rest, dailyCostCap: cap.value, mcpServers: cleanMcp(s.mcpServers), knowledgeDir: s.knowledgeDir.trim() }).then((r) => { setS(r); setCapRaw(String(r.dailyCostCap)); setSaved(true); setDirty(false); setVersion((v) => v + 1); }).catch((e: Error & { field?: string }) => {
      if (e.field) setErrors({ [e.field]: e.message }); else setGeneral(e.message);
    });
  };

  return (
    <ActiveTabContext.Provider value={active}>
    <div className="memory-page settings-page app-settings-page">
      <nav className="settings-tabs" aria-label="Sections des réglages">
        {SECTIONS.map(([id, label]) => (
          <button key={id} type="button" aria-current={active === id ? 'true' : undefined} onClick={() => setActive(id)}>{label}</button>
        ))}
      </nav>
      <div className="settings-content">
        <Section id="settings-appearance" title="Apparence" intro="Le thème de l'application et la façon dont elle s'affiche sur cet appareil.">
          <AppearanceSettings />
        </Section>
        <form className="settings-form" aria-label="Réglages de Marion" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {general && <div className="banner" role="alert">{general}</div>}

          <Section id="settings-general" title="Général" intro="La personnalité de Marion et les modèles utilisés pour discuter.">
            <label className="setting-block">
              <span className="setting-block-head">
                <span className="setting-title">Personnalité</span>
                <button type="button" className="secondary" onClick={(e) => { e.preventDefault(); set('persona', DEFAULT_SETTINGS.persona); }}>Réinitialiser</button>
              </span>
              <textarea rows={6} value={s.persona} onChange={(e) => set('persona', e.target.value)} aria-invalid={!!errors.persona} />
              {err('persona')}
            </label>
            <Row label={false} title="Modèle par défaut" help="Utilisé pour les nouvelles conversations.">
              <ModelPicker value={s.defaultModel} onChange={(v) => set('defaultModel', v)} />{err('defaultModel')}
            </Row>
            <Row label={false} title="Modèle utilitaire" help="Pour les petites tâches : titres, résumés, extraction de souvenirs.">
              <ModelPicker value={s.utilityModel} onChange={(v) => set('utilityModel', v)} />{err('utilityModel')}
            </Row>
          </Section>

          <Section id="settings-voice" title="Conversation vocale" intro="Gemini Live : le modèle, la voix et la façon dont Marion détecte tes tours de parole.">
            <Row title="Modèle vocal" help="Gemini 4 Live utilise le mode rapide par défaut, sans réflexion avancée.">
              <select value={s.liveVoiceModel} onChange={(e) => set('liveVoiceModel', e.target.value as Settings['liveVoiceModel'])}>
                <option value="gemini-3.8-live">Gemini 3.8 Live</option>
                <option value="gemini-4-live">Gemini 4 Live</option>
              </select>
              {err('liveVoiceModel')}
            </Row>
            <Row title="Voix de Marion" help="La voix utilisée pour les réponses audio.">
              <select value={s.liveVoiceName} onChange={(e) => set('liveVoiceName', e.target.value)}>
                {VOICES.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
              {err('liveVoiceName')}
            </Row>
            <label className="setting-block">
              <span className="setting-block-head">
                <span className="setting-title">Instructions système du mode vocal</span>
                <button type="button" className="secondary" onClick={(e) => { e.preventDefault(); set('voiceInstructions', DEFAULT_SETTINGS.voiceInstructions); }}>Réinitialiser</button>
              </span>
              <textarea rows={10} value={s.voiceInstructions} onChange={(e) => set('voiceInstructions', e.target.value)} aria-invalid={!!errors.voiceInstructions} />
              {err('voiceInstructions')}
            </label>
            <Row title={<>Silence avant la réponse <output className="setting-value">{s.voiceSilenceDurationMs} ms</output></>}
              help="Court : Marion répond plus vite. Long : elle te laisse finir tes phrases.">
              <input type="range" min={250} max={2000} step={50} value={s.voiceSilenceDurationMs}
                onChange={(e) => set('voiceSilenceDurationMs', Number(e.target.value))} />
              {err('voiceSilenceDurationMs')}
            </Row>
            <Row title="Début de la parole" help="Sensibilité de la détection quand tu commences à parler.">
              <select value={s.voiceStartSensitivity} onChange={(e) => set('voiceStartSensitivity', e.target.value as Settings['voiceStartSensitivity'])}>
                <option value="LOW">Faible — ignore les bruits faibles</option>
                <option value="HIGH">Élevée — capte les voix discrètes</option>
              </select>
              {err('voiceStartSensitivity')}
            </Row>
            <Row title="Fin de la parole" help="Sensibilité de la détection quand tu t'arrêtes.">
              <select value={s.voiceEndSensitivity} onChange={(e) => set('voiceEndSensitivity', e.target.value as Settings['voiceEndSensitivity'])}>
                <option value="LOW">Faible — tolère les pauses</option>
                <option value="HIGH">Élevée — termine plus vite</option>
              </select>
              {err('voiceEndSensitivity')}
            </Row>
          </Section>

          <Section id="settings-speech" title="Lecture vocale" intro="La voix, la vitesse et la langue utilisées pour lire les réponses de Marion. Enregistré immédiatement sur cet appareil.">
            <SpeechSettings />
          </Section>

          <Section id="settings-telegram" title="Telegram" intro="Discute avec Marion depuis ton téléphone. Les messages passent par les serveurs de Telegram (pas de chiffrement de bout en bout).">
            <Row title="Activer Marion sur Telegram" help="Appliqué à l'enregistrement des réglages.">
              <span className="switch"><input type="checkbox" role="switch" checked={s.telegramEnabled} onChange={(e) => set('telegramEnabled', e.target.checked)} /><span className="switch-track" aria-hidden="true" /></span>
              {err('telegramEnabled')}
            </Row>
            <Row label={false} title="Modèle des conversations Telegram" help="Par défaut : le modèle par défaut.">
              <ModelPicker value={s.telegramModel || s.defaultModel} onChange={(v) => set('telegramModel', v === s.defaultModel ? '' : v)} />
              {err('telegramModel')}
            </Row>
            <Row title="Transcription des messages vocaux" help="Identifiant OpenRouter d'un modèle audio (OGG). Facturé et compté dans le plafond journalier.">
              <input value={s.telegramTranscriptionModel} onChange={(e) => set('telegramTranscriptionModel', e.target.value.trim())}
                placeholder="vide = vocaux désactivés" aria-invalid={!!errors.telegramTranscriptionModel} />
              {err('telegramTranscriptionModel')}
            </Row>
            <TelegramSettings version={version} />
          </Section>

          <Section id="settings-mail" title="Messagerie" intro="Connecte les boîtes mail de Marion avec IMAP et SMTP.">
          <MailSettings />
        </Section>
        <Section id="settings-advanced" title="Modèles et coûts" intro="Recherche dans la mémoire, créativité des réponses, budget quotidien et budgets mensuels.">
            <Row title="Modèle d'embeddings" help="Recherche par le sens dans la mémoire. Vide = recherche par mots-clés seulement. Les souvenirs sont envoyés à ce modèle pour être indexés.">
              <input value={s.embeddingModel} onChange={(e) => set('embeddingModel', e.target.value.trim())} list="embedding-models"
                placeholder="vide = mots-clés seulement" aria-invalid={!!errors.embeddingModel} />
              <datalist id="embedding-models">
                {['openai/text-embedding-3-small', 'qwen/qwen3-embedding-8b', 'baai/bge-m3', 'nvidia/nemotron-3.5-embed-1b:free'].map((m) => <option key={m} value={m} />)}
              </datalist>
              {err('embeddingModel')}
            </Row>
            <Row title="Génération d'images" help="Modèle OpenRouter capable de créer des images, par ex. google/gemini-2.5-flash-image. Vide = désactivée. Facturé et compté dans le plafond journalier.">
              <input value={s.imageModel} onChange={(e) => set('imageModel', e.target.value.trim())}
                placeholder="vide = désactivée" aria-invalid={!!errors.imageModel} />
              {err('imageModel')}
            </Row>
            <Row title={<>Température <output className="setting-value">{s.temperature}</output></>} help="Bas : réponses précises et constantes. Haut : plus créatives.">
              <input type="range" min={0} max={2} step={0.1} value={s.temperature} onChange={(e) => set('temperature', Number(e.target.value))} />
              {err('temperature')}
            </Row>
            <Row title="Plafond de coût journalier" help={capRaw.trim() !== '' && Number(capRaw) === 0 ? '0 = exécutions autonomes désactivées.' : 'En dollars US. Au-delà, les tâches autonomes s’arrêtent.'}>
              <span className="input-affix">
                <input type="number" min={0} step={0.1} value={capRaw} onChange={(e) => { setCapRaw(e.target.value); touch(); setErrors((x) => ({ ...x, dailyCostCap: undefined })); }} aria-invalid={!!errors.dailyCostCap} />
                <span aria-hidden="true">USD</span>
              </span>
              {err('dailyCostCap')}
            </Row>
            <Row title="Plafond de coût mensuel" help="En dollars US, pour le mois en cours. Alertes à 50, 80 et 100 % ; une fois atteint, plus aucune requête jusqu’au mois suivant. 0 = pas de plafond.">
              <span className="input-affix">
                <input type="number" min={0} step={1} value={s.monthlyCostCap} onChange={(e) => set('monthlyCostCap', Math.max(0, Number(e.target.value) || 0))} aria-invalid={!!errors.monthlyCostCap} />
                <span aria-hidden="true">USD</span>
              </span>
              {err('monthlyCostCap')}
            </Row>
            <Row label={false} title="Plafonds mensuels par modèle" help="Un modèle qui atteint son plafond est refusé ; les autres restent utilisables. Mêmes alertes à 50, 80 et 100 %.">
              <span className="model-caps">
                {s.modelMonthlyCaps.map((c, i) => (
                  <span key={i} className="input-row">
                    <input value={c.model} placeholder="ex. openai/gpt-5-mini" aria-label={`Modèle du plafond ${i + 1}`}
                      onChange={(e) => set('modelMonthlyCaps', s.modelMonthlyCaps.map((x, j) => (j === i ? { ...x, model: e.target.value.trim() } : x)))} />
                    <span className="input-affix">
                      <input type="number" min={0.01} step={0.5} value={c.cap} aria-label={`Plafond mensuel de ${c.model || `ce modèle (${i + 1})`}`}
                        onChange={(e) => set('modelMonthlyCaps', s.modelMonthlyCaps.map((x, j) => (j === i ? { ...x, cap: Number(e.target.value) } : x)))} />
                      <span aria-hidden="true">USD</span>
                    </span>
                    <button type="button" className="icon-btn" aria-label={`Retirer le plafond de ${c.model || 'ce modèle'}`}
                      onClick={() => set('modelMonthlyCaps', s.modelMonthlyCaps.filter((_, j) => j !== i))}>×</button>
                  </span>
                ))}
                <button type="button" className="secondary"
                  onClick={() => set('modelMonthlyCaps', [...s.modelMonthlyCaps, { model: s.modelMonthlyCaps.some((c) => c.model === s.defaultModel) ? '' : s.defaultModel, cap: 5 }])}>＋ Ajouter un plafond</button>
              </span>
              {err('modelMonthlyCaps')}
            </Row>
          </Section>

          <Section id="settings-knowledge" title="Base de connaissances" intro="Marion cherche dans les documents d'un dossier local (textes, Markdown, PDF, Word…) et cite ses sources.">
            <Row title="Dossier" help="Chemin complet, par exemple C:\Users\moi\Documents\Notes. Les passages sont envoyés au modèle d'embeddings pour être indexés (5 000 passages max). Vide = désactivée.">
              <input value={s.knowledgeDir} onChange={(e) => set('knowledgeDir', e.target.value)} placeholder="vide = désactivée"
                spellCheck={false} aria-invalid={!!errors.knowledgeDir} />
              {err('knowledgeDir')}
            </Row>
            <Knowledge dirty={dirty} version={version} />
          </Section>

          <Section id="settings-integrations" title="Outils et intégrations" intro="Les outils qui demandent ton accord et les serveurs MCP connectés.">
            <fieldset className="confirm-tools">
              <legend>Autorisations des outils</legend>
              <p>Choisis le comportement de chaque outil. « Automatique » ignore la demande de confirmation, y compris pour les actions sensibles. « Interdit » bloque toujours l'exécution. Les tâches planifiées restent limitées aux outils déclarés sûrs pour le mode autonome.</p>
              {tools.map((t) => {
                const mode = s.toolApprovalModes[t.name] ?? (t.confirm || s.confirmTools.includes(t.name) ? 'ask' : 'auto');
                return (
                  <label key={t.name}>
                    <span><code>{t.name}</code><small>{t.description}</small></span>
                    <select aria-label={`Autorisation pour ${t.name}`} value={mode}
                      onChange={(e) => set('toolApprovalModes', { ...s.toolApprovalModes, [t.name]: e.target.value as 'ask' | 'auto' | 'deny' })}>
                      <option value="ask">Toujours demander</option>
                      <option value="auto">Accepter automatiquement</option>
                      <option value="deny">Interdire</option>
                    </select>
                  </label>
                );
              })}
              {err('toolApprovalModes')}
            </fieldset>
            <McpServers value={s.mcpServers} onChange={(v) => set('mcpServers', v)} version={version} />
            {err('mcpServers')}
          </Section>

          <div className={`settings-save${dirty ? ' dirty' : ''}`} hidden={!FORM_SECTIONS.includes(active)}>
            <span className="settings-save-state" role="status">
              {dirty ? 'Modifications non enregistrées' : saved ? 'Modifications enregistrées' : 'Tout est à jour'}
            </span>
            <button type="submit" className="primary" disabled={!dirty}>Enregistrer</button>
          </div>
        </form>
        <Section id="settings-backups" title="Sauvegardes" intro="Crée, restaure ou supprime des sauvegardes. Ces actions s'appliquent tout de suite, sans passer par Enregistrer.">
          <Backups />
        </Section>
        <Section id="settings-update" title="Mise à jour" intro="Marion se met à jour depuis les releases publiées sur GitHub (moonback/MarionIA). Les mises à jour s'appliquent tout de suite, sans passer par Enregistrer.">
          <UpdateSettings />
        </Section>
        <Section id="settings-data" title="Données" intro="Ces actions s'appliquent tout de suite, sans passer par Enregistrer.">
          <div className="setting-row">
            <span className="setting-text">
              <span className="setting-title">Effacer toutes les conversations</span>
              <small>Supprime toutes les conversations (archivées et Telegram comprises) et leurs messages. La mémoire, les tâches, la base de connaissances et l'historique des tâches planifiées sont conservés.</small>
            </span>
            <span className="setting-control">
              <button type="button" className="secondary" onClick={() => { setCleared(null); setClearError(null); setClearOpen(true); }}>Tout effacer…</button>
              {cleared && <small role="status">{cleared}</small>}
            </span>
          </div>
          <div className="setting-row">
            <span className="setting-text">
              <span className="setting-title">Remettre aux valeurs d’usine</span>
              <small>Efface toutes les conversations, la mémoire, les tâches, les projets, les personas, les prompts, les tâches planifiées, les notifications et le workspace, et remet tous les réglages par défaut. Une sauvegarde de l’état actuel est créée avant : elle se restaure dans Sauvegardes. Le dossier de ta base de connaissances et ta clé d’accès ne sont pas touchés.</small>
            </span>
            <span className="setting-control">
              <button type="button" className="danger-btn" disabled={running.length > 0} title={running.length ? 'Attends la fin des réponses en cours' : undefined}
                onClick={() => { setResetError(null); setResetOpen(true); }}>Remettre à zéro…</button>
            </span>
          </div>
        </Section>
        <Dialog open={clearOpen} size="sm" title="Effacer toutes les conversations ?" onClose={() => !clearing && setClearOpen(false)}
          description="Toutes les conversations et leurs messages seront supprimés définitivement. Une sauvegarde permet de revenir en arrière si tu en as fait une."
          actions={<>
            <button type="button" className="secondary" disabled={clearing} onClick={() => setClearOpen(false)}>Annuler</button>
            <button type="button" className="danger-btn" disabled={clearing} onClick={clearAll}>{clearing ? 'Suppression…' : 'Tout effacer'}</button>
          </>}>
          {clearError && <div className="field-error" role="alert">{clearError}</div>}
        </Dialog>
        <Dialog open={resetOpen} size="sm" title="Remettre aux valeurs d’usine ?" onClose={() => !resetting && setResetOpen(false)}
          description="Toutes tes données seront effacées et les réglages remis par défaut. Une sauvegarde de l’état actuel sera créée avant, dans Sauvegardes."
          actions={<>
            <button type="button" className="secondary" disabled={resetting} onClick={() => setResetOpen(false)}>Annuler</button>
            <button type="button" className="danger-btn" disabled={resetting} onClick={resetAll}>{resetting ? 'Réinitialisation…' : 'Remettre à zéro'}</button>
          </>}>
          {resetError && <div className="field-error" role="alert">{resetError}</div>}
        </Dialog>
      </div>
    </div>
    </ActiveTabContext.Provider>
  );
}

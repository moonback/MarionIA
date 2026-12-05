import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../../../server/src/types.ts';
import * as api from '../api.ts';
import { cleanMcp, parseCap } from '../settingsForm.ts';
import { ModelPicker } from '../components/ModelPicker.tsx';
import { Backups } from '../components/Backups.tsx';
import { McpServers } from '../components/McpServers.tsx';
import { TelegramSettings } from '../components/TelegramSettings.tsx';

export function SettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [version, setVersion] = useState(0);
  const [capRaw, setCapRaw] = useState('');
  const [tools, setTools] = useState<{ name: string; description: string }[]>([]);
  useEffect(() => { api.getSettings().then((r) => { setS(r); setCapRaw(String(r.dailyCostCap)); }).catch((e: Error) => setGeneral(e.message)); }, []);
  useEffect(() => { api.listTools().then(setTools).catch(() => {}); }, []);
  if (!s) return general ? <div className="banner" role="alert">{general}</div> : <p className="empty">Chargement…</p>;

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => { setS({ ...s, [k]: v }); setSaved(false); setErrors((e) => ({ ...e, [k]: undefined })); };
  const err = (k: string) => errors[k] && <div className="field-error" role="alert">{errors[k]}</div>;
  const save = () => {
    setErrors({}); setGeneral(null);
    const cap = parseCap(capRaw);
    if ('error' in cap) { setErrors({ dailyCostCap: cap.error }); return; }
    // telegramChats is managed by the Telegram panel (pairing, removal): never resend a stale copy.
    const { telegramChats: _chats, ...rest } = s;
    api.putSettings({ ...rest, dailyCostCap: cap.value, mcpServers: cleanMcp(s.mcpServers) }).then((r) => { setS(r); setCapRaw(String(r.dailyCostCap)); setSaved(true); setVersion((v) => v + 1); }).catch((e: Error & { field?: string }) => {
      if (e.field) setErrors({ [e.field]: e.message }); else setGeneral(e.message);
    });
  };

  return (
    <div className="memory-page settings-page app-settings-page">
    <form className="settings-form" aria-label="Réglages de Marion" onSubmit={(e) => { e.preventDefault(); save(); }}>
      {general && <div className="banner" role="alert">{general}</div>}
      <nav className="settings-tabs" aria-label="Sections des réglages"><a href="#settings-general">Général</a><a href="#settings-voice">Voix</a><a href="#settings-telegram">Telegram</a><a href="#settings-advanced">Modèles et coûts</a><a href="#settings-integrations">Outils et intégrations</a><a href="#settings-backups">Sauvegardes</a></nav>
      <section id="settings-general" className="settings-section"><h2>Général</h2>
      <label>Personnalité
        <textarea rows={6} value={s.persona} onChange={(e) => set('persona', e.target.value)} aria-invalid={!!errors.persona} />
        {err('persona')}
        <button type="button" onClick={() => set('persona', DEFAULT_SETTINGS.persona)}>Réinitialiser</button>
      </label>
      <div>Modèle par défaut <ModelPicker value={s.defaultModel} onChange={(v) => set('defaultModel', v)} />{err('defaultModel')}</div>
      <div>Modèle utilitaire <ModelPicker value={s.utilityModel} onChange={(v) => set('utilityModel', v)} />{err('utilityModel')}</div>
      </section>
      <section id="settings-voice" className="settings-section"><h2>Conversation vocale</h2>
      <fieldset className="confirm-tools voice-settings">
        <legend>Conversation vocale (Gemini Live)</legend>
        <label>Modèle vocal
          <select value={s.liveVoiceModel} onChange={(e) => set('liveVoiceModel', e.target.value as Settings['liveVoiceModel'])}>
            <option value="gemini-3.8-live">Gemini 3.8 Live</option>
            <option value="gemini-4-live">Gemini 4 Live</option>
          </select>
          <small>Gemini 4 Live utilise le mode rapide par défaut. Les paramètres de réflexion avancée ne sont pas activés.</small>
          {err('liveVoiceModel')}
        </label>
        <label>Voix de Marion
          <select value={s.liveVoiceName} onChange={(e) => set('liveVoiceName', e.target.value)}>
            <option value="Zephyr">Zephyr</option>
            <option value="Puck">Puck</option>
            <option value="Charon">Charon</option>
            <option value="Kore">Kore</option>
            <option value="Fenrir">Fenrir</option>
            <option value="Leda">Leda</option>
            <option value="Orus">Orus</option>
            <option value="Aoede">Aoede</option>
            <option value="Callirrhoe">Callirrhoe</option>
            <option value="Autonoe">Autonoe</option>
            <option value="Enceladus">Enceladus</option>
            <option value="Iapetus">Iapetus</option>
            <option value="Umbriel">Umbriel</option>
            <option value="Algieba">Algieba</option>
            <option value="Despina">Despina</option>
            <option value="Erinome">Erinome</option>
            <option value="Algenib">Algenib</option>
            <option value="Rasalgethi">Rasalgethi</option>
            <option value="Laomedeia">Laomedeia</option>
            <option value="Achernar">Achernar</option>
            <option value="Alnilam">Alnilam</option>
            <option value="Schedar">Schedar</option>
            <option value="Gacrux">Gacrux</option>
            <option value="Pulcherrima">Pulcherrima</option>
            <option value="Achird">Achird</option>
            <option value="Zubenelgenubi">Zubenelgenubi</option>
            <option value="Vindemiatrix">Vindemiatrix</option>
            <option value="Sadachbia">Sadachbia</option>
            <option value="Sadaltager">Sadaltager</option>
            <option value="Sulafat">Sulafat</option>
          </select>
          <small>Choisit la voix utilisée pour les réponses audio.</small>
          {err('liveVoiceName')}
        </label>
        <label>Temps de silence avant la réponse : {s.voiceSilenceDurationMs} ms
          <input type="range" min={250} max={2000} step={50} value={s.voiceSilenceDurationMs}
            onChange={(e) => set('voiceSilenceDurationMs', Number(e.target.value))} />
          <small>Une valeur courte rend Marion plus réactive ; une valeur longue lui laisse davantage de temps pour détecter la fin de ta phrase.</small>
          {err('voiceSilenceDurationMs')}
        </label>
        <label>Sensibilité au début de la parole
          <select value={s.voiceStartSensitivity} onChange={(e) => set('voiceStartSensitivity', e.target.value as Settings['voiceStartSensitivity'])}>
            <option value="LOW">Faible — ignore davantage les bruits faibles</option>
            <option value="HIGH">Élevée — détecte les voix plus discrètes</option>
          </select>
          {err('voiceStartSensitivity')}
        </label>
        <label>Sensibilité à la fin de la parole
          <select value={s.voiceEndSensitivity} onChange={(e) => set('voiceEndSensitivity', e.target.value as Settings['voiceEndSensitivity'])}>
            <option value="LOW">Faible — tolère les pauses</option>
            <option value="HIGH">Élevée — termine plus vite le tour de parole</option>
          </select>
          {err('voiceEndSensitivity')}
        </label>
      </fieldset>
      </section>
      <section id="settings-telegram" className="settings-section"><h2>Telegram</h2>
      <label className="inline-check"><span><input type="checkbox" checked={s.telegramEnabled} onChange={(e) => set('telegramEnabled', e.target.checked)} /> Activer Marion sur Telegram</span>
        <small>Appliqué à l'enregistrement des réglages. Les messages passent par les serveurs de Telegram (pas de chiffrement de bout en bout).</small>
        {err('telegramEnabled')}
      </label>
      <div>Modèle pour les nouvelles conversations Telegram
        <ModelPicker value={s.telegramModel || s.defaultModel} onChange={(v) => set('telegramModel', v === s.defaultModel ? '' : v)} />
        <small>Par défaut : le modèle par défaut.</small>
        {err('telegramModel')}
      </div>
      <label>Modèle de transcription des messages vocaux
        <input value={s.telegramTranscriptionModel} onChange={(e) => set('telegramTranscriptionModel', e.target.value.trim())}
          placeholder="vide = messages vocaux désactivés" aria-invalid={!!errors.telegramTranscriptionModel} />
        {err('telegramTranscriptionModel')}
        <small>Identifiant OpenRouter d'un modèle qui accepte l'audio (format OGG). La transcription est facturée et comptée dans le plafond journalier.</small>
      </label>
      <TelegramSettings version={version} />
      </section>
      <section id="settings-advanced" className="settings-section"><h2>Modèles et coûts</h2>
      <label>Modèle d'embeddings (recherche par le sens dans la mémoire)
        <input value={s.embeddingModel} onChange={(e) => set('embeddingModel', e.target.value.trim())} list="embedding-models"
          placeholder="vide = recherche par mots seulement" aria-invalid={!!errors.embeddingModel} />
        <datalist id="embedding-models">
          {['openai/text-embedding-3-small', 'qwen/qwen3-embedding-8b', 'baai/bge-m3', 'nvidia/nemotron-3.5-embed-1b:free'].map((m) => <option key={m} value={m} />)}
        </datalist>
        {err('embeddingModel')}
        <small>Laisser vide pour ne chercher que par mots-clés. Les souvenirs sont envoyés au modèle choisi pour être indexés.</small>
      </label>
      <label>Température : {s.temperature}
        <input type="range" min={0} max={2} step={0.1} value={s.temperature} onChange={(e) => set('temperature', Number(e.target.value))} />
        {err('temperature')}
      </label>
      <label>Plafond de coût journalier (USD)
        <input type="number" min={0} step={0.1} value={capRaw} onChange={(e) => { setCapRaw(e.target.value); setSaved(false); setErrors((x) => ({ ...x, dailyCostCap: undefined })); }} aria-invalid={!!errors.dailyCostCap} />
        {err('dailyCostCap')}
        {capRaw.trim() !== '' && Number(capRaw) === 0 && <small>0 = exécutions autonomes désactivées</small>}
      </label>
      </section>
      <section id="settings-integrations" className="settings-section"><h2>Outils et intégrations</h2>
      <fieldset className="confirm-tools">
        <legend>Demander avant d'agir</legend>
        <p>Dans une conversation, Marion attend votre accord avant d'utiliser ces outils. Les tâches planifiées, sans personne pour valider, n'ont de toute façon pas accès aux outils d'écriture et de planification.</p>
        {tools.map((t) => (
          <label key={t.name}>
            <input type="checkbox" checked={s.confirmTools.includes(t.name)}
              onChange={(e) => set('confirmTools', e.target.checked ? [...s.confirmTools, t.name] : s.confirmTools.filter((n) => n !== t.name))} />
            <span><code>{t.name}</code><small>{t.description}</small></span>
          </label>
        ))}
        {err('confirmTools')}
      </fieldset>
      <McpServers value={s.mcpServers} onChange={(v) => set('mcpServers', v)} version={version} />
      {err('mcpServers')}
      </section>
      <div className="settings-save"><button type="submit" className="primary">Enregistrer les réglages</button> {saved && <span role="status">Modifications enregistrées</span>}</div>
    </form>
    <section id="settings-backups" className="settings-section settings-backups"><h2>Sauvegardes</h2><Backups /></section>
    </div>
  );
}

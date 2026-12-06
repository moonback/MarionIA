import type { useLiveVoice } from '../hooks/useLiveVoice.ts';

const LABEL: Record<string, string> = { connecting: 'connexion…', listening: 'à l’écoute', speaking: 'Marion parle', error: 'erreur' };

/** Barre affichée tant que la voix tourne, sur n'importe quelle page : revenir à la conversation, couper la caméra ou arrêter. */
export function VoiceBar({ live, title, onReturn }: { live: ReturnType<typeof useLiveVoice>; title: string; onReturn(): void }) {
  return (
    <div className="voice-bar" role="status" aria-live="polite">
      <span className={'voice-bar-dot ' + live.status} aria-hidden />
      <span className="voice-bar-text"><strong>Conversation vocale</strong> · {LABEL[live.status] ?? live.status} · <span className="voice-bar-title">{title}</span></span>
      <div className="voice-bar-actions">
        {live.cameraStream && <button type="button" className="secondary" onClick={() => live.stopCamera()}>Couper la caméra</button>}
        <button type="button" className="secondary" onClick={onReturn}>Revenir à la conversation</button>
        <button type="button" className="secondary" onClick={() => live.stop()}>Arrêter la voix</button>
      </div>
    </div>
  );
}

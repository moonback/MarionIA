import { useRef, useState } from 'react';
import { fileToDataUrl, MAX_IMAGES, toContent } from '../images.ts';
import type { Voice } from '../hooks/useVoice.ts';
import type { ContentPart } from '../../../server/src/types.ts';

type Props = { busy: boolean; vision: boolean; voice: Voice; onSend(content: string | ContentPart[]): Promise<boolean> | void; onStop(): void };

export function Composer({ busy, vision, voice, onSend, onStop }: Props) {
  const [text, setText] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  const blocked = images.length > 0 && !vision; // model switched to a non-vision one after attaching
  const canSend = (!!text.trim() || images.length > 0) && !blocked;
  const submit = async () => {
    const t = text.trim();
    if (!canSend || busy) return;
    voice.stop();
    setNotice('');
    const imgs = images;
    setText(''); setImages([]);
    if ((await onSend(toContent(t, imgs))) === false) { setText(t); setImages(imgs); }
  };
  const addFiles = async (files: File[]) => {
    const pics = files.filter((f) => f.type.startsWith('image/'));
    if (!vision || !pics.length) return;
    const urls = (await Promise.all(pics.map((f) => fileToDataUrl(f).catch(() => null)))).filter((u): u is string => !!u);
    const room = MAX_IMAGES - images.length;
    setNotice([
      urls.length < pics.length ? "Une image n'a pas pu être lue." : '',
      urls.length > room ? `Maximum ${MAX_IMAGES} images : les autres ont été ignorées.` : '',
    ].filter(Boolean).join(' '));
    setImages((cur) => [...cur, ...urls].slice(0, MAX_IMAGES));
  };
  const dictate = () => {
    if (voice.listening) return voice.stop();
    const base = text ? text.trimEnd() + ' ' : '';
    voice.start((t) => setText(base + t));
  };
  return (
    <form
      className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); addFiles([...e.dataTransfer.files]); }}
    >
      {images.length > 0 && (
        <div className="thumbs">
          {images.map((u, i) => (
            <span key={i} className="thumb">
              <img src={u} alt={`Image jointe ${i + 1}`} />
              <button type="button" aria-label={`Retirer l'image ${i + 1}`} onClick={() => setImages(images.filter((_, j) => j !== i))}>×</button>
            </span>
          ))}
        </div>
      )}
      {(notice || blocked) && <p className="notice" role="status">{blocked ? "Ce modèle n'accepte pas les images : retirez-les ou changez de modèle." : notice}</p>}
      <button
        type="button" className="icon" aria-label="Joindre une image" disabled={!vision || images.length >= MAX_IMAGES}
        title={vision ? 'Joindre une image' : "Ce modèle n'accepte pas les images"} onClick={() => file.current?.click()}
      >📎</button>
      <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <textarea
        rows={1} value={text} placeholder="Écrire à Marion…" aria-label="Message"
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.some((x) => x.type.startsWith('image/'))) { e.preventDefault(); addFiles(f); } }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
      />
      {voice.supported && (
        <button
          type="button" className={'icon' + (voice.listening ? ' listening' : '')} aria-pressed={voice.listening}
          aria-label={voice.listening ? 'Arrêter la dictée' : 'Dicter un message'} title={voice.listening ? 'Écoute en cours…' : 'Dicter un message'} onClick={dictate}
        >🎤</button>
      )}
      {busy
        ? <button type="button" className="stop" onClick={onStop}>Stop</button>
        : <button type="submit" disabled={!canSend}>Envoyer</button>}
    </form>
  );
}

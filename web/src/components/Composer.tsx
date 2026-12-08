import { useEffect, useRef, useState } from 'react';
import { fileToDataUrl, MAX_IMAGES, toContent } from '../images.ts';
import { extractText, kindOf, MAX_FILE_BYTES, MAX_FILES, toAttachment, type Attachment } from '../files.ts';
import type { Voice } from '../hooks/useVoice.ts';
import type { ContentPart } from '../../../server/src/types.ts';
import type { SavedPrompt } from '../../../server/src/routes/prompts.ts';
import type { Estimate } from '../../../server/src/routes/usage.ts';
import { filterPrompts, slashQuery } from '../prompts.ts';
import { filterFiles, filterProjects, mentionAt, projectMentionAt } from '../mentions.ts';
import type { ProjectSummary } from '../api.ts';
import * as api from '../api.ts';
import { IconArrowUp, IconCamera, IconFile, IconMic, IconPaperclip, IconSpark, IconStop, IconX } from './Icons.tsx';
import { Dialog } from './Dialog.tsx';
import { buildImagePrompt, type ImageDetails } from '../imagePrompt.ts';

type Props = {
  busy: boolean; vision: boolean; voice: Voice; onSend(content: string | ContentPart[]): Promise<boolean> | void; onStop(): void;
  /** Rough cost of the message being typed, shown under the field; none without it. */
  estimate?(text: string, signal: AbortSignal): Promise<Estimate>;
  /** Three prompt ideas for an image description; the image dialog offers the button only when it is given. */
  suggestImage?(description: string): Promise<string[]>;
};
const usd = (n: number) => `$${n.toFixed(n >= 1 ? 2 : 4)}`;

const ACCEPT = 'image/*,.pdf,.docx,.txt,.md,.csv,.tsv,.json,.xml,.html,.log,.yaml,.yml,text/*';
const list = (fs: File[]) => fs.map((f) => `« ${f.name} »`).join(', ');
const PLACEHOLDER_IDEAS = [
  'Comment puis-je vous aider ? (/ prompt · @ document · image=description)',
  'Résume ce document en trois points…',
  'image=un chat astronaute sur la lune, style aquarelle',
  'Tape / pour retrouver un prompt enregistré',
  'Tape @ pour citer un document, # pour invoquer un projet',
];
export function Composer({ busy, vision, voice, onSend, onStop, estimate, suggestImage }: Props) {
  const [text, setText] = useState('');
  // Placeholder animé : rotation des suggestions tant que le champ est vide (fondu géré en CSS via data-ph-hidden).
  const [phIndex, setPhIndex] = useState(0);
  const [phShown, setPhShown] = useState(true);
  useEffect(() => {
    if (text) return;
    let hide: number | undefined;
    const rotate = window.setInterval(() => {
      setPhShown(false);
      hide = window.setTimeout(() => { setPhIndex((i) => (i + 1) % PLACEHOLDER_IDEAS.length); setPhShown(true); }, 250);
    }, 5000);
    return () => { window.clearInterval(rotate); if (hide !== undefined) window.clearTimeout(hide); };
  }, [text]);
  // Estimate once typing pauses; the latest estimate function is read from a ref so parent re-renders don't restart the wait.
  const [est, setEst] = useState<Estimate | null>(null);
  const estimateRef = useRef(estimate);
  estimateRef.current = estimate;
  useEffect(() => {
    const t = text.trim();
    setEst(null);
    if (!t || !estimateRef.current) return;
    const ac = new AbortController();
    const timer = window.setTimeout(() => { estimateRef.current?.(t, ac.signal).then(setEst, () => {}); }, 600);
    return () => { window.clearTimeout(timer); ac.abort(); };
  }, [text]);
  const [images, setImages] = useState<string[]>([]);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [reading, setReading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  // "/" at the start of the message opens the saved prompts menu
  const [prompts, setPrompts] = useState<SavedPrompt[]>([]);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const query = slashQuery(text);
  const menuOpen = query !== null && !dismissed;
  const matches = menuOpen ? filterPrompts(prompts, query) : [];
  useEffect(() => { if (query !== null) api.listPrompts().then(setPrompts).catch(() => {}); }, [query !== null]); // fresh list each time it opens
  const area = useRef<HTMLTextAreaElement>(null);
  const pick = (p: SavedPrompt) => { setText(p.content); setDismissed(true); area.current?.focus(); };
  // "@" anywhere in the message opens the knowledge-base documents menu; a chosen document is written as @path.
  const [caret, setCaret] = useState(0);
  const [kbFiles, setKbFiles] = useState<string[]>([]);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const mention = mentionAt(text, caret);
  const mentionOpen = !menuOpen && mention !== null && !mentionDismissed;
  const mentionMatches = mentionOpen && mention ? filterFiles(kbFiles, mention.query) : [];
  const projectMention = !menuOpen && !mentionOpen ? projectMentionAt(text, caret) : null;
  const projectQueryActive = projectMention !== null && !mentionDismissed;
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const projectMatches = projectQueryActive && projectMention ? filterProjects(projects, projectMention.query) : [];
  const projectMentionOpen = projectQueryActive && projectMatches.length > 0;
  useEffect(() => { if (projectQueryActive) api.listProjects().then(setProjects).catch(() => {}); }, [projectQueryActive]);
  useEffect(() => { if (mentionOpen) api.listKnowledgeFiles().then(setKbFiles).catch(() => {}); }, [mentionOpen]);
  const pickProject = (p: ProjectSummary) => {
    if (!projectMention) return;
    const inserted = '#' + p.name + ' ';
    const pos = projectMention.start + inserted.length;
    setText(text.slice(0, projectMention.start) + inserted + text.slice(caret));
    setCaret(pos); setMentionDismissed(true);
    requestAnimationFrame(() => area.current?.setSelectionRange(pos, pos));
  };
  const pickFile = (p: string) => {
    if (!mention) return;
    const pos = mention.start + p.length + 2; // just after "@path "
    setText(text.slice(0, mention.start) + '@' + p + ' ' + text.slice(caret));
    setCaret(pos); setMentionDismissed(true);
    requestAnimationFrame(() => area.current?.setSelectionRange(pos, pos));
  };
  const blocked = images.length > 0 && !vision; // model switched to a non-vision one after attaching
  const canSend = (!!text.trim() || images.length > 0 || files.length > 0) && !blocked && reading === 0;
  const submit = async () => {
    const t = text.trim();
    if (!canSend || busy) return;
    voice.stop();
    setNotice('');
    const imgs = images, docs = files;
    setText(''); setImages([]); setFiles([]);
    if ((await onSend(toContent(t, imgs, docs))) === false) { setText(t); setImages(imgs); setFiles(docs); }
  };

  const addImages = async (pics: File[]): Promise<string[]> => {
    if (!pics.length) return [];
    if (!vision) return ["Ce modèle n'accepte pas les images."];
    const urls = (await Promise.all(pics.map((f) => fileToDataUrl(f).catch(() => null)))).filter((u): u is string => !!u);
    setImages((cur) => [...cur, ...urls].slice(0, MAX_IMAGES));
    return [
      urls.length < pics.length ? "Une image n'a pas pu être lue." : '',
      urls.length > MAX_IMAGES - images.length ? `Maximum ${MAX_IMAGES} images : les autres ont été ignorées.` : '',
    ];
  };

  const addDocs = async (docs: File[]): Promise<string[]> => {
    if (!docs.length) return [];
    const unsupported = docs.filter((f) => !kindOf(f));
    const tooBig = docs.filter((f) => kindOf(f) && f.size > MAX_FILE_BYTES);
    const usable = docs.filter((f) => kindOf(f) && f.size <= MAX_FILE_BYTES);
    const ok = usable.slice(0, Math.max(0, MAX_FILES - files.length));
    setReading((n) => n + ok.length);
    const read = await Promise.all(ok.map((f) => extractText(f).then((t) => toAttachment(f.name, t), () => null)));
    setReading((n) => n - ok.length);
    const failed = ok.filter((_, i) => !read[i]);
    const empty = ok.filter((_, i) => read[i] && !read[i]!.text);
    const good = read.filter((a): a is Attachment => !!a && !!a.text);
    setFiles((cur) => [...cur, ...good].slice(0, MAX_FILES));
    return [
      unsupported.length ? `Format non pris en charge : ${list(unsupported)} (PDF, DOCX ou texte).` : '',
      tooBig.length ? `Trop volumineux (max ${MAX_FILE_BYTES / 1024 / 1024} Mo) : ${list(tooBig)}.` : '',
      failed.length ? `Lecture impossible : ${list(failed)}.` : '',
      empty.length ? `Aucun texte trouvé (document scanné ?) : ${list(empty)}.` : '',
      usable.length > ok.length ? `Maximum ${MAX_FILES} documents : les autres ont été ignorés.` : '',
      good.some((a) => a.truncated) ? 'Un document trop long a été tronqué.' : '',
    ];
  };

  /** Une photo de la webcam, jointe comme une image (même règles que les images envoyées). */
  const takePhoto = async () => {
    if (!navigator.mediaDevices?.getUserMedia) { setNotice('Caméra indisponible dans ce contexte.'); return; }
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true });
      const video = document.createElement('video');
      video.srcObject = stream; video.muted = true; video.playsInline = true;
      await video.play();
      await new Promise((r) => requestAnimationFrame(() => r(null))); // first frame is often black
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
      if (!blob) throw new Error('capture');
      await addFiles([new File([blob], 'photo-webcam.jpg', { type: 'image/jpeg' })]);
    } catch (e) {
      const denied = (e as Error).name === 'NotAllowedError';
      setNotice(denied ? 'Accès à la webcam refusé : autorise la caméra pour Marion.' : 'Webcam indisponible.');
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
    }
  };

  const addFiles = async (all: File[]) => {
    const pics = all.filter((f) => f.type.startsWith('image/'));
    const msgs = await Promise.all([addImages(pics), addDocs(all.filter((f) => !f.type.startsWith('image/')))]);
    setNotice(msgs.flat().filter(Boolean).join(' '));
  };

  // Le bouton image envoie « image=<prompt> » comme un message, sans toucher au brouillon en cours.
  const emptyDetails: ImageDetails = { description: '', style: '', colors: '', mood: '', format: '' };
  const [imageDialog, setImageDialog] = useState(false);
  const [details, setDetails] = useState<ImageDetails>(emptyDetails);
  const setDetail = (k: keyof ImageDetails) => (e: { target: { value: string } }) => setDetails((d) => ({ ...d, [k]: e.target.value }));
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState('');
  const openImageDialog = () => { setSuggestions([]); setSuggestError(''); setImageDialog(true); };
  const askSuggestions = async () => {
    if (!suggestImage || !details.description.trim() || suggesting) return;
    setSuggesting(true); setSuggestError(''); setSuggestions([]);
    try { setSuggestions(await suggestImage(details.description.trim())); }
    catch (e) { setSuggestError((e as Error).message); }
    finally { setSuggesting(false); }
  };
  const generateImage = () => {
    if (!details.description.trim() || busy) return;
    setImageDialog(false); setDetails(emptyDetails); setSuggestions([]);
    void onSend(`image=${buildImagePrompt(details)}`);
  };

  const dictate = () => {
    if (voice.listening) return voice.stop();
    const base = text ? text.trimEnd() + ' ' : '';
    voice.start((t) => setText(base + t));
  };
  return (
    <form
      className={'composer' + (dragging ? ' dragging' : '')} onSubmit={(e) => { e.preventDefault(); submit(); }}
      onDragOver={(e) => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles([...e.dataTransfer.files]); }}
    >
      {(images.length > 0 || files.length > 0 || reading > 0) && (
        <div className="thumbs">
          {files.map((f, i) => (
            <span key={'f' + i} className="file-chip" title={f.truncated ? 'Tronqué' : undefined}>
              <span className="file-icon" aria-hidden><IconFile size={15} /></span><span className="file-name">{f.name}</span>
              <button type="button" aria-label={`Retirer ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><IconX size={13} /></button>
            </span>
          ))}
          {reading > 0 && <span className="file-chip reading" role="status"><span className="spinner" aria-hidden />Lecture de {reading} document{reading > 1 ? 's' : ''}…</span>}
          {images.map((u, i) => (
            <span key={i} className="thumb">
              <img src={u} alt={`Image jointe ${i + 1}`} />
              <button type="button" aria-label={`Retirer l'image ${i + 1}`} onClick={() => setImages(images.filter((_, j) => j !== i))}><IconX size={13} /></button>
            </span>
          ))}
        </div>
      )}
      {(notice || blocked) && <p className="notice" role="status">{blocked ? "Ce modèle n'accepte pas les images : retirez-les ou changez de modèle." : notice}</p>}
      {est && !(notice || blocked) && (est.blocked
        ? <p className="notice" role="alert">{est.blocked}</p>
        : <p className="notice composer-estimate">Estimation : ≈ {est.cost === null ? 'prix inconnu' : usd(est.cost)} · ~{est.promptTokens.toLocaleString('fr-FR')} jetons envoyés</p>)}
      <button
        type="button" className="icon" aria-label="Joindre un fichier" title="Joindre un document (PDF, DOCX, texte) ou une image — ou glissez-le ici"
        onClick={() => file.current?.click()}
      ><IconPaperclip size={19} /></button>
      <button type="button" className="icon image-gen" aria-label="Générer une image" title="Générer une image à partir d'une description" onClick={openImageDialog}
      ><IconSpark size={19} /></button>
      <button type="button" className="icon camera" aria-label="Prendre une photo avec la webcam" title="Prendre une photo avec la webcam" onClick={() => void takePhoto()}
      ><IconCamera size={19} /></button>
      <input ref={file} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      {menuOpen && (
        <ul className="slash-menu" id="slash-menu" role="listbox" aria-label="Prompts favoris">
          {matches.length === 0 && <li className="slash-empty">{prompts.length ? 'Aucun prompt ne correspond' : 'Aucun prompt : créez-en dans la page Prompts'}</li>}
          {matches.map((p, i) => (
            <li key={p.id} id={`slash-${p.id}`} role="option" aria-selected={i === active} className={i === active ? 'active' : undefined}
              onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setActive(i)}>
              <strong>/{p.name}</strong><span>{p.content}</span>
            </li>
          ))}
        </ul>
      )}
      {projectMentionOpen && (
        <ul className="slash-menu" id="project-mention-menu" role="listbox" aria-label="Projets à invoquer">
          {projectMatches.length === 0 && <li className="slash-empty">{projects.length ? 'Aucun projet ne correspond' : 'Aucun projet disponible'}</li>}
          {projectMatches.map((p, i) => (
            <li key={p.id} id={`project-mention-${p.id}`} role="option" aria-selected={i === active} className={i === active ? 'active' : undefined}
              onMouseDown={(e) => { e.preventDefault(); pickProject(p); }} onMouseEnter={() => setActive(i)}>
              <strong>#{p.name}</strong>{p.description && <span>{p.description}</span>}
            </li>
          ))}
        </ul>
      )}
      {mentionOpen && (
        <ul className="slash-menu" id="mention-menu" role="listbox" aria-label="Documents de la base de connaissances">
          {mentionMatches.length === 0 && <li className="slash-empty">{kbFiles.length ? 'Aucun document ne correspond' : 'Aucun document indexé : ajoute-en dans la page Fichiers'}</li>}
          {mentionMatches.map((p, i) => (
            <li key={p} id={`mention-${i}`} role="option" aria-selected={i === active} className={i === active ? 'active' : undefined}
              onMouseDown={(e) => { e.preventDefault(); pickFile(p); }} onMouseEnter={() => setActive(i)}>
              <strong>@{p}</strong>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={area} rows={1} value={text} placeholder={text ? '' : PLACEHOLDER_IDEAS[phIndex]} aria-label="Message" enterKeyHint="send" autoComplete="off"
        data-ph-hidden={!phShown || undefined}
        role="combobox" aria-autocomplete="list" aria-expanded={menuOpen || mentionOpen || projectMentionOpen}
        aria-controls={menuOpen ? 'slash-menu' : mentionOpen ? 'mention-menu' : projectMentionOpen ? 'project-mention-menu' : undefined}
        aria-activedescendant={matches[active] ? `slash-${matches[active].id}` : mentionMatches[active] ? `mention-${active}` : projectMatches[active] ? `project-mention-${projectMatches[active].id}` : undefined}
        onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setDismissed(false); setMentionDismissed(false); setActive(0); }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); addFiles(f); } }}
        onKeyDown={(e) => {
          if (menuOpen && e.key === 'Escape') { e.preventDefault(); setDismissed(true); return; }
          if ((mentionOpen || projectMentionOpen) && e.key === 'Escape') { e.preventDefault(); setMentionDismissed(true); return; }
          if (projectMatches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setActive((active + (e.key === 'ArrowDown' ? 1 : projectMatches.length - 1)) % projectMatches.length);
            return;
          }
          if (projectMatches.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && !e.nativeEvent.isComposing) {
            e.preventDefault(); pickProject(projectMatches[Math.min(active, projectMatches.length - 1)]); return;
          }
          if (mentionMatches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setActive((active + (e.key === 'ArrowDown' ? 1 : mentionMatches.length - 1)) % mentionMatches.length);
            return;
          }
          if (mentionMatches.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && !e.nativeEvent.isComposing) {
            e.preventDefault(); pickFile(mentionMatches[Math.min(active, mentionMatches.length - 1)]); return;
          }
          if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setActive((active + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
            return;
          }
          if (matches.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && !e.nativeEvent.isComposing) { e.preventDefault(); pick(matches[Math.min(active, matches.length - 1)]); return; }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
        }}
      />
      {voice.supported && (
        <button
          type="button" className={'icon' + (voice.listening ? ' listening' : '')} aria-pressed={voice.listening}
          aria-label={voice.listening ? 'Arrêter la dictée' : 'Dicter un message'} title={voice.listening ? 'Écoute en cours…' : 'Dicter un message'} onClick={dictate}
        ><IconMic size={19} /></button>
      )}
      {busy
        ? <button type="button" className="stop send-btn" onClick={onStop} aria-label="Arrêter la génération" title="Arrêter"><IconStop size={16} /></button>
        : <button type="submit" className="send-btn" disabled={!canSend} aria-label="Envoyer" title="Envoyer (Entrée)"><IconArrowUp size={18} /></button>}
      <Dialog open={imageDialog} title="Générer une image" description="Décris l'image : les détails optionnels précisent le rendu. Elle s'affichera dans la conversation." size="lg" onClose={() => setImageDialog(false)}
        actions={<><button type="button" className="secondary" onClick={() => setImageDialog(false)}>Annuler</button>
          <button type="button" className="primary" disabled={!details.description.trim() || busy} onClick={generateImage}>Générer</button></>}
      >
        <label className="field"><span>Description</span>
          <textarea rows={3} value={details.description} onChange={setDetail('description')} placeholder="Un chat astronaute sur la lune" autoFocus /></label>
        {suggestImage && (
          <div className="image-suggest">
            <button type="button" className="secondary" disabled={!details.description.trim() || suggesting} onClick={() => void askSuggestions()}>
              {suggesting ? 'Recherche d’idées…' : 'Suggérer 3 idées'}
            </button>
            {suggestError && <p className="field-error" role="alert">{suggestError}</p>}
            {suggestions.length > 0 && (
              <div className="image-suggest-list">
                {suggestions.map((s, i) => (
                  <button key={i} type="button" className="image-suggestion secondary" onClick={() => { setDetails((d) => ({ ...d, description: s })); setSuggestions([]); }}>
                    <small>Idée {i + 1}</small>{s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <label className="field"><span>Style (optionnel)</span>
          <input value={details.style} onChange={setDetail('style')} placeholder="aquarelle, photo, dessin au trait…" /></label>
        <label className="field"><span>Couleurs (optionnel)</span>
          <input value={details.colors} onChange={setDetail('colors')} placeholder="bleu nuit, or, tons pastel…" /></label>
        <label className="field"><span>Ambiance (optionnel)</span>
          <input value={details.mood} onChange={setDetail('mood')} placeholder="calme, mystérieuse, joyeuse…" /></label>
        <label className="field"><span>Format (optionnel)</span>
          <select value={details.format} onChange={setDetail('format')}>
            <option value="">Par défaut</option>
            <option value="carré 1:1">Carré</option>
            <option value="paysage 16:9">Paysage (16:9)</option>
            <option value="portrait 9:16">Portrait (9:16)</option>
          </select></label>
      </Dialog>
      {dragging && <div className="drop-hint" aria-hidden><IconPaperclip size={20} /> Dépose tes fichiers ici</div>}
    </form>
  );
}

import { useEffect, useState } from 'react';
import * as api from '../api.ts';

type Account = { id:string; email:string; label:string; imapHost:string; imapPort:number; imapSecure:boolean; smtpHost:string; smtpPort:number; smtpSecure:boolean; username:string; createdAt:string };
const empty = { email:'', label:'', imapHost:'', imapPort:993, imapSecure:true, smtpHost:'', smtpPort:465, smtpSecure:true, username:'', password:'' };

export function MailSettings() {
  const [accounts,setAccounts] = useState<Account[]>([]);
  const [form,setForm] = useState(empty);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const load = () => api.listMailAccounts().then(setAccounts).catch((e:Error)=>setError(e.message));
  useEffect(()=>{ void load(); },[]);
  const add = async (e:React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try { await api.addMailAccount(form); setForm(empty); await load(); setNotice('Compte ajouté. Les identifiants sont chiffrés sur cet appareil.'); }
    catch(e) { setError(e instanceof Error ? e.message : 'Erreur'); }
    finally { setBusy(false); }
  };
  const remove = async (id:string) => {
    setError(''); try { await api.removeMailAccount(id); await load(); } catch(e) { setError(e instanceof Error ? e.message : 'Erreur'); }
  };
  const field = (key:keyof typeof empty,label:string,type='text') => <label className="setting-block"><span className="setting-title">{label}</span><input type={type} value={String(form[key])} onChange={e=>setForm(s=>({...s,[key]:type==='number'?Number(e.target.value):e.target.value}))} required={key!=='label'} /></label>;
  return <div className="setting-block">
    <p className="hint">Ajoute plusieurs boîtes mail avec leurs paramètres IMAP (réception) et SMTP (envoi). Les mots de passe sont chiffrés localement dans le dossier de données de Marion.</p>
    {error && <div className="field-error" role="alert">{error}</div>}
    {notice && <p role="status" className="hint">{notice}</p>}
    <div className="setting-block">
      <strong>Comptes connectés</strong>
      {accounts.length===0 ? <p className="hint">Aucun compte configuré.</p> : accounts.map(a=><div className="setting-row" key={a.id}>
        <span className="setting-text"><span className="setting-title">{a.label || a.email}</span><small>{a.email} · IMAP {a.imapHost}:{a.imapPort} · SMTP {a.smtpHost}:{a.smtpPort}</small></span>
        <span className="setting-control"><button type="button" className="secondary" onClick={()=>void remove(a.id)}>Déconnecter</button></span>
      </div>)}
    </div>
    <form className="setting-block" onSubmit={add}>
      <strong>Ajouter une boîte mail</strong>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">Adresse email</span></span><span className="setting-control"><input type="email" required value={form.email} onChange={e=>setForm(s=>({...s,email:e.target.value}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">Nom du compte (facultatif)</span></span><span className="setting-control"><input value={form.label} onChange={e=>setForm(s=>({...s,label:e.target.value}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">Serveur IMAP</span></span><span className="setting-control"><input required value={form.imapHost} placeholder="imap.example.com" onChange={e=>setForm(s=>({...s,imapHost:e.target.value}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">Port IMAP</span></span><span className="setting-control"><input type="number" min="1" max="65535" required value={form.imapPort} onChange={e=>setForm(s=>({...s,imapPort:Number(e.target.value)}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">IMAP avec TLS</span></span><span className="setting-control"><input type="checkbox" checked={form.imapSecure} onChange={e=>setForm(s=>({...s,imapSecure:e.target.checked}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">Serveur SMTP</span></span><span className="setting-control"><input required value={form.smtpHost} placeholder="smtp.example.com" onChange={e=>setForm(s=>({...s,smtpHost:e.target.value}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">Port SMTP</span></span><span className="setting-control"><input type="number" min="1" max="65535" required value={form.smtpPort} onChange={e=>setForm(s=>({...s,smtpPort:Number(e.target.value)}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">SMTP avec TLS implicite</span></span><span className="setting-control"><input type="checkbox" checked={form.smtpSecure} onChange={e=>setForm(s=>({...s,smtpSecure:e.target.checked}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">Identifiant</span></span><span className="setting-control"><input required autoComplete="username" value={form.username} onChange={e=>setForm(s=>({...s,username:e.target.value}))} /></span></div>
      <div className="setting-row"><span className="setting-text"><span className="setting-title">Mot de passe / mot de passe d’application</span></span><span className="setting-control"><input type="password" required autoComplete="new-password" value={form.password} onChange={e=>setForm(s=>({...s,password:e.target.value}))} /></span></div>
      <p className="hint">Gmail et Outlook nécessitent généralement un mot de passe d’application ou une autorisation OAuth selon la configuration du compte. OAuth n’est pas encore activé dans cette première étape.</p>
      <button type="submit" className="primary" disabled={busy}>{busy?'Ajout…':'Ajouter le compte'}</button>
    </form>
  </div>;
}

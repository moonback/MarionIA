import type { ToolDef } from '../types.ts';
import { getConfiguredMailCredentials, isMailVaultConfigured, listMailAccounts } from '../mail.ts';
import { listInbox, sendSmtp } from '../mailTransport.ts';

const ready = () => isMailVaultConfigured();
export const mailTools: ToolDef[] = [
  {
    name: 'mail_list_accounts', autonomousSafe: true,
    description: 'Liste les boîtes mail configurées dans Marion. Ne retourne jamais les mots de passe ni les jetons.',
    parameters: { type:'object', properties:{}, required:[] },
    available: ready,
    async run(_args, ctx) {
      const accounts = listMailAccounts(ctx.db);
      if (!accounts.length) return 'Aucune boîte mail configurée dans Réglages → Messagerie.';
      return accounts.map((a) => ({ id:a.id, email:a.email, label:a.label, imapHost:a.imapHost })). 
        map((a) => `${a.id} — ${a.label || a.email} (${a.email})`).join('\n');
    },
  },
  {
    name: 'mail_list_inbox', autonomousSafe: true,
    description: 'Consulte les derniers emails reçus dans la boîte de réception via IMAP. Utilise mail_list_accounts pour obtenir un identifiant de compte.',
    parameters: { type:'object', properties:{ accountId:{type:'string',description:'Identifiant du compte Marion.'}, count:{type:'integer',minimum:1,maximum:30,description:'Nombre de messages (défaut 10).'} }, required:['accountId'] },
    available: ready,
    async run(args, ctx) {
      const account = getConfiguredMailCredentials(ctx.db, String(args.accountId ?? ''));
      if (!account) throw new Error('Compte mail introuvable.');
      const count = args.count === undefined ? 10 : Number(args.count);
      if (!Number.isInteger(count) || count < 1 || count > 30) throw new Error('Le nombre de messages doit être compris entre 1 et 30.');
      const messages = await listInbox(account, count);
      return messages.length ? messages.map((m) => `UID ${m.uid}\nDe : ${m.from}\nDate : ${m.date}\nObjet : ${m.subject}\nExtrait : ${m.snippet}`).join('\n\n---\n\n') : 'La boîte de réception est vide.';
    },
  },
  {
    name: 'mail_send', autonomousSafe: false, confirm: true,
    description: 'Envoie un email depuis un compte configuré. Cette action demande toujours une confirmation explicite à l’utilisateur avant envoi.',
    parameters: { type:'object', properties:{ accountId:{type:'string',description:'Identifiant du compte expéditeur.'}, to:{type:'string',description:'Adresse du destinataire.'}, subject:{type:'string',description:'Objet du message.'}, body:{type:'string',description:'Corps texte du message.'} }, required:['accountId','to','subject','body'] },
    available: ready,
    async run(args, ctx) {
      const account = getConfiguredMailCredentials(ctx.db, String(args.accountId ?? ''));
      if (!account) throw new Error('Compte mail introuvable.');
      const to = String(args.to ?? '').trim(), subject = String(args.subject ?? ''), body = String(args.body ?? '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error('Adresse du destinataire invalide.');
      if (!subject.trim() || !body.trim()) throw new Error('Objet et contenu requis.');
      if (body.length > 100_000 || subject.length > 998) throw new Error('Email trop volumineux.');
      await sendSmtp(account, to, subject, body);
      return `Email envoyé à ${to} depuis ${account.email}.`;
    },
  },
];

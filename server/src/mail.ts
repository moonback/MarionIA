import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export type MailAccountInput = {
  email: string; label?: string; imapHost: string; imapPort: number; imapSecure: boolean;
  smtpHost: string; smtpPort: number; smtpSecure: boolean; username: string; password: string;
};
type StoredAccount = Omit<MailAccountInput, 'password'> & { id: string; createdAt: string; secret: string };
export type MailAccount = Omit<StoredAccount, 'secret'>;

let configuredVaultDir = '';
export function isMailVaultConfigured(): boolean { return configuredVaultDir.length > 0; }
export function setMailVaultDir(dir: string): void { configuredVaultDir = dir; }\nexport function getConfiguredMailCredentials(db: DatabaseSync, id: string) {\n  if (!configuredVaultDir) throw new Error('Le coffre de messagerie n’est pas initialisé.');\n  return getMailCredentials(db, configuredVaultDir, id);\n}\n\nexport function ensureMailSchema(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS mail_accounts (
    id TEXT PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE UNIQUE, label TEXT NOT NULL DEFAULT '',
    imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL, imap_secure INTEGER NOT NULL,
    smtp_host TEXT NOT NULL, smtp_port INTEGER NOT NULL, smtp_secure INTEGER NOT NULL,
    username TEXT NOT NULL, secret TEXT NOT NULL, created_at TEXT NOT NULL
  )`);
}
function keyAt(dataDir: string): Buffer {
  const path = join(dataDir, 'mail-vault.key');
  if (!existsSync(path)) writeFileSync(path, randomBytes(32), { mode: 0o600, flag: 'wx' });
  return readFileSync(path);
}
function encrypt(value: string, key: Buffer): string {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((x) => x.toString('base64')).join('.');
}
function decrypt(value: string, key: Buffer): string {
  const [iv, tag, data] = value.split('.').map((x) => Buffer.from(x, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
export function listMailAccounts(db: DatabaseSync): MailAccount[] {
  return (db.prepare('SELECT * FROM mail_accounts ORDER BY email').all() as any[]).map((r) => ({
    id: r.id, email: r.email, label: r.label, imapHost: r.imap_host, imapPort: r.imap_port,
    imapSecure: !!r.imap_secure, smtpHost: r.smtp_host, smtpPort: r.smtp_port,
    smtpSecure: !!r.smtp_secure, username: r.username, createdAt: r.created_at,
  }));
}
export function addMailAccount(db: DatabaseSync, dataDir: string, input: MailAccountInput): MailAccount {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) throw new Error('Adresse email invalide.');
  for (const [name, host] of [['IMAP', input.imapHost], ['SMTP', input.smtpHost]] as const)
    if (!host.trim() || host.length > 255 || /[\\s/]/.test(host)) throw new Error(`Hôte ${name} invalide.`);
  for (const port of [input.imapPort, input.smtpPort])
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port invalide.');
  if (!input.username.trim() || !input.password) throw new Error('Identifiant et mot de passe requis.');
  const id = randomBytes(16).toString('hex'), createdAt = new Date().toISOString();
  const secret = encrypt(input.password, keyAt(dataDir));
  db.prepare(`INSERT INTO mail_accounts (id,email,label,imap_host,imap_port,imap_secure,smtp_host,smtp_port,smtp_secure,username,secret,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,email,(input.label ?? '').trim(),input.imapHost.trim(),input.imapPort,
    input.imapSecure ? 1 : 0,input.smtpHost.trim(),input.smtpPort,input.smtpSecure ? 1 : 0,input.username.trim(),secret,createdAt);
  return listMailAccounts(db).find((x) => x.id === id)!;
}
export function removeMailAccount(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM mail_accounts WHERE id=?').run(id).changes > 0;
}
export function getMailCredentials(db: DatabaseSync, dataDir: string, id: string): (MailAccount & { password: string }) | null {
  const r = db.prepare('SELECT * FROM mail_accounts WHERE id=?').get(id) as any;
  if (!r) return null;
  return { id:r.id,email:r.email,label:r.label,imapHost:r.imap_host,imapPort:r.imap_port,imapSecure:!!r.imap_secure,
    smtpHost:r.smtp_host,smtpPort:r.smtp_port,smtpSecure:!!r.smtp_secure,username:r.username,
    createdAt:r.created_at,password:decrypt(r.secret,keyAt(dataDir)) };
}

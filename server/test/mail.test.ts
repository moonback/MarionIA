import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { addMailAccount, ensureMailSchema, getMailCredentials, listMailAccounts, removeMailAccount } from '../src/mail.ts';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe('mail account vault', () => {
  it('stores encrypted credentials and never exposes the password in account listings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'marion-mail-')); dirs.push(dir);
    const db = openDb(join(dir, 'test.db'));
    ensureMailSchema(db);
    const account = addMailAccount(db, dir, {
      email:'user@example.com', imapHost:'imap.example.com', imapPort:993, imapSecure:true,
      smtpHost:'smtp.example.com', smtpPort:465, smtpSecure:true, username:'user@example.com', password:'secret-password',
    });
    expect(account.email).toBe('user@example.com');
    expect(JSON.stringify(listMailAccounts(db))).not.toContain('secret-password');
    expect(getMailCredentials(db, dir, account.id)?.password).toBe('secret-password');
    expect(removeMailAccount(db, account.id)).toBe(true);
    expect(listMailAccounts(db)).toHaveLength(0);
    db.close();
  });

  it('rejects invalid addresses and ports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'marion-mail-')); dirs.push(dir);
    const db = openDb(join(dir, 'test.db')); ensureMailSchema(db);
    const input = { email:'not-an-email', imapHost:'imap.example.com', imapPort:993, imapSecure:true,
      smtpHost:'smtp.example.com', smtpPort:465, smtpSecure:true, username:'u', password:'p' };
    expect(() => addMailAccount(db, dir, input)).toThrow('Adresse email invalide');
    expect(() => addMailAccount(db, dir, { ...input, email:'u@example.com', smtpPort:70000 })).toThrow('Port invalide');
    db.close();
  });
});

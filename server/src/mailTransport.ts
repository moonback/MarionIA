import net from 'node:net';
import tls from 'node:tls';
import type { MailAccountInput } from './mail.ts';

type Socket = net.Socket | tls.TLSSocket;
class Reader {
  private buffer = Buffer.alloc(0);
  private waiters: (() => void)[] = [];
  constructor(private socket: Socket) {
    socket.on('data', (chunk: Buffer) => { this.buffer = Buffer.concat([this.buffer, chunk]); this.waiters.splice(0).forEach((w) => w()); });
  }
  async take(n: number): Promise<Buffer> {
    while (this.buffer.length < n) await new Promise<void>((resolve, reject) => {
      const error = (e: Error) => { this.socket.off('error', error); reject(e); };
      this.socket.once('error', error); this.waiters.push(() => { this.socket.off('error', error); resolve(); });
    });
    const out = this.buffer.subarray(0,n); this.buffer = this.buffer.subarray(n); return out;
  }
  async line(): Promise<string> {
    while (true) {
      const i = this.buffer.indexOf('\r\n');
      if (i >= 0) { const out = this.buffer.subarray(0,i).toString('utf8'); this.buffer = this.buffer.subarray(i+2); return out; }
      await new Promise<void>((resolve, reject) => {\n        const onData = () => { this.socket.off('error', onError); resolve(); };\n        const onError = (e: Error) => { this.socket.off('data', onData); reject(e); };\n        this.socket.once('data', onData); this.socket.once('error', onError);\n      });
    }
  }
  async literal(n:number):Promise<string> { return (await this.take(n)).toString('utf8'); }
}
function connect(host:string,port:number,secure:boolean):Promise<Socket>{
  return new Promise((resolve,reject)=>{
    const socket=secure?tls.connect({host,port,servername:host,rejectUnauthorized:true},()=>resolve(socket)):net.connect({host,port},()=>resolve(socket));
    socket.setTimeout(20_000,()=>socket.destroy(new Error('Délai de connexion dépassé.')));
    socket.once('error',reject);
  });
}
function quote(s:string):string { return '"'+s.replaceAll('\\','\\\\').replaceAll('"','\\"').replace(/[\r\n]/g,'')+'"'; }
export type MailSummary={uid:string;subject:string;from:string;date:string;snippet:string};
export async function listInbox(a:MailAccountInput,count=10):Promise<MailSummary[]>{
  const socket=await connect(a.imapHost,a.imapPort,a.imapSecure), reader=new Reader(socket);
  let tag=0;
  const command=async(cmd:string, literal=false):Promise<string>=>{
    const id='M'+(++tag);socket.write(id+' '+cmd+'\r\n');let output='';
    while(true){let line=await reader.line();output+=line+'\n';
      const m=line.match(/\{(\d+)\}$/);
      if(m){output+=await reader.literal(Number(m[1]));output+='\n';continue;}
      if(line.startsWith(id+' ')){if(!line.includes(' OK'))throw new Error('IMAP: '+line.slice(id.length+1));return output;}
    }
  };
  try{
    await reader.line();
    await command('LOGIN '+quote(a.username)+' '+quote(a.password));
    await command('SELECT INBOX');
    const search=await command('UID SEARCH ALL');
    const uids=(search.match(/\* SEARCH(?: ([0-9 ]+))?/)?.[1]??'').trim().split(/\s+/).filter(Boolean).slice(-Math.max(1,Math.min(count,50))).reverse();
    const out:MailSummary[]=[];
    for(const uid of uids){
      const raw=await command('UID FETCH '+uid+' (BODY.PEEK[HEADER.FIELDS (SUBJECT FROM DATE)] BODY.PEEK[TEXT]<0.1200>)');
      const subject=raw.match(/Subject:\s*(.*)/i)?.[1]?.trim()??'(sans objet)';
      const from=raw.match(/From:\s*(.*)/i)?.[1]?.trim()??'';
      const date=raw.match(/Date:\s*(.*)/i)?.[1]?.trim()??'';
      const snippet=raw.split(/\r?\n\r?\n/).slice(1).join(' ').replace(/\s+/g,' ').slice(0,240);
      out.push({uid,subject,from,date,snippet});
    }
    await command('LOGOUT');return out;
  } finally { socket.destroy(); }
}
export async function sendSmtp(a:MailAccountInput,to:string,subject:string,body:string):Promise<void>{
  if(!a.smtpSecure) throw new Error('L’envoi SMTP exige TLS implicite (port 465). STARTTLS (port 587) sera ajouté dans une prochaine étape.');
  const socket=await connect(a.smtpHost,a.smtpPort,true),reader=new Reader(socket);
  const response=async()=>{let lines:string[]=[];while(true){const line=await reader.line();lines.push(line);if(/^\d{3} /.test(line))break;}const last=lines.at(-1)??'';if(!/^2|^3/.test(last))throw new Error('SMTP: '+last);return last;};
  const command=async(line:string)=>{socket.write(line+'\r\n');return response();};
  try{
    await response();await command('EHLO marion.local');await command('AUTH LOGIN');
    await command(Buffer.from(a.username).toString('base64'));await command(Buffer.from(a.password).toString('base64'));
    await command('MAIL FROM:<'+a.email+'>');await command('RCPT TO:<'+to+'>');await command('DATA');
    const clean=(s:string)=>s.replace(/[\r\n]+/g,' ').trim();
    const encoded=Buffer.from(body,'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n')??'';
    const message='From: '+a.email+'\r\nTo: '+clean(to)+'\r\nSubject: '+clean(subject)+'\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n'+encoded+'\r\n.';
    socket.write(message+'\r\n');await response();await command('QUIT');
  } finally { socket.destroy(); }
}

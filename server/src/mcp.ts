import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import type { McpServerConfig, ToolDef } from './types.ts';

// Minimal MCP client: stdio transport, tools only (no resources, prompts, sampling or HTTP transport).
const PROTOCOL = '2025-06-18';
const INIT_TIMEOUT = 30_000;
export const CALL_TIMEOUT = 60_000;

export type McpStatus = { name: string; status: 'disabled' | 'connecting' | 'ready' | 'error'; error?: string; tools: string[] };
type Pending = { resolve(v: any): void; reject(e: Error): void; timer: NodeJS.Timeout };

/** `mcp__<server>__<tool>`, within the 64 characters [a-zA-Z0-9_-] that function names allow. */
export const toolName = (server: string, tool: string) => `mcp__${server}__${tool}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

class StdioClient {
  private child: ChildProcess;
  private next = 1;
  private pending = new Map<number, Pending>();
  private buf = '';
  stderr = '';

  constructor(cfg: McpServerConfig, onExit: (why: string) => void) {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const k of Object.keys(env)) if (/^(OPENROUTER|MARION|GEMINI)_/.test(k)) delete env[k]; // Marion's own secrets stay here
    for (const line of cfg.env) { const i = line.indexOf('='); env[line.slice(0, i)] = line.slice(i + 1); }
    const win = process.platform === 'win32';
    // npx & co are .cmd files on Windows: they need a shell, given one quoted command line.
    // shortcut: a double quote inside an argument is not escaped; fine for paths and package names.
    const quote = (a: string) => (/[\s&|<>^()]/.test(a) ? `"${a}"` : a);
    const opts: SpawnOptions = { env, stdio: 'pipe', windowsHide: true };
    this.child = win ? spawn([cfg.command, ...cfg.args].map(quote).join(' '), { ...opts, shell: true }) : spawn(cfg.command, cfg.args, opts);
    this.child.stdout!.setEncoding('utf8').on('data', (d: string) => this.read(d));
    this.child.stderr!.setEncoding('utf8').on('data', (d: string) => { this.stderr = (this.stderr + d).slice(-2000); }); // always drained, or the server blocks
    this.child.stdin!.on('error', () => {}); // reported by 'exit'
    const fail = (why: string) => {
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(why)); }
      this.pending.clear();
      onExit(why);
    };
    this.child.on('error', (e) => fail(`Lancement impossible : ${e.message}`));
    this.child.on('exit', (code) => fail(`Le serveur s'est arrêté (code ${code})${this.stderr.trim() ? ' : ' + this.stderr.trim().split('\n').slice(-3).join(' ') : ''}`));
  }

  private read(d: string) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      let msg: any;
      try { msg = JSON.parse(line); } catch { continue; } // servers sometimes log on stdout
      const p = typeof msg?.id === 'number' ? this.pending.get(msg.id) : undefined;
      if (!p || !('result' in msg || 'error' in msg)) continue; // notifications and server requests are not supported
      this.pending.delete(msg.id); clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message ?? 'Erreur MCP')); else p.resolve(msg.result);
    }
  }

  request(method: string, params: object, timeout: number): Promise<any> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Pas de réponse du serveur MCP (${method}) après ${timeout / 1000} s`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  notify(method: string) { this.child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n'); }

  close() { this.child.removeAllListeners('exit'); this.child.stdin!.end(); this.child.kill(); }
}

type McpTool = { name: string; description?: string; inputSchema?: object };
type Entry = { cfg: McpServerConfig; status: McpStatus['status']; error?: string; tools: ToolDef[]; client?: StdioClient };

function resultText(r: { content?: { type: string; text?: string; resource?: { text?: string } }[] }): string {
  return (r.content ?? []).map((c) => c.type === 'text' ? c.text ?? '' : c.type === 'resource' && c.resource?.text ? c.resource.text : `[${c.type}]`).join('\n');
}

export class McpManager {
  private servers = new Map<string, Entry>();

  /** Starts, restarts or stops servers to match the settings; resolves once every start has settled. */
  async sync(configs: McpServerConfig[]): Promise<void> {
    const wanted = new Map(configs.map((c) => [c.name, c]));
    for (const [name, e] of this.servers) {
      if (JSON.stringify(wanted.get(name)) !== JSON.stringify(e.cfg)) { e.client?.close(); this.servers.delete(name); }
    }
    const starts: Promise<void>[] = [];
    for (const cfg of configs) {
      if (this.servers.has(cfg.name)) continue;
      const e: Entry = { cfg, status: cfg.enabled ? 'connecting' : 'disabled', tools: [] };
      this.servers.set(cfg.name, e);
      if (cfg.enabled) starts.push(this.start(e));
    }
    await Promise.all(starts);
  }

  private async start(e: Entry): Promise<void> {
    const failed = (why: string) => { if (this.servers.get(e.cfg.name) === e) Object.assign(e, { status: 'error', error: why, tools: [] }); };
    try {
      const c = e.client = new StdioClient(e.cfg, failed);
      await c.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'marion', version: '1.0.0' } }, INIT_TIMEOUT);
      c.notify('notifications/initialized');
      const listed: McpTool[] = [];
      let cursor: string | undefined;
      do {
        const r = await c.request('tools/list', cursor ? { cursor } : {}, INIT_TIMEOUT);
        listed.push(...(r.tools ?? []));
        cursor = r.nextCursor;
      } while (cursor);
      const seen = new Set<string>();
      e.tools = listed.flatMap((t) => {
        const name = toolName(e.cfg.name, t.name);
        if (seen.has(name)) return []; // two tools that only differ after sanitizing/truncating: keep the first
        seen.add(name);
        return [{
          name, autonomousSafe: false, confirm: e.cfg.confirm,
          description: `[MCP ${e.cfg.name}] ${t.description ?? t.name}`.slice(0, 1024),
          parameters: t.inputSchema ?? { type: 'object', properties: {} },
          run: async (args: unknown) => {
            const r = await c.request('tools/call', { name: t.name, arguments: args ?? {} }, CALL_TIMEOUT);
            const text = resultText(r);
            if (r.isError) throw new Error(text || 'erreur du serveur MCP');
            return text;
          },
        } satisfies ToolDef];
      });
      if (e.status === 'connecting') e.status = 'ready';
    } catch (err) {
      e.client?.close();
      failed(err instanceof Error ? err.message : String(err));
    }
  }

  tools(): ToolDef[] { return [...this.servers.values()].flatMap((e) => (e.status === 'ready' ? e.tools : [])); }

  status(): McpStatus[] {
    return [...this.servers.values()].map((e) => ({ name: e.cfg.name, status: e.status, ...(e.error ? { error: e.error } : {}), tools: e.tools.map((t) => t.name) }));
  }

  stopAll(): void { for (const e of this.servers.values()) e.client?.close(); this.servers.clear(); }
}

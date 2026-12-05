// Fake MCP server for tests: newline-delimited JSON-RPC over stdio.
import { createInterface } from 'node:readline';

const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
process.stdout.write('démarrage (ligne de journal, pas du JSON)\n');
const tools = [
  { name: 'echo', description: 'Renvoie le texte', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  { name: 'fail', description: 'Échoue' },
  { name: 'say hi!', description: 'Nom à nettoyer' },
  { name: 'crash', description: 'Arrête le serveur' },
  { name: 'env', description: 'Lit une variable' },
];

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return out({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '0' } } });
  if (m.method === 'tools/list') { // two pages, to exercise the cursor
    return out({ id: m.id, result: m.params.cursor ? { tools: tools.slice(2) } : { tools: tools.slice(0, 2), nextCursor: 'p2' } });
  }
  if (m.method === 'tools/call') {
    const { name, arguments: a } = m.params;
    if (name === 'echo') return out({ id: m.id, result: { content: [{ type: 'text', text: `écho : ${a.text}` }, { type: 'image', data: '', mimeType: 'image/png' }] } });
    if (name === 'fail') return out({ id: m.id, result: { content: [{ type: 'text', text: 'raté' }], isError: true } });
    if (name === 'env') return out({ id: m.id, result: { content: [{ type: 'text', text: `${process.env.FAKE_TOKEN}|${process.env.OPENROUTER_API_KEY ?? 'absent'}` }] } });
    if (name === 'crash') { process.stderr.write('boum\n'); process.exit(3); }
    return out({ id: m.id, error: { code: -32601, message: `outil inconnu ${name}` } });
  }
  if (m.id !== undefined) out({ id: m.id, error: { code: -32601, message: 'méthode inconnue' } });
});

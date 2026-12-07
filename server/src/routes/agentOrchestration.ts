import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { buildToolset } from '../tools/index.ts';
import { getSettings, recordUsage } from '../db.ts';
import {
  approveRun, cancelRun, createContract, executePersonaPanel, getContract, getRun, getTeam, listContracts, listRuns, listTeams,
  simulateRun, validateSchemaDefinition, validateTeamInput, saveTeam,
} from '../agentOrchestration.ts';

const duplicate = (e: unknown) => e instanceof Error && /UNIQUE/.test(e.message);

export function register(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;
  app.get('/api/agent-tools', async () => buildToolset('autonomous').map(({ name, description }) => ({ name, description })));
  app.get('/api/agent-teams', async () => listTeams(db));

  app.post('/api/agent-teams/generate', async (req, reply) => {
    const body = (req.body ?? {}) as { prompt?: unknown };
    if (typeof body.prompt !== 'string' || body.prompt.trim().length < 10 || body.prompt.trim().length > 5000)
      return reply.code(400).send({ error: 'Décris le besoin en 10 à 5 000 caractères.' });

    const catalog = buildToolset('autonomous').map((tool) => ({
      name: tool.name, description: tool.description.slice(0, 180),
    }));
    const model = getSettings(db).defaultModel;
    try {
      const completion = await deps.client.complete({ model, messages: [
        { role: 'system', content: [
          'Tu es architecte d’équipes d’agents IA pour MarionIA.',
          'À partir du besoin utilisateur, conçois une équipe concrète, cohérente et directement exploitable.',
          'Réponds uniquement par un objet JSON valide, sans Markdown ni texte autour.',
          'Schéma attendu : {"name":string,"description":string,"allowedTools":string[],"members":[{"name":string,"role":string,"instructions":string,"model":null,"tools":string[],"inputContractId":null,"outputContractId":null}]}',
          'Crée entre 2 et 8 agents complémentaires. Prévois un coordinateur/chef de mission et des spécialistes adaptés au besoin.',
          'Chaque agent doit avoir un périmètre distinct, des consignes opérationnelles détaillées, ses livrables, ses limites et ses critères de qualité.',
          'allowedTools ne peut contenir que des noms exacts du catalogue fourni. N’invente aucun outil. Chaque liste tools doit être un sous-ensemble de allowedTools.',
          'N’attribue aucun modèle spécifique : utilise null pour le modèle par défaut. Les contrats doivent être null.',
          'N’exécute aucune action et ne prétends pas avoir créé ou testé quoi que ce soit. Tu proposes uniquement une configuration.',
        ].join('\n') },
        { role: 'user', content: `Besoin à transformer en équipe :\n${body.prompt.trim()}\n\nCatalogue des outils réellement disponibles en mode autonome :\n${JSON.stringify(catalog)}\n\nRetourne uniquement le JSON de l’équipe.` },
      ] });
      recordUsage(db, { conversationId: null, model, ...completion.usage });
      const raw = completion.content.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/i, '');
      let parsed: unknown;
      try { parsed = JSON.parse(raw); }
      catch { return reply.code(502).send({ error: 'Le modèle a produit une proposition qui ne respecte pas le format JSON. Réessaie avec une demande plus précise.' }); }
      const validated = validateTeamInput(parsed);
      if (typeof validated === 'string') return reply.code(502).send({ error: `Proposition IA invalide : ${validated}` });
      return reply.send({
        name: validated.name, description: validated.description, allowedTools: validated.allowedTools,
        members: validated.members.map(({ id: _id, ...member }) => member),
      });
    } catch (error) {
      req.log.error({ err: error }, 'AI team generation failed');
      return reply.code(502).send({ error: error instanceof Error ? error.message : 'La génération de l’équipe a échoué.' });
    }
  });

  app.post('/api/agent-teams', async (req, reply) => {
    const team = validateTeamInput(req.body);
    if (typeof team === 'string') return reply.code(400).send({ error: team });
    for (const member of team.members) for (const contractId of [member.inputContractId, member.outputContractId]) {
      if (contractId && !getContract(db, contractId)) return reply.code(400).send({ error: `Contrat introuvable : ${contractId}` });
    }
    try { return reply.code(201).send(saveTeam(db, team)); }
    catch (e) { if (duplicate(e)) return reply.code(409).send({ error: 'Une équipe porte déjà ce nom.' }); throw e; }
  });

  app.put('/api/agent-teams/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!getTeam(db, id)) return reply.code(404).send({ error: 'Équipe introuvable.' });
    const team = validateTeamInput(req.body);
    if (typeof team === 'string') return reply.code(400).send({ error: team });
    for (const member of team.members) for (const contractId of [member.inputContractId, member.outputContractId]) {
      if (contractId && !getContract(db, contractId)) return reply.code(400).send({ error: `Contrat introuvable : ${contractId}` });
    }
    try { return saveTeam(db, { ...team, id }); }
    catch (e) { if (duplicate(e)) return reply.code(409).send({ error: 'Une équipe porte déjà ce nom.' }); throw e; }
  });

  app.delete('/api/agent-teams/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const history = db.prepare('SELECT 1 FROM agent_runs WHERE team_id=? LIMIT 1').get(id);
    if (history) return reply.code(409).send({ error: 'Cette équipe possède un historique de missions ; sa suppression est bloquée pour préserver la traçabilité.' });
    const r = db.prepare('DELETE FROM agent_teams WHERE id=?').run(id);
    return r.changes ? reply.code(204).send() : reply.code(404).send({ error: 'Équipe introuvable.' });
  });

  app.get('/api/agent-contracts', async () => listContracts(db));
  app.post('/api/agent-contracts', async (req, reply) => {
    const body = (req.body ?? {}) as { name?: unknown; schema?: unknown };
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80) return reply.code(400).send({ error: 'name : 1 à 80 caractères.' });
    const error = validateSchemaDefinition(body.schema);
    if (error) return reply.code(400).send({ error });
    return reply.code(201).send(createContract(db, body.name.trim(), body.schema as Record<string, unknown>));
  });

  // Panel éphémère : les personas sont lancés simultanément sans créer d'équipe d'agents.
  app.post('/api/persona-brainstorm', async (req, reply) => {
    const body = (req.body ?? {}) as { task?: unknown; personaIds?: unknown };
    const result = await executePersonaPanel(deps, { task: body.task as string, personaIds: body.personaIds as number[] });
    return typeof result === 'string' ? reply.code(400).send({ error: result }) : reply.send(result);
  });

  app.post('/api/agent-runs/simulate', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const run = simulateRun(db, { teamId: String(body.teamId ?? ''), task: body.task as string,
      priority: body.priority === undefined ? 1 : Number(body.priority), rounds: body.rounds === undefined ? 1 : Number(body.rounds) });
    return typeof run === 'string' ? reply.code(400).send({ error: run }) : reply.code(201).send(run);
  });

  app.post('/api/agent-runs/:id/execute', async (req, reply) => {
    const { approvalHash } = (req.body ?? {}) as { approvalHash?: unknown };
    const result = approveRun(db, (req.params as { id: string }).id, approvalHash as string);
    return typeof result === 'string' ? reply.code(409).send({ error: result }) : reply.code(202).send(result);
  });

  app.post('/api/agent-runs/:id/cancel', async (req, reply) => {
    const result = cancelRun(db, (req.params as { id: string }).id);
    return result ? reply.send(result) : reply.code(404).send({ error: 'Exécution introuvable.' });
  });

  app.get('/api/agent-runs', async (req) => {
    const limit = Number((req.query as { limit?: string }).limit ?? 50);
    return listRuns(db, Number.isFinite(limit) ? limit : 50);
  });

  app.get('/api/agent-runs/:id', async (req, reply) => {
    const run = getRun(db, (req.params as { id: string }).id);
    if (!run) return reply.code(404).send({ error: 'Exécution introuvable.' });
    const members = db.prepare('SELECT id,member_id AS memberId,member_name AS memberName,role,conversation_id AS conversationId,output,critique,contract_valid AS contractValid,error FROM agent_run_members WHERE run_id=? ORDER BY id')
      .all(run.id);
    return { ...run, members };
  });
}

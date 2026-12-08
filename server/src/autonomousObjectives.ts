import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from './events.ts';
import type { LlmClient, ToolCtx } from './types.ts';
import { getCostSince, getSettings, recordUsage } from './db.ts';
import { monthlyCapReached } from './budget.ts';
import { createConversation, addMessage, getMessages } from './conversations.ts';
import { runAgent } from './agent.ts';
import { buildToolset } from './tools/index.ts';
import { memoryContext } from './tools/memory.ts';
import { notify } from './tools/notify.ts';

export type ObjectiveStep = { id: string; objectiveId: string; position: number; title: string; instructions: string; successCriteria: string; status: 'pending'|'running'|'completed'|'failed'; attempts: number; conversationId: string|null; result: string|null; error: string|null };
export type Objective = { id: string; title: string; goal: string; status: 'draft'|'planned'|'queued'|'running'|'paused'|'completed'|'failed'|'cancelled'; plan: unknown; budget: number; createdAt: string; updatedAt: string; finishedAt: string|null; error: string|null; steps?: ObjectiveStep[] };
type Deps = { db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string; now: () => Date };
const active = new Map<string, AbortController>();
const parse = <T>(s: string, fallback: T): T => { try { return JSON.parse(s) as T; } catch { return fallback; } };
const mapObjective = (r: any): Objective => ({ id:r.id,title:r.title,goal:r.goal,status:r.status,plan:parse(r.plan_json,[]),budget:r.budget,createdAt:r.created_at,updatedAt:r.updated_at,finishedAt:r.finished_at,error:r.error });
const mapStep = (r: any): ObjectiveStep => ({ id:r.id,objectiveId:r.objective_id,position:r.position,title:r.title,instructions:r.instructions,successCriteria:r.success_criteria,status:r.status,attempts:r.attempts,conversationId:r.conversation_id,result:r.result,error:r.error });

export function listObjectives(db: DatabaseSync): Objective[] {
  return (db.prepare('SELECT * FROM autonomous_objectives ORDER BY created_at DESC LIMIT 100').all() as any[]).map((row) => getObjective(db, row.id)!);
}
export function getObjective(db: DatabaseSync, id: string): Objective | null {
  const row = db.prepare('SELECT * FROM autonomous_objectives WHERE id=?').get(id) as any;
  if (!row) return null;
  const goal = mapObjective(row);
  goal.steps = (db.prepare('SELECT * FROM autonomous_objective_steps WHERE objective_id=? ORDER BY position').all(id) as any[]).map(mapStep);
  return goal;
}
export function createObjective(db: DatabaseSync, input: { title: string; goal: string; budget?: number }, now = new Date()): Objective | string {
  const title = input.title.trim(), goal = input.goal.trim(), budget = input.budget ?? 0.5;
  if (!title || title.length > 120 || !goal || goal.length > 8000) return 'Le titre (120 caractères) et l’objectif (8 000 caractères) sont obligatoires.';
  if (!Number.isFinite(budget) || budget <= 0 || budget > 100) return 'Le budget doit être compris entre 0 et 100 $.';
  const id = randomUUID(), at = now.toISOString();
  db.prepare("INSERT INTO autonomous_objectives (id,title,goal,status,plan_json,budget,created_at,updated_at) VALUES (?,?,?,'draft','[]',?,?,?)").run(id,title,goal,budget,at,at);
  return getObjective(db,id)!;
}
export async function planObjective(deps: Deps, id: string): Promise<Objective | string> {
  const goal = getObjective(deps.db,id);
  if (!goal) return 'Objectif introuvable.';
  if (!['draft','failed','paused'].includes(goal.status)) return 'Cet objectif ne peut pas être planifié dans son état actuel.';
  const model = getSettings(deps.db).defaultModel;
  const result = await deps.client.complete({ model, messages: [
    { role:'system', content:'Tu es le planificateur autonome de MarionIA. Décompose l’objectif en 2 à 10 étapes exécutables, ordonnées et vérifiables. Chaque étape doit être concrète et indépendante autant que possible. Réponds uniquement en JSON valide : {"steps":[{"title":"...","instructions":"...","successCriteria":"..."}]}. Aucune action ne doit être exécutée pendant la planification. Ne planifie pas d’envoi de message, achat, suppression définitive, modification de sécurité ou action externe irréversible sans validation humaine.' },
    { role:'user', content:goal.goal }
  ]});
  recordUsage(deps.db,{conversationId:null,model,...result.usage});
  const raw = result.content.trim().replace(/^`{3}(?:json)?\s*/i,'').replace(/\s*`{3}$/,'');
  let parsed: any; try { parsed=JSON.parse(raw); } catch { return 'Le modèle a retourné un plan JSON invalide. Réessaie.'; }
  if (!Array.isArray(parsed.steps) || parsed.steps.length < 2 || parsed.steps.length > 10 ||
      !parsed.steps.every((s:any)=>s && typeof s.title==='string' && s.title.trim() && s.title.length<=160 &&
        typeof s.instructions==='string' && s.instructions.trim() && s.instructions.length<=4000 &&
        typeof s.successCriteria==='string' && s.successCriteria.trim() && s.successCriteria.length<=1000)) return 'Le plan généré ne respecte pas le format attendu.';
  const at=deps.now().toISOString();
  deps.db.exec('BEGIN');
  try {
    deps.db.prepare('DELETE FROM autonomous_objective_steps WHERE objective_id=?').run(id);
    const insert=deps.db.prepare("INSERT INTO autonomous_objective_steps (id,objective_id,position,title,instructions,success_criteria,status,attempts) VALUES (?,?,?,?,?,?,'pending',0)");
    parsed.steps.forEach((s:any,i:number)=>insert.run(randomUUID(),id,i+1,s.title.trim(),s.instructions.trim(),s.successCriteria.trim()));
    deps.db.prepare("UPDATE autonomous_objectives SET status='planned',plan_json=?,error=NULL,updated_at=? WHERE id=?").run(JSON.stringify(parsed.steps),at,id);
    deps.db.exec('COMMIT');
  } catch(e) { deps.db.exec('ROLLBACK'); throw e; }
  return getObjective(deps.db,id)!;
}
export function approveObjective(db: DatabaseSync,id:string): Objective|string {
  const goal=getObjective(db,id);
  if (!goal) return 'Objectif introuvable.';
  if (goal.status!=='planned' || !goal.steps?.length) return 'Un plan doit être généré et vérifié avant approbation.';
  db.prepare("UPDATE autonomous_objectives SET status='queued',error=NULL,updated_at=? WHERE id=? AND status='planned'").run(new Date().toISOString(),id);
  return getObjective(db,id)!;
}
export function cancelObjective(db:DatabaseSync,id:string): Objective|null {
  active.get(id)?.abort();
  db.prepare("UPDATE autonomous_objectives SET status='cancelled',updated_at=?,finished_at=? WHERE id=? AND status IN ('queued','running','paused','planned','draft')").run(new Date().toISOString(),new Date().toISOString(),id);
  return getObjective(db,id);
}
function budgetAvailable(db:DatabaseSync,id:string,budget:number): boolean {
  const spent = db.prepare(`SELECT COALESCE(SUM(u.cost),0) AS cost FROM usage u JOIN autonomous_objective_steps s ON s.conversation_id=u.conversation_id WHERE s.objective_id=?`).get(id) as {cost:number};
  const settings=getSettings(db), midnight=new Date(); midnight.setHours(0,0,0,0);
  return spent.cost < budget && getCostSince(db,midnight.toISOString()) < settings.dailyCostCap && !monthlyCapReached(db,new Date(),settings.defaultModel);
}
async function executeOne(deps:Deps, goal:Objective, step:ObjectiveStep, signal:AbortSignal):Promise<void> {
  const {db,client,bus,workspaceDir,now}=deps;
  const model=getSettings(db).defaultModel;
  if (!budgetAvailable(db,goal.id,goal.budget)) throw new Error('Budget de mission ou plafond global atteint.');
  let conversationId=step.conversationId;
  if (!conversationId) {
    const conv=createConversation(db,{kind:'job',model,title:`[Mission] ${step.title}`});
    conversationId=conv.id;
    db.prepare('UPDATE autonomous_objective_steps SET conversation_id=? WHERE id=?').run(conversationId,step.id);
    addMessage(db,{conversationId,role:'user',content:`Objectif global : ${goal.goal}\n\nÉtape ${step.position} : ${step.title}\n\nInstructions :\n${step.instructions}\n\nCritères de réussite :\n${step.successCriteria}\n\nTravaille uniquement sur cette étape. Utilise les outils autorisés si nécessaire. Vérifie ton résultat par rapport aux critères. Si tu ne peux pas vérifier un critère, indique-le explicitement. Ne prétends jamais avoir effectué une action non réalisée.`});
  }
  const settings=getSettings(db);
  // An autonomous mission never bypasses an approval rule: tools configured as "ask" or "deny"
  // are not exposed to the background agent and therefore cannot be called unattended.
  const tools=buildToolset('autonomous').filter(tool=>{
    const externalActions=new Set(['telegram_send','email_send','calendar_create_event']);
    const mode=settings.toolApprovalModes[tool.name]??(tool.confirm||settings.confirmTools.includes(tool.name)||externalActions.has(tool.name)?'ask':'auto');
    return mode==='auto';
  });
  const ctx:ToolCtx={db,client,mode:'autonomous',conversationId,bus,workspaceDir,now};
  const status=await runAgent({db,client,conversationId,model,tools,ctx,extra:[await memoryContext(db,goal.goal,client)],signal,onEvent:()=>{}});
  if (status!=='stop') throw new Error(status==='aborted'?'Exécution interrompue.':'Limite de 12 étapes agent atteinte.');
  const last=getMessages(db,conversationId).findLast(m=>m.role==='assistant'&&typeof m.content==='string'&&m.content.trim());
  const output=(last?.content as string|undefined)??'';
  if (!output) throw new Error('Aucun résultat produit.');
  if (!budgetAvailable(db,goal.id,goal.budget)) throw new Error('Budget atteint avant la vérification du résultat.');
  const verification=await client.complete({model,messages:[
    {role:'system',content:'Tu es le vérificateur indépendant d’une étape de mission. Compare le résultat aux critères de réussite. Réponds uniquement en JSON valide : {"passed":boolean,"reason":"..."} . Ne considère pas une simple affirmation de réussite comme une preuve. Si les critères sont vagues, non démontrés ou partiellement satisfaits, passed=false.'},
    {role:'user',content:`Étape : ${step.title}\nCritères de réussite : ${step.successCriteria}\nRésultat à vérifier :\n${output}`}
  ]});
  recordUsage(db,{conversationId,model,...verification.usage});
  const raw=verification.content.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'');
  let verdict:any; try{verdict=JSON.parse(raw);}catch{throw new Error('Le vérificateur a retourné un résultat JSON invalide.');}
  if(verdict?.passed!==true) throw new Error(`Vérification non validée : ${typeof verdict?.reason==='string'?verdict.reason.slice(0,1000):'critères de réussite non démontrés'}`);
  db.prepare("UPDATE autonomous_objective_steps SET status='completed',result=?,error=NULL WHERE id=?").run(output,step.id);
}
async function runObjective(deps:Deps,id:string):Promise<void> {
  const {db,bus,now}=deps;
  const ac=new AbortController(); active.set(id,ac);
  db.prepare("UPDATE autonomous_objectives SET status='running',updated_at=? WHERE id=? AND status='queued'").run(now().toISOString(),id);
  try {
    let goal=getObjective(db,id); if (!goal) return;
    for (const step of goal.steps??[]) {
      if (ac.signal.aborted) break;
      const current=getObjective(db,id); if (!current || current.status==='cancelled') break;
      const fresh=current.steps?.find(s=>s.id===step.id);
      if (!fresh || fresh.status==='completed') continue;
      if (!budgetAvailable(db,id,goal.budget)) throw new Error('Budget de mission ou plafond global atteint.');
      db.prepare("UPDATE autonomous_objective_steps SET status='running',attempts=attempts+1,error=NULL WHERE id=?").run(step.id);
      try { await executeOne(deps,goal,{...fresh,status:'running',attempts:fresh.attempts+1},ac.signal); }
      catch(e) {
        const message=(e instanceof Error?e.message:String(e)).slice(0,1500);
        const attempts=(db.prepare('SELECT attempts FROM autonomous_objective_steps WHERE id=?').get(step.id) as {attempts:number}).attempts;
        db.prepare("UPDATE autonomous_objective_steps SET status=?,error=? WHERE id=?").run(attempts<2&&!ac.signal.aborted?'pending':'failed',message,step.id);
        if (!ac.signal.aborted && attempts<2) {
          await new Promise(r=>setTimeout(r,500));
          const retry=getObjective(db,id)?.steps?.find(s=>s.id===step.id);
          if(retry) {
            db.prepare("UPDATE autonomous_objective_steps SET status='running',attempts=attempts+1,error=NULL WHERE id=?").run(step.id);
            try { await executeOne(deps,goal,{...retry,status:'running',attempts:retry.attempts+1},ac.signal); }
            catch(retryError) {
              const retryMessage=(retryError instanceof Error?retryError.message:String(retryError)).slice(0,1500);
              db.prepare("UPDATE autonomous_objective_steps SET status='failed',error=? WHERE id=?").run(retryMessage,step.id);
              throw retryError;
            }
          }
        } else throw e;
      }
    }
    const current=getObjective(db,id);
    if (current?.status==='cancelled' || ac.signal.aborted) {
      db.prepare("UPDATE autonomous_objectives SET status='cancelled',updated_at=?,finished_at=? WHERE id=?").run(now().toISOString(),now().toISOString(),id);
    } else if (current?.steps?.every(s=>s.status==='completed')) {
      db.prepare("UPDATE autonomous_objectives SET status='completed',updated_at=?,finished_at=?,error=NULL WHERE id=?").run(now().toISOString(),now().toISOString(),id);
      const summary=current.steps.map(s=>`${s.title}: ${(s.result??'').slice(0,500)}`).join('\n');
      notify(db,bus,{title:`Mission terminée : ${current.title}`,body:summary.slice(0,1500),conversationId:current.steps.find(s=>s.conversationId)?.conversationId??undefined});
    } else {
      db.prepare("UPDATE autonomous_objectives SET status='failed',updated_at=?,finished_at=?,error='Une ou plusieurs étapes restent inachevées.' WHERE id=?").run(now().toISOString(),now().toISOString(),id);
    }
  } catch(e) {
    const message=(e instanceof Error?e.message:String(e)).slice(0,2000);
    db.prepare("UPDATE autonomous_objectives SET status='paused',updated_at=?,error=? WHERE id=? AND status='running'").run(now().toISOString(),message,id);
    notify(db,bus,{title:`Mission suspendue : ${getObjective(db,id)?.title??id}`,body:message});
  } finally { active.delete(id); }
}

export function resumeObjective(db:DatabaseSync,id:string):Objective|string {
  const goal=getObjective(db,id);
  if(!goal) return 'Objectif introuvable.';
  if(!['paused','failed'].includes(goal.status) || !goal.steps?.length) return 'Seul un objectif suspendu ou en échec avec un plan peut être repris.';
  db.prepare("UPDATE autonomous_objective_steps SET status='pending',attempts=0,error=NULL WHERE objective_id=? AND status IN ('failed','running')").run(id);
  db.prepare("UPDATE autonomous_objectives SET status='queued',error=NULL,finished_at=NULL,updated_at=? WHERE id=?").run(new Date().toISOString(),id);
  return getObjective(db,id)!;
}

export function startObjectiveQueue(deps:Deps):()=>void {
  deps.db.prepare("UPDATE autonomous_objectives SET status='paused',error='Redémarrage : reprise possible depuis la dernière étape validée.',updated_at=? WHERE status='running'").run(deps.now().toISOString());
  deps.db.prepare("UPDATE autonomous_objective_steps SET status='pending' WHERE status='running'").run();
  let busy=false,stopped=false;
  const tick=async()=>{if(busy||stopped)return;busy=true;try{
    const row=deps.db.prepare("SELECT id FROM autonomous_objectives WHERE status='queued' ORDER BY created_at,id LIMIT 1").get() as {id:string}|undefined;
    if(row) await runObjective(deps,row.id);
  } finally {busy=false;}};
  const timer=setInterval(()=>void tick().catch(e=>console.error('Objective queue failed',e)),1000);
  void tick().catch(e=>console.error('Objective queue failed',e));
  return ()=>{stopped=true;clearInterval(timer);for(const ac of active.values())ac.abort();};
}

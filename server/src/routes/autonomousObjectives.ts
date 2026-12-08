import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { approveObjective, cancelObjective, createObjective, getObjective, listObjectives, planObjective, resumeObjective } from '../autonomousObjectives.ts';

const nonEmpty=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0;
export function register(app:FastifyInstance,deps:AppDeps):void {
  const now=deps.now??(()=>new Date());
  app.get('/api/autonomous-objectives',async()=>listObjectives(deps.db));
  app.post('/api/autonomous-objectives',async(req,reply)=>{
    const body=(req.body??{}) as Record<string,unknown>;
    if(!nonEmpty(body.title)||!nonEmpty(body.goal)||(body.budget!==undefined&&typeof body.budget!=='number')) return reply.code(400).send({error:'title, goal et budget (optionnel) invalides.'});
    const result=createObjective(deps.db,{title:body.title,goal:body.goal,budget:body.budget as number|undefined},now());
    return typeof result==='string'?reply.code(400).send({error:result}):reply.code(201).send(result);
  });
  app.get('/api/autonomous-objectives/:id',async(req,reply)=>{
    const result=getObjective(deps.db,(req.params as {id:string}).id);
    return result??reply.code(404).send({error:'Objectif introuvable.'});
  });
  app.post('/api/autonomous-objectives/:id/plan',async(req,reply)=>{
    try { const result=await planObjective({db:deps.db,client:deps.client,bus:deps.bus,workspaceDir:deps.workspaceDir,now},(req.params as {id:string}).id);
      return typeof result==='string'?reply.code(409).send({error:result}):reply.send(result);
    } catch(e) { req.log.error({err:e},'Autonomous objective planning failed'); return reply.code(502).send({error:e instanceof Error?e.message:'Échec de planification.'}); }
  });
  app.post('/api/autonomous-objectives/:id/approve',async(req,reply)=>{
    const result=approveObjective(deps.db,(req.params as {id:string}).id);
    return typeof result==='string'?reply.code(409).send({error:result}):reply.code(202).send(result);
  });
  app.post('/api/autonomous-objectives/:id/resume',async(req,reply)=>{
    const result=resumeObjective(deps.db,(req.params as {id:string}).id);
    return typeof result==='string'?reply.code(409).send({error:result}):reply.code(202).send(result);
  });
  app.post('/api/autonomous-objectives/:id/cancel',async(req,reply)=>{
    const result=cancelObjective(deps.db,(req.params as {id:string}).id);
    return result?reply.send(result):reply.code(404).send({error:'Objectif introuvable.'});
  });
}

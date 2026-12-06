import {afterEach,beforeEach,expect,test} from 'vitest';
import {openDb} from '../src/db.ts';
import {buildApp} from '../src/app.ts';
import {EventBus} from '../src/events.ts';
import {fakeClient} from './fakes.ts';
let db:ReturnType<typeof openDb>,app:ReturnType<typeof buildApp>;
beforeEach(()=>{db=openDb(':memory:');app=buildApp({db,client:fakeClient([]),bus:new EventBus(),workspaceDir:'/tmp/marion-project-test'});});
afterEach(()=>db.close());
test('creates projects and associates new conversations explicitly',async()=>{
 const p=await app.inject({method:'POST',url:'/api/projects',payload:{name:'Alpha',instructions:'Règles Alpha',allowedTools:[]}});
 expect(p.statusCode).toBe(200);expect(p.json()).toMatchObject({name:'Alpha',instructions:'Règles Alpha',allowedTools:[],archived:false});
 expect((await app.inject({method:'POST',url:'/api/projects',payload:{name:'alpha'}})).statusCode).toBe(409);
 const c=await app.inject({method:'POST',url:'/api/conversations',payload:{projectId:p.json().id}});
 expect(c.statusCode).toBe(200);expect(c.json().projectId).toBe(p.json().id);
});
test('tracks decisions, requires evidence to validate requirements and exposes a project dashboard',async()=>{
 const p=(await app.inject({method:'POST',url:'/api/projects',payload:{name:'Beta'}})).json();
 const d=await app.inject({method:'POST',url:`/api/projects/${p.id}/decisions`,payload:{title:'Choisir SQLite',description:'Base locale'}});
 expect(d.statusCode).toBe(200);expect(d.json().status).toBe('proposed');
 expect((await app.inject({method:'PATCH',url:`/api/projects/${p.id}/decisions/${d.json().id}`,payload:{status:'accepted'}})).json().status).toBe('accepted');
 expect((await app.inject({method:'POST',url:`/api/projects/${p.id}/requirements`,payload:{title:'Tests verts',status:'validated'}})).statusCode).toBe(400);
 const r=await app.inject({method:'POST',url:`/api/projects/${p.id}/requirements`,payload:{title:'Tests verts',status:'validated',evidence:'CI 12/12'}});
 expect(r.statusCode).toBe(200);expect(r.json().status).toBe('validated');
 const dashboard=(await app.inject(`/api/projects/${p.id}`)).json();
 expect(dashboard.decisions).toHaveLength(1);expect(dashboard.requirements).toHaveLength(1);expect(dashboard.events.length).toBeGreaterThanOrEqual(4);
 expect(()=>db.prepare('UPDATE project_events SET summary=? WHERE id=?').run('changed',dashboard.events[0].id)).toThrow();
});
test('links tasks and documents, then preserves tasks and conversations when a project is deleted',async()=>{
 const p=(await app.inject({method:'POST',url:'/api/projects',payload:{name:'Gamma'}})).json();
 const task=(await app.inject({method:'POST',url:'/api/tasks',payload:{title:'Build',projectId:p.id}})).json();expect(task.projectId).toBe(p.id);
 db.prepare('INSERT INTO kb_files(path,mtime,size) VALUES(?,?,?)').run('spec.md',1,12);
 expect((await app.inject({method:'POST',url:`/api/projects/${p.id}/documents`,payload:{path:'spec.md'}})).statusCode).toBe(200);
 const c=(await app.inject({method:'POST',url:'/api/conversations',payload:{projectId:p.id}})).json();
 expect((await app.inject({method:'DELETE',url:`/api/projects/${p.id}`})).statusCode).toBe(200);
 expect((db.prepare('SELECT project_id FROM conversations WHERE id=?').get(c.id) as {project_id:string|null}).project_id).toBeNull();
 expect((db.prepare('SELECT project_id FROM tasks WHERE id=?').get(task.id) as {project_id:string|null}).project_id).toBeNull();
 expect((await app.inject(`/api/projects/${p.id}`)).statusCode).toBe(404);
});
test('rejects unindexed documents and does not expose global task rows to project task listing',async()=>{
 const p=(await app.inject({method:'POST',url:'/api/projects',payload:{name:'Delta'}})).json();
 const c=(await app.inject({method:'POST',url:'/api/conversations',payload:{projectId:p.id}})).json();
 expect((await app.inject({method:'POST',url:`/api/projects/${p.id}/documents`,payload:{path:'not-indexed.md'}})).statusCode).toBe(404);
 const a=db.prepare('INSERT INTO tasks(title,created_at) VALUES(?,?)').run('global',new Date().toISOString());
 const b=db.prepare('INSERT INTO tasks(title,created_at,project_id) VALUES(?,?,?)').run('local',new Date().toISOString(),p.id);
 const {listTasks}=await import('../src/tools/tasks.ts');
 expect(listTasks(db,{includeDone:true,projectId:p.id}).map(t=>t.title)).toEqual(['local']);
 expect(listTasks(db,{includeDone:true,projectId:null}).map(t=>t.title)).toEqual(['global']);
 expect(c.projectId).toBe(p.id);expect(Number(a.lastInsertRowid)).not.toBe(Number(b.lastInsertRowid));
});

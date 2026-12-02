import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import os from 'node:os';
// Run from the repo root: node worker/worker.test.mjs [--live]   (--live makes one real call to the model server)
const TMP=os.tmpdir()+'/ea-worker-'+process.pid+'.mjs'; fs.copyFileSync('worker/index.js',TMP); const w=(await import(TMP)).default; fs.unlinkSync(TMP);
const raw=new DatabaseSync(':memory:'); raw.exec(fs.readFileSync('schema.sql','utf8')); raw.exec('PRAGMA foreign_keys=ON');
const DB={prepare:q=>{const mk=a=>({bind:(...b)=>mk(b),run:async()=>raw.prepare(q).run(...a),first:async()=>raw.prepare(q).get(...a)??null,all:async()=>({results:raw.prepare(q).all(...a)})});return mk([])}};
let calls=0,last; const real=globalThis.fetch; let live=false;
globalThis.fetch=async(u,o)=>{calls++;last={u:String(u),b:JSON.parse(o.body)};return live?real(u,o):new Response(JSON.stringify({text:'stub'}),{status:200})};
const env={DB,JWT_SECRET:'x'.repeat(40),LLM_API_URL:'https://llm-api-1097587800570.us-central1.run.app'};
const req=async(path,o={},e=env)=>{const r=await w.fetch(new Request('https://w.test'+path,{method:o.method||(o.body?'POST':'GET'),headers:{'Content-Type':'application/json',...(o.t?{Authorization:'Bearer '+o.t}:{})},body:o.body&&JSON.stringify(o.body)}),e);return [r.status,await r.json().catch(()=>null)]};
let bad=0; const ok=(n,c,x='')=>{if(!c)bad++;console.log(c?'PASS':'FAIL',n,c?'':JSON.stringify(x))}; const M={messages:[{role:'user',content:'Say hello.'}]};
let r;
r=await req('/api/health',{}, {...env,JWT_SECRET:undefined}); ok('health works without secret',r[0]===200,r);
r=await req('/api/session',{method:'POST',body:{}},{...env,JWT_SECRET:undefined}); ok('no secret -> 503',r[0]===503,r);
r=await req('/api/session',{method:'POST',body:{}},{...env,JWT_SECRET:'ethicalaiditor-dev-secret-change-in-production'}); ok('old public secret -> 503',r[0]===503,r);
r=await req('/api/models'); ok('models lists only the 350m',r[0]===200&&Object.keys(r[1].models).length===1,r);
r=await req('/api/debug/vm'); ok('debug route gone, no model call',r[0]===404&&calls===0,r);
for(const p of ['/api/huggingface','/api/generate','/api/chat']){r=await req(p,{body:{...M,prompt:'x'}}); ok(p+' without token -> 401, no model call',r[0]===401&&calls===0,r)}
r=await req('/api/huggingface',{t:'a.b.c',body:M}); ok('garbage token -> 401',r[0]===401&&calls===0,r);
const T=(await req('/api/session',{method:'POST',body:{}}))[1].token; ok('session issues token',!!T);
r=await req('/api/huggingface',{t:T,body:{...M,model:'evil/expensive',manuscriptContext:'y'.repeat(5000)}}); ok('valid call works, model forced to allowlist',r[0]===200&&r[1].text==='stub'&&r[1].model.endsWith('350m-Preview'),r); ok('context trimmed, /chat used',last.b.manuscriptContext.length===800&&last.u.endsWith('/chat'),last);
r=await req('/api/generate',{t:T,body:{prompt:'hi',model:'toString'}}); ok('legacy generate works, odd model name safe',r[0]===200&&r[1].generated_text==='stub'&&r[1].model.endsWith('350m-Preview'),r);
for(let i=0;i<3;i++) await req('/api/chat',{t:T,body:M}); let c=calls; r=await req('/api/chat',{t:T,body:M}); ok('6th anonymous call -> 429, no model call',r[0]===429&&calls===c,r);
const T2=(await req('/api/session',{method:'POST',body:{}}))[1].token; raw.exec("UPDATE tenant_rate_limits SET calls_today=200"); r=await req('/api/chat',{t:T2,body:M}); ok('global cap -> 429 for a new tenant',r[0]===429&&calls===c,r);
raw.exec("UPDATE tenant_rate_limits SET calls_today=0"); r=await req('/api/chat',{t:T2,body:M},{...env,DB:undefined}); ok('no database -> 503 (fails closed)',r[0]===503,r);
r=await req('/api/chat',{t:T2,body:M},{...env,LLM_API_URL:undefined}); ok('no model server -> clear 503',r[0]===503&&/not configured/.test(r[1].error),r);
ok('calls were logged',raw.prepare('SELECT count(*) n FROM inference_logs').get().n>=5);
if(process.argv.includes('--live')){ live=true; const t0=Date.now(); r=await req('/api/huggingface',{t:T2,body:M}); console.log('LIVE Cloud Run call:',r[0],((Date.now()-t0)/1000).toFixed(1)+'s',JSON.stringify(r[1]).slice(0,260));
if(r[0]!==200){const t1=Date.now(); r=await req('/api/huggingface',{t:T2,body:M}); console.log('LIVE retry:',r[0],((Date.now()-t1)/1000).toFixed(1)+'s',JSON.stringify(r[1]).slice(0,260))}
ok('live call returned text',r[0]===200&&!!r[1].text,r); }
console.log(bad?bad+' FAILED':'ALL PASSED');

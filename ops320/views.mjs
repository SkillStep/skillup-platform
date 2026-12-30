import {chromium,request} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const web='https://skillupshop.codistan.org';
assert.equal(process.env.STAGING_WEB_URL,web);
const fixtures=JSON.parse(readFileSync(process.env.WORK+'/qa.json'));
const names=["ai-tools-study-work", "applied-ai-workflows", "cybersecurity-digital-safety", "data-analytics-dashboards", "digital-marketing-foundations", "freelancing-foundations", "interview-workplace-communication", "practical-english-study-work", "prompt-engineering-generative-ai", "sales-client-negotiation"];
const browser=await chromium.launch({headless:true});
const contexts=[];
let step='auth';
try{
 for(const f of fixtures){
  const mobile=f.mode==='mobile';
  const ctx=await browser.newContext({baseURL:web,isMobile:mobile,hasTouch:mobile,viewport:mobile?{width:360,height:800}:{width:1440,height:900},serviceWorkers:'block'});
  contexts.push(ctx);
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===web?r.continue():r.abort());
  const login=await ctx.request.post('/api/v1/auth/password/login',{data:{phone:f.phone,password:f.password},headers:{origin:web},maxRedirects:0});
  assert.equal(login.status(),200);assert((await ctx.cookies()).some(c=>c.httpOnly&&c.secure&&c.domain==='skillupshop.codistan.org'));
 }
 const ids=[];
 for(const [i,ctx] of contexts.entries()){
  const mode=fixtures[i].mode,page=await ctx.newPage();
  const modules=new Set(),runs=new Set();let failure=0;
  async function probe(path,body,expected=200){
   const x=await page.evaluate(async([url,body])=>{
    const r=await fetch('/api/v1/assessments/expansion'+url,{method:body?'POST':'GET',...(body?{body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{}),cache:'no-store',redirect:'error',credentials:'same-origin',signal:AbortSignal.timeout(15000)});
    return {code:r.status,noCache:r.headers.get('cache-control')?.includes('no-store'),v:r.status===200?await r.json():null}
   },[path,body]);
   if(x.code!==expected){console.log('QA_API_STATUS',step,x.code,'expected',expected);throw Error('unexpected')}
   if(expected===200){
    assert(x.noCache);
    assert(!/"(correctOptionKeys|correctOrder|correctPairs|private_payload|privateEvaluation|private_response|reference|expected|evaluation)":/.test(JSON.stringify(x.v)));
   }
   return x.v;
  }
  for(const slug of names){
   step='course_path';
   const r=await page.goto('/en/paths/'+slug,{waitUntil:'domcontentloaded'});assert.equal(r.status(),200);
   await page.locator('#path-title').waitFor();
   assert.equal(await page.getByText(/Module assessments|manual review/i).count(),0);
   step='course';
   const list=(await probe('/courses/'+slug+'?locale=en')).modules;
   assert.equal(list.length,6);
   for(const {moduleId} of list){
    step='start';const p='/modules/'+moduleId+'/runs';
    const run=await probe(p,{locale:'en'});assert.equal(run.state,'active');
    assert(run.next.definition.prompt.trim());assert(run.next.attemptsRemaining>0);
    step='read';
    const path='/runs/'+run.runId;
    assert.deepEqual(await probe(path),run);
    step='resume';
    assert.deepEqual(await probe(p,{locale:'en'}),run);
    step='invalid';
    await probe(path+'/submissions',{malformed:true},400);
    if(!i)ids.push(run.runId);
    else if(modules.size%6===0)await probe('/runs/'+ids[modules.size],null,404);
    modules.add(moduleId);runs.add(run.runId);
    await delay(1150);
   }
  }
  assert.equal(modules.size,60);assert.equal(runs.size,60);
  console.log('QA_LIVE_GRADED',mode,'10 courses, 60 initializations, reads, resumes and malformed-response rejections, 0 leaked keys, 0 scores posted');
  if(i)console.log('QA_DENIED 10 cross-learner reads returned 404');
  await page.close();
 }
}catch(e){console.log('QA_BROWSER_FAILURE',step,e.name,e.stack?.match(/phase-one-views.mjs:(\d+)/)?.[1]);process.exitCode=1}
finally{for(const c of contexts)await c.close();await browser.close()}

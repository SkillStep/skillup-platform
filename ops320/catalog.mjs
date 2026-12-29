// Staging practice only. The deployment operator records an owner attestation.
// This action does not issue certificates or submit any individual review decisions.
import {createDatabaseClient} from "/app/node_modules/@skillup/database/dist/index.js";
import {createHash,randomUUID} from "node:crypto";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {planDrafts,stableId} from "./level-practice-preflight.mjs";
import {loadBank} from "./level-practice-scope.mjs";
const sha=x=>createHash("sha256").update(x).digest("hex");
const hash=x=>sha(JSON.stringify(x));
const release="2c031cc3551c4102a01de7aca628bf3deb0cbd6e";
const digest="e327786f475d563526b82f06449b38354dd1c77647717ccf87b5bb8b6d3a15cb";
const firstDigest="4e281d795a0a851ca672d02322a70fd162f5591467b428062f58484e2cc911bc";
const target=new Set(["applied-ai-workflows","cybersecurity-digital-safety","data-analytics-dashboards","sales-client-negotiation"]);
function selectPlan(root,rows){
 const bundle=loadBank(root,false);
 assert.equal(bundle.digest,digest);
 assert.equal(loadBank(root,true).digest,firstDigest);
 const levels=bundle.levels.filter(l=>target.has(l.skill));
 assert.equal(levels.length,120);
 assert.equal(new Set(levels.map(l=>l.moduleId)).size,24);
 assert.equal(new Set(levels.map(l=>l.challenges.map(q=>q.type).join("-"))).size,120);
 const bindings=rows.filter(r=>target.has(r.skill_slug));
 assert.equal(bindings.length,120);assert.equal(new Set(bindings.map(r=>r.level_version_id)).size,120);
 assert.equal(rows.filter(r=>r.active_requirement_count===1).length,258);
 for(const r of rows.filter(r=>!target.has(r.skill_slug))){
  assert.equal(r.level_version_id,stableId(firstDigest,r.level_id,"draft-level"));
  assert.equal(r.challenge_count,10);assert.equal(r.format_count,7);assert.equal(r.max_points,100);
 }
 const plan=planDrafts({levels,bindings,bankSetSha256:digest});
 assert.equal(plan.matched,120);assert.equal(plan.missing.length,0);
 assert.equal(plan.questionCount,1200);
 return plan;
}
const n=120;
const run=process.env.RUN320;
const action=process.argv[2];
const sql=readFileSync(new URL("./level-practice-audit.sql",import.meta.url),"utf8");
const inventory=sql.slice(sql.indexOf("with published as ("),sql.indexOf(";",sql.indexOf("with published as (")));
let db,cn,step="validate staging";
const q=(stmt,values=[])=>cn.query(stmt,values);
async function one(stmt,args) { const {rows}=await q(stmt,args);assert.equal(rows.length,1);return rows[0]; }
const getCatalog=async()=> (await q(inventory)).rows;
const marker="Codistan staging | Phase 2 practice #320 | ";
const reason=marker+"Owner authorized the four-skill staging rollout. No additional independent review decisions recorded by the operator. Selection "+digest+" | release "+release+" | waseem99 | Actions "+run;
async function importDrafts(plan) {
 for(const l of plan.plans) {
  const pinned=await one("select id,version,lesson_version_id from level_versions where id=$1 and state='published' for share",[l.oldVersionId]);
  assert.equal(pinned.id,l.oldVersionId);assert.equal(pinned.version,l.oldVersion);assert.equal(pinned.lesson_version_id,l.lessonVersionId);
  const counters=await one("select (select max(version)::int from level_versions where level_id=$1 and locale='en') as version,(select max(sort_order)::int from challenges where level_id=$1) as sort",[l.levelId]);
  assert.equal(counters.version+1,l.newVersion);assert.equal(counters.sort+1,l.questions[0].sortOrder);
  assert.deepEqual((await q("select id,code,statement from learning_objectives where level_version_id=$1 and assessable order by code,id",[l.oldVersionId])).rows,l.pinnedObjectives);
  await q("insert into level_versions(id,level_id,lesson_version_id,version,locale,title,public_summary,instructions,estimated_minutes,state,index_policy) select $1,level_id,lesson_version_id,$2,locale,title,public_summary,instructions,estimated_minutes,'draft','noindex' from level_versions where id=$3",[l.draftVersionId,l.newVersion,l.oldVersionId]);
  await q("insert into learning_objectives(level_version_id,code,statement,assessable,sort_order) select $1,code,statement,assessable,sort_order from learning_objectives where level_version_id=$2",[l.draftVersionId,l.oldVersionId]);
  await q("insert into content_source_references(level_version_id,kind,title,locator) values($1,'internal_editorial','Owner-confirmed Codistan Phase 2 practice #320',$2)",[l.draftVersionId,digest]);
  for(const item of l.questions) {
   const x=item.question;
   await q("insert into challenges(id,level_id,slug,sort_order) values($1,$2,$3,$4)",[item.id,l.levelId,item.slug,item.sortOrder]);
   await q("insert into challenge_versions(id,challenge_id,level_version_id,version,locale,type,prompt,explanation,public_payload,points,state) values($1,$2,$3,1,'en',$4,$5,$6,$7,$8,'draft')",[item.versionId,item.id,l.draftVersionId,x.type,x.prompt,x.explanation,JSON.stringify(x.publicPayload),x.points]);
   for(const [i,o] of (x.options??[]).entries()) await q("insert into challenge_answer_options(challenge_version_id,option_key,label,accessible_label,sort_order) values($1,$2,$3,$4,$5)",[item.versionId,o.key,o.label,o.accessibleLabel??null,i]);
   await q("insert into challenge_evaluations(challenge_version_id,private_evaluation) values($1,$2)",[item.versionId,JSON.stringify(x.privateEvaluation)]);
  }
 }
 await q("set constraints all immediate");
}
async function publishPractice(plan){
 const ids=plan.plans.map(l=>l.draftVersionId);
 for(const [state,col] of [["in_review",""],["approved",",reviewed_at=now()"],["published",",published_at=now()"]]) {
  await q(`update level_versions set state=$2${col} where id=any($1::uuid[])`,[ids,state]);
  await q(`update challenge_versions set state=$2${col} where level_version_id=any($1::uuid[])`,[ids,state]);
 }
 await q("set constraints all immediate");
 const counts=await one(`select count(distinct lv.id)::int levels,count(cv.id)::int questions,count(e.challenge_version_id)::int evaluations,count(distinct cv.type)::int formats
 from level_versions lv join challenge_versions cv on cv.level_version_id=lv.id join challenge_evaluations e on e.challenge_version_id=cv.id where lv.id=any($1::uuid[]) and cv.state='published' and lv.state='published'`,[ids]);
 assert.deepEqual(counts,{levels:n,questions:n*10,evaluations:n*10,formats:7});
 // Verify actual protected evaluation and public content round-trip, not merely row counts.
 const rows=(await q(`select cv.id,cv.challenge_id,cv.type,cv.prompt,cv.explanation,cv.public_payload,cv.points,e.private_evaluation,
 coalesce((select jsonb_agg(jsonb_build_object('key',o.option_key,'label',o.label,'accessibleLabel',o.accessible_label) order by o.sort_order) from challenge_answer_options o where o.challenge_version_id=cv.id),'[]'::jsonb) as options
 from challenge_versions cv join challenge_evaluations e on e.challenge_version_id=cv.id where cv.level_version_id=any($1::uuid[])`,[ids])).rows;
 const map=new Map(rows.map(r=>[r.id,r]));
 for(const l of plan.plans)for(const item of l.questions){
  const r=map.get(item.versionId),x=item.question;assert.ok(r);
  assert.equal(r.challenge_id,item.id);assert.equal(r.type,x.type);assert.equal(sha(r.prompt),sha(x.prompt));assert.equal(sha(r.explanation),sha(x.explanation));
  assert.deepEqual(r.public_payload,x.publicPayload);assert.deepEqual(r.private_evaluation,x.privateEvaluation);assert.equal(r.points,x.points);
  assert.deepEqual(r.options,(x.options??[]).map(o=>({key:o.key,label:o.label,accessibleLabel:o.accessibleLabel??null})));
 }
}
async function transition(before,plan,operator) {
 const lookup=new Map(plan.plans.map(p=>[p.oldVersionId,p]));
 const grouped=new Set(before.filter(r=>lookup.has(r.level_version_id)).map(r=>r.skill_id));
 assert.equal(grouped.size,4);
 let replaced=0;
 for(const skillId of [...grouped].sort()){
  const old=await one("select * from skill_completion_requirement_sets where skill_id=$1 and status='active' for update",[skillId]);
  assert.equal(old.requirement_version,2);
  assert.ok(old.required_capstone&&old.minimum_pass_percent===80&&old.retries_allowed);
  const chosen=old.level_version_ids.map(id=>lookup.get(id));
  assert.ok(chosen.every(Boolean));
  assert.equal(chosen.length,before.filter(r=>r.skill_id===skillId).length);
  const previous=(await q("select id from challenge_versions where level_version_id=any($1::uuid[]) and state='published'",[old.level_version_ids])).rows.map(r=>r.id);
  assert.deepEqual(previous.sort(),old.challenge_version_ids.slice().sort());
  const lv=chosen.map(l=>l.draftVersionId), cv=chosen.flatMap(l=>l.questions.map(x=>x.versionId));
  assert.equal(new Set(lv).size,chosen.length);
  assert.equal(new Set(cv).size,chosen.length*10);
  const content=hash({selection:digest,skillId,lv,cv});
  assert.equal((await q("update skill_completion_requirement_sets set status='retired' where id=$1 and status='active'",[old.id])).rowCount,1);
  const next=await one(`insert into skill_completion_requirement_sets(skill_id,skill_version_id,requirement_version,level_version_ids,challenge_version_ids,content_digest,minimum_pass_percent,required_capstone,retries_allowed,status,approved_by,approved_at,approval_reason)
  select skill_id,skill_version_id,requirement_version+1,$2,$3,$4,minimum_pass_percent,required_capstone,retries_allowed,'active',$5,now(),$6 from skill_completion_requirement_sets where id=$1 and status='retired' returning id`,[old.id,lv,cv,content,operator,reason]);
  await q(`insert into privileged_audit_events (actor_user_id,actor_role,action,target_type,target_id,result,reason,correlation_id,release_sha,metadata)
  values ($1,'publisher','staging_qa.practice_release','skill',$2,'succeeded',$3,$4,$5,$6::jsonb)`,[operator,skillId,reason,randomUUID(),release,JSON.stringify({run,scope:"Codistan staging only",previous:old.id,successor:next.id,selection:digest,levels:lv.length,questions:cv.length,authority:"owner confirmation via waseem99",actionedBy:"staging operator"})]);
  replaced+=lv.length;
 }
 assert.equal(replaced,n);
}
async function verify(before,plan) {
 const after=await getCatalog();
 assert.equal(after.length,258);
 const map=new Map(plan.plans.map(l=>[l.levelId,l]));
 const old=new Map(before.map(l=>[l.level_id,l]));
 let outside=0,inside=0;
 for(const row of after){
  const l=map.get(row.level_id),prior=old.get(row.level_id);
  if(!l){assert.deepEqual({...row,progress_count:0},{...prior,progress_count:0});outside++;continue;}
  for(const key of ["skill_slug","module_id","level_title","lesson_version_id","locale"])assert.equal(row[key],prior[key]);
  assert.equal(row.level_version_id,l.draftVersionId);
  assert.equal(row.level_content_version,l.newVersion);
  assert.equal(row.format_count,7);assert.equal(row.max_points,100);assert.equal(row.challenge_count,10);
  assert.equal(row.active_requirement_count,1);assert.equal(row.duplicate_published_versions,0);
  assert.ok(row.progress_count>=prior.progress_count);
  const obj=r=>r.objectives.map(x=>[x.code,x.statement]);
  assert.deepEqual(obj(row),obj(prior));
  inside++;
 }
 assert.equal(outside,138);assert.equal(inside,120);
 const items=(await q(`select c.level_id,cv.level_version_id,c.id,cv.type,cv.points,cv.prompt from challenges c join challenge_versions cv on cv.challenge_id=c.id join challenge_evaluations e on e.challenge_version_id=cv.id
 where cv.state='published' and cv.locale='en' and cv.level_version_id=any($1::uuid[]) and cv.public_payload->>'practicePolicy'='level_practice_v1' and e.private_evaluation->>'policy'='level_practice_v1'`,[plan.plans.map(p=>p.draftVersionId)])).rows;
 assert.equal(hash(items.map(i=>[i.level_id,i.id,i.type,i.points,i.prompt]).sort()),"523ba0bb522de450f99d505ccbdfe93cb8d6d03a1abb9d217c363a73732efcd9");
 const sets=(await q("select level_version_ids,challenge_version_ids from skill_completion_requirement_sets where status='active' and approval_reason=$1",[reason])).rows;
 assert.equal(sets.length,4);
 assert.deepEqual(sets.flatMap(s=>s.level_version_ids).sort(),plan.plans.map(p=>p.draftVersionId).sort());
 assert.deepEqual(sets.flatMap(s=>s.challenge_version_ids).sort(),plan.plans.flatMap(p=>p.questions.map(x=>x.versionId)).sort());
}
try{
 assert.match(run,/^\d+-\d+$/);
 assert.ok(["rehearse","apply"].includes(action));
 assert.equal(process.env.APP_ENV,"staging");
 assert.equal(process.env.PUBLIC_APP_URL,"https://skillupshop.codistan.org");
 assert.equal(process.env.RELEASE_SHA,release);
 const addr=new URL(process.env.DATABASE_URL);
 assert.equal(addr.pathname,"/skillup_staging");assert.equal(addr.username,"skillup_staging");
 const root=new URL("./bank",import.meta.url).pathname;
 assert.equal(loadBank(root,false).digest,digest);
 db=createDatabaseClient({connectionString:addr.href,maxConnections:1});
 cn=await db.pool.connect();
 await q("begin isolation level repeatable read read only");
 assert.ok((await one("select current_database()='skillup_staging' and current_user='skillup_staging' as ok")).ok);
 step="inventory";
 const before=await getCatalog();
 assert.equal(before.length,258);
 assert.equal(new Set(before.map(x=>x.level_id)).size,258);
 const plan=selectPlan(root,before);
 const byId=new Set(plan.plans.map(l=>l.levelId));
 const selected=before.filter(r=>byId.has(r.level_id));
 assert.equal(hash(selected.map(r=>[r.level_id,r.skill_slug,r.module_id,r.level_title]).sort()),"deb898668760d177f31cc56f20e5b88f727295f3f8d5737bef5e9e0ac6dff13c");
 assert.equal(selected.reduce((a,r)=>a+r.challenge_count,0),360);
 assert.equal(selected.filter(r=>r.challenge_count===3).length,120);
 await q("rollback");
 console.log("Exact 120-level plan verified across 258 current bindings");
 const operatorSql=`select distinct u.id from user_email_identities e join users u on u.id=e.user_id join admin_role_assignments a on a.user_id=u.id join admin_principals p on p.user_id=u.id where e.email_normalized='staging.admin@skillup.test' and e.verified_at is not null and u.status='active' and a.role='publisher' and a.revoked_at is null and p.status='active'`;
 for(const phase of action==="apply"?["rollback","commit"]:["rollback"]){
  step="guard";
  await q("begin isolation level repeatable read");
  await q("set local statement_timeout='45s'");await q("set local lock_timeout='4s'");
  assert.ok((await one("select pg_try_advisory_xact_lock(320,20261229) as ok")).ok);
  const operator=(await one(operatorSql)).id;
  const current=await getCatalog();
  assert.deepEqual(current.map(r=>({...r,progress_count:0})),before.map(r=>({...r,progress_count:0})));
  step="insert successors";await importDrafts(plan);
  step="publish and compare content";await publishPractice(plan);
  step="bind requirements";await transition(before,plan,operator);
  step="verify";await q("set constraints all immediate");await verify(before,plan);
  step=phase;await q(phase);
  console.log(phase.toUpperCase()+" verified 120 levels, 1200 exact questions, options and evaluators, 100 points and 7 formats per level, 4 successor requirements, 138 unaffected");
 }
 await q("begin isolation level repeatable read read only");
 step="independent readback";
 if(action==="apply")await verify(before,plan);
 else assert.deepEqual((await getCatalog()).map(r=>r.level_version_id),before.map(r=>r.level_version_id));
 await q("rollback");
 console.log("Fresh readback passed for "+action);
}catch(error){
 console.error("Stopped at "+step+" code "+(/^[A-Z0-9_]{1,25}$/.test(error.code)?error.code:"check")+" constraint "+(/^[a-z_]{2,75}$/.test(error.constraint)?error.constraint:"-")+" location "+(error.stack?.match(/catalog.mjs:(\d+)/)?.[1]??"-"));process.exitCode=1;
}finally{if(cn){await cn.query("rollback").catch(()=>{});cn.release();}if(db)await db.close();}

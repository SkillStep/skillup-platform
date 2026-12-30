// Dedicated short-lived staging QA fixtures, never modify an existing identity.
import {createDatabaseClient} from "/app/node_modules/@skillup/database/dist/index.js";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
const run=process.env.RUN320;
let db,cn,stage="guard";
const q=(s,v=[])=>cn.query(s,v);
const one=async(s,v)=>{const {rows}=await q(s,v);assert.equal(rows.length,1);return rows[0]};
try{
 assert.equal(process.env.RELEASE_SHA,"e5b429f38fd60e5f013c20f41a887a52a12f8321");
 assert.equal(process.env.APP_ENV,"staging");assert.equal(process.env.PUBLIC_APP_URL,"https://skillupshop.codistan.org");
 const addr=new URL(process.env.DATABASE_URL);
 assert.equal(addr.pathname,"/skillup_staging");assert.equal(addr.username,"skillup_staging");
 assert.match(run,/^\d+-\d+-[012]$/);
 const {upsertLearnerPasswordCredential}=await import(pathToFileURL(resolve("dist/learner-password.js")));
 const fixtures=JSON.parse(readFileSync(0,"utf8"));
 assert.equal(fixtures.length,2);
 db=createDatabaseClient({connectionString:addr.href,maxConnections:1});cn=await db.pool.connect();
 await q("begin");
 assert.ok((await one("select current_database()='skillup_staging' and current_user='skillup_staging' as ok")).ok);
 for(const [i,f] of fixtures.entries()){
  assert.match(f.phone,/^\+92399[0-9]{7}$/);assert.ok(f.password.length>35);
  assert.equal(f.mode,i===0?"desktop":"mobile");
  const label="QA grade 320 "+f.mode+" "+run;
  if(process.argv[2]==="create"){
   stage="new identity";
   const user=(await one("insert into users (status,created_at,updated_at) values ('active',now(),now()) returning id")).id;
   await q("insert into user_phone_identities (user_id,phone_normalized,phone_display,verified_at,created_at,updated_at) values ($1,$2,$3,now(),now(),now())",[user,f.phone,"0"+f.phone.slice(3)]);
   await q("insert into learner_profiles (user_id, display_name, locale, age_band, onboarding_status,created_at,updated_at) values ($1,$2,'en','unspecified','completed',now(),now())",[user,label]);
   await upsertLearnerPasswordCredential(cn,{userId:user,password:f.password});
   stage="test entitlement";
   const plan=await one("select v.id from commercial_plan_versions v join commercial_plans p on p.id=v.plan_id where p.code='premium-monthly' and p.status='active' and v.status='active' order by v.version desc limit 1");
   const ent=await one("insert into entitlements(user_id,plan_version_id,source_order_id,status,starts_at,ends_at,created_at,updated_at) values ($1,$2,null,'active',now(),now()+interval '2 hours',now(),now()) returning id",[user,plan.id]);
   await q("insert into entitlement_events (entitlement_id,action,actor_type,reason,previous_status,next_status,created_at) values ($1,'activate','system',$2,null,'active',now())",[ent.id,label]);
   stage="limited temporary assessment access";
   const eligible=await q("insert into v2x_grants(bank_id,user_id,expires_at) select r.bank_id,$1,now()+interval '30 minutes' from v2x_releases r join v2x_banks b on b.id=r.bank_id and r.content_digest=b.content_digest where r.withdrawn_at is null and b.state='frozen'",[user]);
   assert.equal(eligible.rowCount,60);
   assert.equal((await one("select count(*)::int n from v2x_banks where v2x_has_access($1,id)",[user])).n,60);
   await q("insert into privileged_audit_events(actor_user_id,actor_role,action,target_type,target_id,result,reason,correlation_id,release_sha,metadata) values(null,'staging_qa_provisioner','staging_qa.premium_ready','user',$1,'succeeded',$2,$3,$4,$5::jsonb)",[user,label,randomUUID(),process.env.RELEASE_SHA,JSON.stringify({run,mode:f.mode})]);
  } else {
   assert.equal(process.argv[2],"close");
   stage="reconcile";
   const user=(await one(`select p.user_id from learner_profiles p join user_phone_identities t on p.user_id=t.user_id
   where p.display_name=$1 and t.phone_normalized=$2 and exists(select 1 from privileged_audit_events e where e.target_id::text=p.user_id::text and e.reason=$1 and e.action='staging_qa.premium_ready')`,[label,f.phone])).user_id;
   const result=await one("select count(distinct bank_id)::int banks,count(*)::int runs from v2x_runs where user_id=$1",[user]);
   console.log("QA_GRADED_READBACK",f.mode,JSON.stringify(result));
   stage="close temporary access";
   const granted=await q("update v2x_grants set revoked_at=now() where user_id=$1 and revoked_at is null",[user]);
   assert.equal(granted.rowCount,60);
   await q("update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null",[user]);
   await q("delete from learner_password_credentials where user_id=$1",[user]);
   await q("delete from user_phone_identities where user_id=$1 and phone_normalized=$2",[user,f.phone]);
   const ent=await one("update entitlements set status='revoked',revoked_at=now(),updated_at=now() where user_id=$1 and status='active' returning id",[user]);
   await q("insert into entitlement_events(entitlement_id,action,actor_type,reason,previous_status,next_status,created_at) values($1,'revoke','system',$2,'active','revoked',now())",[ent.id,label]);
   const check=await one("select (select count(*) from auth_sessions where user_id=$1 and revoked_at is null)+(select count(*) from learner_password_credentials where user_id=$1)+(select count(*) from user_phone_identities where user_id=$1)+(select count(*) from entitlements where user_id=$1 and revoked_at is null)+(select count(*) from v2x_grants where user_id=$1 and revoked_at is null) as live",[user]);
   assert.equal(Number(check.live),0);console.log("QA_REVOKED",f.mode,"temporary login and 60 grants");
  }
 }
 await q("commit");
 console.log("Dedicated synthetic staging accounts "+process.argv[2]+" succeeded");
}catch(err){
 console.error("Staging fixtures halted at "+stage+" "+(/^[A-Z0-9_]+$/.test(err.code)?err.code:"check")+" "+(/^[a-z_]+$/.test(err.constraint)?err.constraint:"-"));process.exitCode=1;
}finally{if(cn){await cn.query("rollback").catch(()=>{});cn.release()}if(db)await db.close();}

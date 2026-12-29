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
 assert.equal(process.env.RELEASE_SHA,"f773db123bc21abe631169510cc81597222155e2");
 assert.equal(process.env.APP_ENV,"staging");assert.equal(process.env.PUBLIC_APP_URL,"https://skillupshop.codistan.org");
 const addr=new URL(process.env.DATABASE_URL);
 assert.equal(addr.pathname,"/skillup_staging");assert.equal(addr.username,"skillup_staging");
 assert.equal(process.env.FEATURE_PAYMENT_SERVICE_ENABLED,"true");
 assert.equal(new URL(process.env.PAYMENT_SERVICE_BASE_URL).origin,"https://payments.staging.codistan.org");
 assert.equal(new URL(process.env.PAYMENT_SERVICE_APP_RETURN_URL).origin,process.env.PUBLIC_APP_URL);
 assert.equal(new URL(process.env.JAZZCASH_V11_RETURN_URL).origin,process.env.PUBLIC_APP_URL);
 assert.ok(/^MC/i.test(process.env.JAZZCASH_V11_MERCHANT_ID));
 assert.ok(["URL","LINK_URL","INQUIRY_URL"].every(t=>process.env["JAZZCASH_V11_"+t]?.startsWith("https://onlinepayments.jazzcash.com.pk/payment-orchestrator/")));
 assert.notEqual(process.env.PREMIUM_CHECKOUT_BYPASS,"true");
 assert.match(run,/^\d+-\d+$/);
 const {upsertLearnerPasswordCredential}=await import(pathToFileURL(resolve("dist/learner-password.js")));
 const fixtures=JSON.parse(readFileSync(0,"utf8"));
 assert.equal(fixtures.length,4);
 db=createDatabaseClient({connectionString:addr.href,maxConnections:1});cn=await db.pool.connect();
 await q("begin");
 assert.ok((await one("select current_database()='skillup_staging' and current_user='skillup_staging' as ok")).ok);
 for(const [i,f] of fixtures.entries()){
  assert.match(f.phone,/^\+92399[0-9]{7}$/);assert.ok(f.password.length>35);
  assert.equal(f.mode,["desktop-monthly","desktop-yearly","mobile-monthly","mobile-yearly"][i]);
  const label="QA Unsubscribe "+f.mode+" "+run;
  if(process.argv[2]==="create"){
   stage="new identity";
   const user=(await one("insert into users (status,created_at,updated_at) values ('active',now(),now()) returning id")).id;
   await q("insert into user_phone_identities (user_id,phone_normalized,phone_display,verified_at,created_at,updated_at) values ($1,$2,$3,now(),now(),now())",[user,f.phone,"0"+f.phone.slice(3)]);
   await q("insert into learner_profiles (user_id, display_name, locale, age_band, onboarding_status,created_at,updated_at) values ($1,$2,'en','unspecified','completed',now(),now())",[user,label]);
   await upsertLearnerPasswordCredential(cn,{userId:user,password:f.password});
   stage="test entitlement";
   const plan=await one("select v.id from commercial_plan_versions v join commercial_plans p on p.id=v.plan_id where p.code=$1 and p.status='active' and v.status='active' order by v.version desc limit 1",["premium-"+f.mode.split("-")[1]]);
   const ent=await one("insert into entitlements(user_id,plan_version_id,source_order_id,status,starts_at,ends_at,created_at,updated_at) values ($1,$2,null,'active',now(),now()+interval '2 hours',now(),now()) returning id",[user,plan.id]);
   await q("insert into entitlement_events (entitlement_id,action,actor_type,reason,previous_status,next_status,created_at) values ($1,'activate','system',$2,null,'active',now())",[ent.id,label]);
   await q("insert into privileged_audit_events(actor_user_id,actor_role,action,target_type,target_id,result,reason,correlation_id,release_sha,metadata) values(null,'staging_qa_provisioner','staging_qa.sandbox_check','user',$1,'succeeded',$2,$3,$4,$5::jsonb)",[user,label,randomUUID(),process.env.RELEASE_SHA,JSON.stringify({run,mode:f.mode})]);
  } else {
   assert.equal(process.argv[2],"close");
   stage="reconcile";
   const user=(await one(`select p.user_id from learner_profiles p join user_phone_identities t on p.user_id=t.user_id
   where p.display_name=$1 and t.phone_normalized=$2 and exists(select 1 from privileged_audit_events e where e.target_id::text=p.user_id::text and e.reason=$1 and e.action='staging_qa.sandbox_check')`,[label,f.phone])).user_id;
   stage="close temporary access";
   await q("update auth_sessions set revoked_at=now() where user_id=$1 and revoked_at is null",[user]);
   await q("delete from learner_password_credentials where user_id=$1",[user]);
   await q("delete from user_phone_identities where user_id=$1 and phone_normalized=$2",[user,f.phone]);
   const check=await one("select count(*)::int n,count(*) filter(where status='cancelled')::int closed,(select count(*)::int from entitlement_events ee join entitlements e on ee.entitlement_id=e.id where e.user_id=$1 and ee.action='cancel') as events from entitlements where user_id=$1",[user]);
   console.log("CANCELLATION_DB "+f.mode+" "+JSON.stringify(check));
   if(check.n!==1 || check.closed!==1 || check.events!==1) process.exitCode=1;
   for(const ent of (await q("update entitlements set status='revoked',revoked_at=now(),updated_at=now() where user_id=$1 and status in ('active','grace') returning id",[user])).rows){
    await q("insert into entitlement_events(entitlement_id,action,actor_type,reason,previous_status,next_status,created_at) values($1,'revoke','system',$2,'active','revoked',now())",[ent.id,label]);
   }
   const ledger=await one("select count(*)::int as active from entitlements where user_id=$1 and status::text in ('active','grace')",[user]);
   console.log("Local entitlement readback "+f.mode+" "+ledger.active+" active or grace");
  }
 }
 await q("commit");
 console.log("Dedicated synthetic staging accounts "+process.argv[2]+" succeeded");
}catch(err){
 console.error("Staging fixtures halted at "+stage+" "+(/^[A-Z0-9_]+$/.test(err.code)?err.code:"check")+" "+(/^[a-z_]+$/.test(err.constraint)?err.constraint:"-"));process.exitCode=1;
}finally{if(cn){await cn.query("rollback").catch(()=>{});cn.release()}if(db)await db.close();}

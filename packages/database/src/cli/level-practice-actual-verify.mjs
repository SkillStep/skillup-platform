// Aggregate evidence only. No protected contents or answer data in output.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";
assert.equal(process.env.APP_ENV,"test");assert.equal(process.env.DATABASE_URL,"postgresql://lp_fixture:fixture_only@127.0.0.1:5432/lp_fixture");
assert.equal(process.env.QA_DISPOSABLE_FIXTURE,"skillup-actual-bank-rollback-only");assert.equal(process.env.GITHUB_REPOSITORY,"SkillStep/aifs-private-assessment-bank");
const fixture=JSON.parse(readFileSync(process.env.QA_FIXTURE_MAP));
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
try{
 const identity=(await pool.query("select current_database() db,current_user role")).rows[0];assert.deepEqual(identity,{db:"lp_fixture",role:"lp_fixture"});
 const verifyUser=async user=>(await pool.query(`select
 (select count(*)::int from level_play_sessions where user_id=$1 and state='completed') completed,
 (select count(*)::int from challenge_attempts where user_id=$1 and status='correct') correct,
 (select count(*)::int from challenge_attempts where user_id=$1 and status='incorrect') incorrect,
 (select count(*)::int from level_play_sessions where user_id=$1 and awarded_points=100 and max_points=100) full_score,
 (select count(*)::int from learner_level_progress where user_id=$1 and best_awarded_points=100 and max_points=100 and completion_count=1) progress,
 (select coalesce(sum(points_delta),0)::int from points_ledger where user_id=$1 and source_type='level_completion') xp,
 (select count(*)::int from points_ledger where user_id=$1 and source_type='level_completion') xp_events,
 (select count(*)::int from skill_certificate_awards where user_id=$1 and revoked_at is null) certificates`,[user])).rows[0];
 const full=process.env.QA_FULL_BROWSER==="1";
 if(full){
  const mode=process.env.QA_BROWSER_VIEWPORT;assert.ok(["desktop","mobile","tablet"].includes(mode));
  const row=await verifyUser(fixture.users[mode].user);assert.deepEqual(row,{completed:86,correct:860,incorrect:86,full_score:86,progress:86,xp:860,xp_events:86,certificates:0});
  console.log(JSON.stringify({status:"PASS",browserShardReconciliation:row,viewport:mode,shard:Number(process.env.QA_BROWSER_SHARD),digest:fixture.digest}));
 }else{
 const row=await verifyUser(fixture.users.api.user);
 assert.deepEqual(row,{completed:258,correct:2580,incorrect:2580,full_score:258,progress:258,xp:2580,xp_events:258,certificates:10});
 const browser=(await pool.query("select count(*)::int completed from level_play_sessions where user_id=any($1::uuid[]) and state='completed' and awarded_points=100 and max_points=100",[[fixture.users.desktop.user,fixture.users.mobile.user,fixture.users.tablet.user]])).rows[0];
 assert.equal(browser.completed,12);
 const stress=await verifyUser(fixture.users.stress.user);
 assert.deepEqual(stress,{completed:258,correct:0,incorrect:5160,full_score:0,progress:0,xp:0,xp_events:0,certificates:0});
 const recovery=await verifyUser(fixture.users.recovery.user);
 assert.equal(recovery.correct,3);assert.equal(recovery.incorrect,0);assert.equal(recovery.completed,0);
 console.log(JSON.stringify({status:"PASS",databaseReconciliation:row,stressReconciliation:stress,recoveryReconciliation:recovery,browserCompleted:browser.completed,digest:fixture.digest,productionMutation:false}));
 }
}finally{await pool.end();}

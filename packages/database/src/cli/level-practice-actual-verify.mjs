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
 const row=(await pool.query(`select
 (select count(*)::int from level_play_sessions where user_id=$1 and state='completed') completed,
 (select count(*)::int from challenge_attempts where user_id=$1 and status='correct') correct,
 (select count(*)::int from challenge_attempts where user_id=$1 and status='incorrect') incorrect,
 (select count(*)::int from level_play_sessions where user_id=$1 and awarded_points=100 and max_points=100) full_score,
 (select count(*)::int from learner_level_progress where user_id=$1 and best_awarded_points=100 and max_points=100 and completion_count=1) progress,
 (select coalesce(sum(points_delta),0)::int from points_ledger where user_id=$1 and source_type='level_completion') xp,
 (select count(*)::int from points_ledger where user_id=$1 and source_type='level_completion') xp_events,
 (select count(*)::int from skill_certificate_awards where user_id=$1 and revoked_at is null) certificates`,[fixture.users.api.user])).rows[0];
 assert.deepEqual(row,{completed:258,correct:2580,incorrect:2580,full_score:258,progress:258,xp:2580,xp_events:258,certificates:10});
 const browser=(await pool.query("select count(*)::int completed from level_play_sessions where user_id=any($1::uuid[]) and state='completed' and awarded_points=100 and max_points=100",[[fixture.users.desktop.user,fixture.users.mobile.user,fixture.users.tablet.user]])).rows[0];
 assert.equal(browser.completed,12);
 console.log(JSON.stringify({status:"PASS",databaseReconciliation:row,browserCompleted:browser.completed,digest:fixture.digest,productionMutation:false}));
}finally{await pool.end();}

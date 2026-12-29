import {createDatabaseClient} from "/app/node_modules/@skillup/database/dist/index.js";
import {createHash} from "node:crypto";
const requireState=(ok)=>{if(!ok)throw new Error("Staging identity or catalogue drift");};
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const names=["ai-tools-study-work", "applied-ai-workflows", "cybersecurity-digital-safety", "data-analytics-dashboards", "digital-marketing-foundations", "freelancing-foundations", "interview-workplace-communication", "practical-english-study-work", "prompt-engineering-generative-ai", "sales-client-negotiation"];
let db,cn,step="identity";
try {
  requireState(process.env.APP_ENV==="staging" && process.env.RELEASE_SHA===process.env.EXPECTED_RELEASE);
  const address=new URL(process.env.DATABASE_URL);
  requireState(address.pathname==="/skillup_staging"&&address.username==="skillup_staging");
  db=createDatabaseClient({connectionString:process.env.DATABASE_URL,maxConnections:1});
  cn=await db.pool.connect();
  await cn.query("begin isolation level repeatable read read only");
  await cn.query("set local statement_timeout='20s'");
  await cn.query("set local lock_timeout='3s'");
  const identity=await cn.query("select current_database()='skillup_staging' and current_user='skillup_staging' and current_setting('transaction_read_only')='on' as safe");
  requireState(identity.rows[0].safe);
  step="published inventory";
  const rows=(await cn.query(`with published as (
  select s.slug as skill_slug, s.id as skill_id,
    p.id as path_id, m.id as module_id, mv.id as module_version_id,
    mv.title as module_title, le.id as lesson_id, lev.id as lesson_version_id,
    l.id as level_id, lv.id as level_version_id, lv.title as level_title,
    lv.locale, lv.version as level_content_version
  from skills s
  join lateral (
    select id, locale from skill_versions where skill_id = s.id and locale = 'en'
      and status = 'published' and reviewed_at is not null and published_at <= now()
    order by version desc limit 1
  ) sv on true
  join learning_paths p on p.skill_id = s.id and p.status = 'published'
  join lateral (
    select id from learning_path_versions where learning_path_id = p.id
      and locale = sv.locale and status = 'published' and reviewed_at is not null
      and published_at <= now() order by version desc limit 1
  ) pv on true
  join learning_modules m on m.learning_path_id = p.id
  join lateral (
    select id, title from learning_module_versions where module_id = m.id
      and learning_path_version_id = pv.id and locale = sv.locale and state = 'published'
      and reviewed_at is not null and published_at <= now()
    order by version desc limit 1
  ) mv on true
  join lessons le on le.module_id = m.id
  join lateral (
    select id from lesson_versions where lesson_id = le.id and module_version_id = mv.id
      and locale = sv.locale and state = 'published' and reviewed_at is not null
      and published_at <= now() order by version desc limit 1
  ) lev on true
  join levels l on l.lesson_id = le.id
  join lateral (
    select id, title, locale, version from level_versions where level_id = l.id
      and lesson_version_id = lev.id and locale = sv.locale and state = 'published'
      and reviewed_at is not null and published_at <= now() order by version desc limit 1
  ) lv on true
  where s.status = 'published' and s.slug=any($1::text[])
), challenge_counts as (
  select p.level_version_id, count(cv.id)::int as challenge_count,
    coalesce(sum(cv.points), 0)::int as max_points,
    count(distinct cv.type)::int as format_count
  from published p left join lateral (
    select distinct on (cv.challenge_id) cv.id, cv.points, cv.type
    from challenge_versions cv join challenges c on c.id = cv.challenge_id
    join challenge_evaluations e on e.challenge_version_id = cv.id
    where c.level_id = p.level_id and cv.level_version_id = p.level_version_id
      and cv.locale = p.locale and cv.state = 'published'
    order by cv.challenge_id, cv.version desc
  ) cv on true
  group by p.level_version_id
)
select p.*, cc.challenge_count, cc.max_points, cc.format_count,
  (select count(*)::int - count(distinct cv.challenge_id)::int from challenge_versions cv
    join challenges c on c.id=cv.challenge_id where c.level_id=p.level_id
    and cv.level_version_id=p.level_version_id and cv.locale=p.locale and cv.state='published') as duplicate_published_versions,
  (select max(v.version)::int from level_versions v where v.level_id = p.level_id and v.locale = p.locale) as max_version,
  coalesce((select max(c.sort_order)::int from challenges c where c.level_id = p.level_id), -1) as max_challenge_sort_order,
  (select count(*)::int from skill_completion_requirement_sets r
    where r.status = 'active' and p.level_version_id = any(r.level_version_ids)) as active_requirement_count,
  (select count(*)::int from learner_level_progress pr where pr.level_id = p.level_id) as progress_count,
  coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'statement', o.statement)
    order by o.code, o.id)
    from learning_objectives o where o.level_version_id = p.level_version_id and o.assessable
  ), '[]'::jsonb) as objectives,
  coalesce((select jsonb_object_agg(x.type, x.item_count) from (
    select latest.type, count(*)::int as item_count from (
      select distinct on (cv.challenge_id) cv.type, cv.challenge_id
      from challenge_versions cv join challenges c on c.id = cv.challenge_id
      join challenge_evaluations e on e.challenge_version_id = cv.id
      where c.level_id = p.level_id and cv.level_version_id = p.level_version_id
        and cv.locale = p.locale and cv.state = 'published'
      order by cv.challenge_id, cv.version desc
    ) latest group by latest.type
  ) x), '{}'::jsonb) as formats,
  10 as practice_target
from published p join challenge_counts cc using (level_version_id)
`,[names])).rows;
  const catalog=rows.map(r=>[r.level_id,r.skill_slug,r.module_id,r.level_title]).sort();
  requireState(catalog.length===258 && hash(catalog)==="187416cfa93988140fc327eceef660bda5da2f0ee3468da4d871becf724a6442");
  step="gameplay readback";
  const items=(await cn.query(`
    select c.level_id,cv.level_version_id,c.id,cv.type,cv.points,cv.prompt,
      coalesce(cv.public_payload->>'practicePolicy'='level_practice_v1' and
        e.private_evaluation->>'policy'='level_practice_v1',false) as practice
    from challenges c join challenge_versions cv on cv.challenge_id=c.id
    left join challenge_evaluations e on e.challenge_version_id=cv.id
    where cv.state='published' and cv.locale='en' and cv.level_version_id=any($1::uuid[])`,
    [rows.map(r=>r.level_version_id)])).rows;
  const matches=hash(items.map(i=>[i.level_id,i.id,i.type,i.points,i.prompt]).sort())==="81377cedeb108495ca74f036fd8fbe468f40b8d976f51232fa2877130f89b142";
  let good=0;
  for(const name of names) {
    const levels=rows.filter(r=>r.skill_slug===name);
    const distribution={};let scores=0,practiceLevels=0,activePolicy=0;
    for(const row of levels) {
      const versions=items.filter(i=>i.level_version_id===row.level_version_id&&i.level_id===row.level_id);
      const n=versions.length;
      distribution[n]=(distribution[n]||0)+1;
      if(n===10 && versions.every(i=>i.points===10)) scores++;
      if(row.active_requirement_count===1) activePolicy++;
      if(n===10 && row.challenge_count===10 && row.duplicate_published_versions===0 && row.max_points===100 &&
          row.format_count===7 && versions.every(i=>i.points===10&&i.practice))practiceLevels++;
    }
    requireState(activePolicy===levels.length);good+=practiceLevels;
    console.log("LEVEL_SUMMARY "+JSON.stringify({name,levels:levels.length,distribution,tenByTen:scores,practiceLevels,activePolicy}));
  }
  console.log("AUDIT_SUMMARY "+JSON.stringify({catalog:catalog.length,questions:items.length,practiceQuestions:items.filter(i=>i.practice).length,tenQuestionPracticeLevels:good,exactSet:matches,readOnly:true}));
  if(!matches || good!==258)process.exitCode=2;
} catch { console.error("Staging audit halted at "+step);process.exitCode=1; }
finally {
 if(cn){await cn.query("rollback").catch(()=>{});cn.release();}
 if(db)await db.close();
}

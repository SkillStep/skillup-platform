import type { PoolClient } from "pg";

export type CompletionRequirements = Readonly<{
  id: string;
  skill_id: string;
  skill_version_id: string;
  skill_slug: string;
  requirement_version: number;
  level_version_ids: string[];
  challenge_version_ids: string[];
  content_digest: string;
  minimum_pass_percent: number;
  required_capstone: boolean;
  retries_allowed: boolean;
  skill_title: string;
}>;

// A successor's approved_at is the atomic cutover boundary (operator contract).
// Grandfather only evidence that existed BEFORE that boundary. Never infer
// equivalence between assessment IDs or mix evidence from different policies.
// An issued or revoked award remains pinned to its original immutable policy.
// For gameplay, omit award priority: returning certified learners can still practice.
export async function completionPolicy(
  db: Pick<PoolClient, "query">,
  userId: string,
  skillSlug: string,
  preferAward = true,
): Promise<CompletionRequirements | null> {
  const result = await db.query<CompletionRequirements>(
    `select r.*, s.slug as skill_slug, sv.title as skill_title
       from skill_completion_requirement_sets r
       join skills s on s.id = r.skill_id and s.status = 'published'
       join skill_versions sv on sv.id = r.skill_version_id
         and sv.skill_id = r.skill_id and sv.status = 'published'
         and sv.reviewed_at is not null and sv.published_at is not null
       left join lateral (
         select candidate.approved_at as cutoff
           from skill_completion_requirement_sets candidate
          where candidate.skill_id = r.skill_id
            and candidate.requirement_version > r.requirement_version
            and candidate.status in ('active','retired')
            and candidate.approved_by is not null and candidate.approved_at is not null
            and candidate.minimum_pass_percent is not null and candidate.retries_allowed is not null
          order by candidate.requirement_version limit 1
       ) successor on true
       left join skill_certificate_awards a
         on $3::boolean and a.user_id = $1 and a.requirement_set_id = r.id and a.skill_id = s.id
      where s.slug = $2 and r.status in ('active','retired')
        and r.approved_by is not null and r.approved_at is not null
        and r.minimum_pass_percent is not null and r.retries_allowed is not null
        and (r.status = 'active' or a.id is not null
          or (r.status = 'retired' and successor.cutoff is not null
            and successor.cutoff > r.approved_at
            -- The owner-authorized staging cutover moves new play to a single
            -- successor. Awards still resolve above, and no evidence is remapped.
            and not exists (
              select 1 from skill_completion_requirement_sets live
               where live.skill_id = r.skill_id and live.status = 'active'
                 and (live.approval_reason like 'Codistan staging | Phase 1 practice #320 | %'
                   or live.approval_reason like 'Codistan staging | Phase 2 practice #320 | %')
                 and $4::boolean
            )
            and exists (
              select 1 from level_play_sessions ls
               where ls.user_id = $1
                 and ls.level_version_id = any(r.level_version_ids)
                 and ls.started_at < successor.cutoff
            )))
      order by case when a.id is not null and a.revoked_at is null then 0
                    when a.id is not null then 1
                    when r.status = 'retired' then 2 else 3 end,
               r.requirement_version asc
      limit 1`,
    [userId, skillSlug, preferAward, process.env["APP_ENV"] === "staging"],
  );
  return result.rows[0] ?? null;
}

export async function cohortLevelVersion(
  db: Pick<PoolClient, "query">,
  userId: string,
  levelId: string,
): Promise<{ id: string; locale: string } | null> {
  const skill = await db.query<{ slug: string }>(
    `select s.slug from levels l
       join lessons le on le.id = l.lesson_id
       join learning_modules m on m.id = le.module_id
       join learning_paths p on p.id = m.learning_path_id
       join skills s on s.id = p.skill_id
      where l.id = $1`,
    [levelId],
  );
  if (!skill.rows[0]) return null;
  const policy = await completionPolicy(db, userId, skill.rows[0].slug, false);
  if (!policy) return null;
  const versions = await db.query<{ id: string; locale: string; state: string }>(
    `select id,locale,state from level_versions where level_id = $1 and id = any($2::uuid[])`,
    [levelId, policy.level_version_ids],
  );
  if (versions.rows.length > 1 || versions.rows.some((v) => v.state !== "published")) {
    throw new Error("Certificate cohort has an invalid level binding.");
  }
  return versions.rows[0] ?? null;
}

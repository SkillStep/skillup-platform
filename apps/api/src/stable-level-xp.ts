import type { PoolClient } from "pg";

// XP is deliberately capped to the lowest historical published assessment point budget.
// The raw session score remains untouched. Historical awards are not rewritten,
// including pre-existing over-awards or administrative negative corrections.
export function improvementXp(
  awarded: number,
  maximum: number,
  budget: number,
  priorGrossCredits: number,
): number {
  if (
    ![awarded, maximum, budget, priorGrossCredits].every(Number.isSafeInteger) ||
    awarded < 0 ||
    maximum <= 0 ||
    awarded > maximum ||
    budget <= 0 ||
    priorGrossCredits < 0
  ) {
    return 0;
  }
  const normalized = Number((BigInt(awarded) * BigInt(budget)) / BigInt(maximum));
  return Math.max(0, normalized - priorGrossCredits);
}

// Caller holds learner row and session transaction locks. Use actual completed
// session, not client fields. Gross prior positive awards (not net corrections)
// prevent earning the same XP again on later versions, locales or retries.
export async function awardStableLevelXp(
  db: Pick<PoolClient, "query">,
  input: { userId: string; levelId: string; sessionId: string; completedAt: Date },
): Promise<number> {
  const row = await db.query<{
    awarded: number;
    maximum: number;
    budget: number;
    previously_credited: number;
  }>(
    `with version_budgets as (
         select v.id, sum(cv.points)::int as amount
           from level_versions v join challenge_versions cv on cv.level_version_id = v.id
          where v.level_id = $2 and v.published_at is not null
            and v.state in ('published','superseded','archived')
            and cv.published_at is not null and cv.state in ('published','superseded','archived')
          group by v.id
         having sum(cv.points) > 0
       ), budget as (
         select coalesce(min(amount),0)::int as amount from version_budgets
       ), credited as (
         select coalesce(sum(pl.points_delta),0)::int as amount
           from points_ledger pl join level_play_sessions historical on historical.id = pl.source_id
          where pl.user_id = $1 and historical.user_id = $1
            and historical.level_id = $2 and pl.source_type = 'level_completion' and pl.points_delta > 0
       )
       select current_session.awarded_points as awarded, current_session.max_points as maximum,
              budget.amount as budget, credited.amount as previously_credited
         from level_play_sessions current_session cross join budget cross join credited
        where current_session.id = $3 and current_session.user_id = $1
          and current_session.level_id = $2 and current_session.state = 'completed'
          and current_session.completed_at is not null`,
    [input.userId, input.levelId, input.sessionId],
  );
  const scored = row.rows[0];
  if (!scored) return 0;
  const pointsDelta = improvementXp(
    scored.awarded, scored.maximum, scored.budget, scored.previously_credited,
  );
  if (pointsDelta === 0) return 0;
  const result = await db.query(
    `insert into points_ledger
      (user_id,event_key,source_type,source_id,points_delta,reason_code,explanation,correction_of_id,occurred_at)
     values ($1,$2,'level_completion',$3,$4,'verified_score_improvement',$5,null,$6)
     on conflict (event_key) do nothing
     returning id`,
    [
      input.userId, `level-completion:${input.sessionId}`, input.sessionId, pointsDelta,
      `Awarded ${pointsDelta} verified XP toward the stable level's historical point budget; prior version credits deducted.`,
      input.completedAt,
    ],
  );
  return result.rowCount ? pointsDelta : 0;
}

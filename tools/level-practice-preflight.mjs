// Offline planner only. No database connection, mutation, publication or deployment.
import { createHash } from "node:crypto";
const idRx = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const types = [
  "multiple_choice",
  "scenario",
  "true_false",
  "ordering",
  "matching",
  "fill_blank",
  "short_response",
];
const allowed = {
  multiple_choice: ["practicePolicy", "selectionLimit"],
  scenario: ["practicePolicy"],
  true_false: ["practicePolicy"],
  ordering: ["practicePolicy"],
  matching: ["practicePolicy", "left", "right"],
  fill_blank: ["practicePolicy", "placeholder", "maxLength"],
  short_response: ["practicePolicy", "placeholder", "maxLength", "evaluationNotice"],
};
export function stableId(...parts) {
  const hex = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "5" + hex.slice(13, 16),
    "a" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}
function check(test, reason) {
  if (!test) throw new Error(reason);
}
export function planDrafts({ levels, bindings, bankSetSha256 }) {
  check(/^[a-f0-9]{64}$/.test(bankSetSha256), "Invalid digest");
  const byId = new Map();
  for (const b of bindings) {
    check(
      idRx.test(b.level_id) && !byId.has(b.level_id),
      "Invalid or duplicate protected level ID",
    );
    byId.set(b.level_id, b);
  }
  const seen = new Set(),
    seenQuestions = new Set(),
    missing = [],
    plans = [];
  for (const level of levels) {
    check(idRx.test(level.levelId) && !seen.has(level.levelId), "Invalid or duplicate bank level");
    seen.add(level.levelId);
    check(
      level.challenges.length === 10 && new Set(level.challenges.map((q) => q.type)).size === 7,
      "Incomplete level",
    );
    for (const [i, q] of level.challenges.entries()) {
      check(
        idRx.test(q.id) &&
          !seenQuestions.has(q.id) &&
          q.ordinal === i + 1 &&
          q.points === 10 &&
          types.includes(q.type),
        "Invalid question identity/shape",
      );
      seenQuestions.add(q.id);
      check(
        q.publicPayload.practicePolicy === "level_practice_v1" &&
          q.privateEvaluation.policy === "level_practice_v1" &&
          q.privateEvaluation.type === q.type,
        "Policy mismatch",
      );
      check(
        Object.keys(q.publicPayload).every((k) => allowed[q.type].includes(k)),
        "Unexpected public field",
      );
      if (q.type === "matching")
        for (const side of ["left", "right"]) {
          check(
            Array.isArray(q.publicPayload[side]) &&
              q.publicPayload[side].every((o) =>
                Object.keys(o).every((k) => ["key", "label"].includes(k)),
              ),
            "Unsafe matching payload",
          );
        }
      if (["multiple_choice", "scenario"].includes(q.type))
        check(q.options?.length === 5, "Five options required");
      check(
        !q.options ||
          q.options.every((o) =>
            Object.keys(o).every((k) => ["key", "label", "accessibleLabel"].includes(k)),
          ),
        "Unsafe option field",
      );
    }
    const b = byId.get(level.levelId);
    if (!b) {
      missing.push(level.levelId);
      continue;
    }
    check(
      b.skill_slug === level.skill &&
        b.module_id === level.moduleId &&
        b.level_title === level.levelTitle &&
        b.locale === "en",
      "Protected ancestry/title/locale mismatch",
    );
    check(
      idRx.test(b.level_version_id) && idRx.test(b.lesson_version_id),
      "Missing protected version IDs",
    );
    check(
      Number.isInteger(b.level_content_version) &&
        b.level_content_version > 0 &&
        Number.isInteger(b.max_version) &&
        b.max_version >= b.level_content_version &&
        Number.isInteger(b.max_challenge_sort_order) &&
        b.max_challenge_sort_order >= -1,
      "Missing version/order counters",
    );
    check(b.duplicate_published_versions === 0, "Duplicate playable published challenge versions");
    check(
      Number.isInteger(b.challenge_count) &&
        b.challenge_count >= 1 &&
        Number.isInteger(b.max_points) &&
        b.max_points > 0,
      "Missing playable baseline",
    );
    check(
      Array.isArray(b.objectives) &&
        b.objectives.length > 0 &&
        b.objectives.every((o) => idRx.test(o.id) && o.code && o.statement) &&
        new Set(b.objectives.map((o) => o.id)).size === b.objectives.length,
      "Missing assessable objective IDs",
    );
    const draftVersionId = stableId(bankSetSha256, level.levelId, "draft-level");
    plans.push({
      levelId: level.levelId,
      oldVersionId: b.level_version_id,
      lessonVersionId: b.lesson_version_id,
      oldVersion: b.level_content_version,
      newVersion: b.max_version + 1,
      draftVersionId,
      baselineChallengeCount: b.challenge_count,
      baselineMaxPoints: b.max_points,
      pinnedObjectives: b.objectives,
      objectiveAlignment: "independent_review_required",
      certificateCutoverBlocked: Number(b.active_requirement_count || 0) > 0,
      historicalProgressCount: Number(b.progress_count || 0),
      questions: level.challenges.map((q, i) => ({
        id: q.id,
        versionId: stableId(bankSetSha256, q.id, "draft-challenge"),
        slug: "lp-" + q.id.replaceAll("-", ""),
        sortOrder: b.max_challenge_sort_order + i + 1,
        question: q,
      })),
    });
  }
  check(
    [...byId.keys()].every((k) => seen.has(k)),
    "Unexpected protected levels",
  );
  return {
    bankSetSha256,
    levelCount: levels.length,
    questionCount: seenQuestions.size,
    matched: plans.length,
    missing,
    publicationAllowed: false,
    protectedBindingsComplete: missing.length === 0,
    plans,
  };
}

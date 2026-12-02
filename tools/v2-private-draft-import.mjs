import { createHash } from "node:crypto";
import { loadV2PrivatePilotForImport } from "./validate-v2-private-pilot.mjs";

function fail() {
  throw new Error("V2 draft import rejected. No publication or content output permitted.");
}

function stableId(value) {
  const digest = createHash("sha256").update(value).digest("hex");
  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    `4${digest.slice(13, 16)}`,
    `8${digest.slice(17, 20)}`,
    digest.slice(20, 32),
  ].join("-");
}

function bounded(value, max) {
  if (typeof value !== "string" || !value.trim() || value.length > max) fail();
  return value.trim();
}

/** Internal operator data only. Never print, serialize to artifacts or send to a browser. */
export function prepareV2DraftImport(directory, mappings) {
  const { drafts } = loadV2PrivatePilotForImport(directory);
  if (!Array.isArray(mappings) || mappings.length !== drafts.length) fail();
  const usedModules = new Set();
  const plan = drafts.map(({ bank, digest }) => {
    const matches = mappings.filter(
      (entry) => entry.courseSlug === bank.courseSlug && entry.moduleSlug === bank.moduleSlug,
    );
    const mapping = matches[0];
    if (
      matches.length !== 1 ||
      !mapping ||
      mapping.privateFileSha256 !== digest ||
      typeof mapping.moduleVersionId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        mapping.moduleVersionId,
      ) ||
      !Number.isSafeInteger(mapping.version) ||
      mapping.version < 1 ||
      mapping.version > 2147483647 ||
      usedModules.has(mapping.moduleVersionId)
    ) {
      fail();
    }
    usedModules.add(mapping.moduleVersionId);
    const assessmentId = stableId(`v2:${mapping.moduleVersionId}:${mapping.version}:${digest}`);
    const items = bank.items.map((item, ordinal) => {
      const itemId = stableId(`${assessmentId}:${item.id}`);
      // Whitelist all public fields. Never spread an incoming private item.
      const common = {
        id: bounded(item.id, 128),
        versionId: itemId,
        objectiveIds: item.objectiveIds.map((id) => bounded(id, 128)),
        difficulty: item.difficulty,
        prompt: bounded(item.prompt, 4000),
        sourceReference: bounded(item.sourceReference, 1000),
        points: item.points,
      };
      const rule = item.privateEvaluation;
      let publicPayload;
      let privateEvaluation;
      if (item.type === "choice") {
        publicPayload = {
          ...common,
          type: item.type,
          category: item.category,
          selectionLimit: item.selectionLimit,
          options: item.options.map((option) => ({
            id: bounded(option.id, 128),
            label: bounded(option.label, 1000),
          })),
        };
        privateEvaluation = {
          correctOptionKeys: rule.correctOptionKeys,
          rationales: rule.rationales,
        };
      } else if (item.type === "numeric") {
        publicPayload = { ...common, type: item.type, unit: item.unit };
        privateEvaluation = {
          expected: rule.expected,
          tolerance: rule.tolerance,
          unit: rule.unit,
          places: rule.places,
          marking: rule.marking,
        };
      } else {
        publicPayload = {
          ...common,
          type: item.type,
          maxLength: item.maxLength,
          rubricVersionId: bounded(rule.rubricVersionId, 128),
        };
        privateEvaluation = {
          rubricVersionId: rule.rubricVersionId,
          anchors: rule.anchors,
          reference: rule.reference,
        };
      }
      return { itemId, ordinal, publicPayload, privateEvaluation };
    });
    return {
      assessmentId,
      moduleVersionId: mapping.moduleVersionId,
      courseSlug: bank.courseSlug,
      moduleSlug: bank.moduleSlug,
      version: mapping.version,
      contentDigest: digest,
      evaluatorVersion: bounded(bank.version, 128),
      items,
    };
  });
  return plan;
}

/** Transaction-scoped persistence; caller owns transaction and environment authorization. */
export async function persistV2Drafts(client, plan, canonicalTargets = null) {
  for (const draft of plan) {
    const canonicalId = canonicalTargets?.get(draft.courseSlug) ?? null;
    const target = await client.query(
      `select mv.id from learning_module_versions mv
        join learning_modules m on m.id = mv.module_id
        join learning_paths p on p.id = m.learning_path_id
        join skills s on s.id = p.skill_id
        where mv.id = $1 and s.slug = $2 and mv.locale = 'en'
          and (($4::uuid is null and m.slug = $3) or m.id = $4)`,
      [draft.moduleVersionId, draft.courseSlug, draft.moduleSlug, canonicalId],
    );
    if (target.rows.length !== 1) fail();
    // Never overwrite or silently reuse an existing draft or approved version.
    await client.query(
      `insert into v2_module_assessment_versions
        (id, module_version_id, version, policy_version, max_points, state, content_digest)
        values ($1, $2, $3, 'proposed-v2', 150, 'draft', $4)`,
      [draft.assessmentId, draft.moduleVersionId, draft.version, draft.contentDigest],
    );
    for (const item of draft.items) {
      await client.query(
        `insert into v2_assessment_items
          (id, assessment_version_id, ordinal, response_type, max_points, public_payload)
          values ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          item.itemId,
          draft.assessmentId,
          item.ordinal,
          item.publicPayload.type,
          item.publicPayload.points,
          JSON.stringify(item.publicPayload),
        ],
      );
      await client.query(
        `insert into v2_assessment_item_evaluators(item_id, evaluator_version, private_evaluation)
          values ($1, $2, $3::jsonb)`,
        [item.itemId, draft.evaluatorVersion, JSON.stringify(item.privateEvaluation)],
      );
    }
  }
  const evidence = await client.query(
    `select count(distinct a.id)::int as modules, count(i.id)::int as items,
      count(e.item_id)::int as evaluators,
      count(i.id) filter (where a.state <> 'draft' or i.public_payload ? 'privateEvaluation'
        or i.public_payload ? 'correctOptionKeys')::int as violations
      from v2_module_assessment_versions a
      join v2_assessment_items i on i.assessment_version_id = a.id
      left join v2_assessment_item_evaluators e on e.item_id = i.id
      where a.id = any($1::uuid[])`,
    [plan.map((draft) => draft.assessmentId)],
  );
  const counts = evidence.rows[0];
  if (
    counts?.modules !== 2 ||
    counts.items !== 24 ||
    counts.evaluators !== 24 ||
    counts.violations !== 0
  ) {
    fail();
  }

}

/** CI-only rollback rehearsal. No live apply path, freeze, grants or publication. */
export async function rehearseV2DraftImport(client, directory, mappings) {
  if (process.env.APP_ENV !== "test" || process.env.CI !== "true") fail();
  const plan = prepareV2DraftImport(directory, mappings);
  const database = await client.query("select current_database() as name");
  if (database.rows[0]?.name !== "skillup_v2_ci") fail();
  await client.query("begin isolation level serializable");
  try {
    await persistV2Drafts(client, plan);
    return { modules: plan.length, items: 24, publicationAllowed: false, rolledBack: true };
  } catch {
    fail();
  } finally {
    await client.query("rollback");
  }
}

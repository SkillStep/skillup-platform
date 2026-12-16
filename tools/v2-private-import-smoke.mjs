import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDatabaseClient } from "../packages/database/src/index.ts";
import {
  persistV2Drafts,
  prepareV2DraftImport,
  rehearseV2DraftImport,
} from "./v2-private-draft-import.mjs";
import { writeSyntheticPilot } from "./v2-private-pilot-fixture.mjs";
import { validateV2PrivatePilot } from "./validate-v2-private-pilot.mjs";

const url = new URL(process.env.DATABASE_URL ?? "");
if (
  process.env.APP_ENV !== "test" ||
  process.env.CI !== "true" ||
  url.hostname !== "127.0.0.1" ||
  url.pathname !== "/skillup_v2_ci"
) {
  throw new Error("Isolated synthetic CI database required.");
}

const root = mkdtempSync(join(tmpdir(), "skillup-v2-import-"));
const db = createDatabaseClient({ connectionString: url.toString(), maxConnections: 1 });
const client = await db.pool.connect();
const counts = async () =>
  (
    await client.query(`select
      (select count(*)::int from v2_module_assessment_versions) as versions,
      (select count(*)::int from v2_assessment_items) as items,
      (select count(*)::int from v2_assessment_item_evaluators) as evaluators,
      (select count(*)::int from v2_assessment_pilot_releases) as releases,
      (select count(*)::int from v2_assessment_pilot_grants) as grants,
      (select count(*)::int from challenge_attempts) as legacy_attempts,
      (select count(*)::int from points_ledger) as legacy_points,
      (select count(*)::int from skill_certificate_awards) as legacy_awards`)
  ).rows[0];

try {
  writeSyntheticPilot(root);
  const summary = validateV2PrivatePilot(root);
  const mappings = [];
  for (const entry of summary.modules) {
    // Dedicated draft hierarchy in disposable clone, not real catalogue mappings.
    const skill = await client.query(
      "insert into skills(slug) values ($1) on conflict (slug) do nothing returning id",
      [entry.course],
    );
    const skillId =
      skill.rows[0]?.id ??
      (await client.query("select id from skills where slug = $1", [entry.course])).rows[0]?.id;
    const path = await client.query(
      "insert into learning_paths(skill_id, slug) values ($1, $2) returning id",
      [skillId, `synthetic-v2-import-${entry.course}`],
    );
    const pathId = path.rows[0].id;
    const pv = await client.query(
      `insert into learning_path_versions
        (learning_path_id, version, locale, title, summary, estimated_minutes)
        values ($1, 1, 'en', 'Synthetic import path',
          'Synthetic disposable database fixture for private import rehearsal only.', 60)
        returning id`,
      [pathId],
    );
    const module = await client.query(
      "insert into learning_modules(learning_path_id, slug) values ($1, $2) returning id",
      [pathId, entry.module],
    );
    const mv = await client.query(
      `insert into learning_module_versions
        (module_id, learning_path_version_id, version, locale, title, summary)
        values ($1, $2, 1, 'en', 'Synthetic import module',
          'Synthetic disposable database fixture for private import rehearsal only.')
        returning id`,
      [module.rows[0].id, pv.rows[0].id],
    );
    mappings.push({
      courseSlug: entry.course,
      moduleSlug: entry.module,
      privateFileSha256: entry.privateFileSha256,
      moduleVersionId: mv.rows[0].id,
      version: 1,
    });
  }
  const baseline = await counts();
  const canonicalTargets = new Map();
  for (const entry of mappings) {
    const target = await client.query(
      "select module_id from learning_module_versions where id = $1",
      [entry.moduleVersionId],
    );
    canonicalTargets.set(entry.courseSlug, target.rows[0].module_id);
  }
  await client.query("begin isolation level serializable");
  try {
    const plan = prepareV2DraftImport(root, mappings);
    await persistV2Drafts(client, plan, canonicalTargets);
    for (const draft of plan) {
      await client.query(
        "update v2_module_assessment_versions set state = 'frozen' where id = $1",
        [draft.assessmentId],
      );
    }
    const frozen = await client.query(
      "select count(*)::int as total from v2_module_assessment_versions where state = 'frozen'",
    );
    assert.equal(frozen.rows[0].total, 2);
    const during = await counts();
    assert.equal(during.versions, baseline.versions + 2);
    assert.equal(during.items, baseline.items + 24);
    assert.equal(during.releases, baseline.releases);
    assert.equal(during.grants, baseline.grants);
  } finally {
    await client.query("rollback");
  }
  assert.deepEqual(await counts(), baseline);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await rehearseV2DraftImport(client, root, mappings), {
      modules: 2,
      items: 24,
      publicationAllowed: false,
      rolledBack: true,
    });
    assert.deepEqual(await counts(), baseline);
  }
  const mismatched = mappings.map((entry, index) =>
    index === 1 ? { ...entry, moduleVersionId: "e8007c13-8e30-432e-91b4-bb82ab3ae993" } : entry,
  );
  await assert.rejects(rehearseV2DraftImport(client, root, mismatched), /import rejected/);
  assert.deepEqual(await counts(), baseline);
  console.log(
    "V2 private import rehearsal passed: 24 synthetic items, repeat and rollback verified.",
  );
} finally {
  client.release();
  await db.close();
  rmSync(root, { recursive: true, force: true });
}

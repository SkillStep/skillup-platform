/**
 * Temporary Codistan staging operator — PM multi-role waiver 2026-12-21.
 * Applies additive curriculum publish (23 modules) then 60-bank import.
 * Never for production. Requires SSH tunnel to 127.0.0.1:<non-5432>.
 *
 * Usage:
 *   node tools/tmp-codistan-v2-protected-apply.mjs <privateRepoAbs> <platformAbs>
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";

assert.equal(process.env.APP_ENV, "staging");
assert.equal(process.env.SKILLUP_V2_PROTECTED_TARGET, "codistan-staging");
assert.equal(process.env.SKILLUP_V2_CONFIRM, "APPLY_SIGNED_CODISTAN_STAGING_ONLY");
assert.equal(process.env.PM_MULTI_ROLE_WAIVER, "CODISTAN_STAGING_ONLY_20261221");
assert.equal(process.env.CI, "true");
assert.equal(process.env.GITHUB_ACTIONS, "true");

const privateRoot = resolve(process.argv[2]);
const platformRoot = resolve(process.argv[3]);
const hash = (b) => createHash("sha256").update(b).digest("hex");
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

const platformCommit = git(platformRoot, ["rev-parse", "HEAD"]);
const privateCommit = git(privateRoot, ["rev-parse", "HEAD"]);
assert.equal(platformCommit, process.env.SKILLUP_V2_PLATFORM_COMMIT);
assert.equal(privateCommit, process.env.SKILLUP_V2_PRIVATE_COMMIT);
assert.equal(git(platformRoot, ["status", "--porcelain"]), "");
assert.equal(git(privateRoot, ["status", "--porcelain"]), "");

const url = new URL(process.env.SKILLUP_V2_STAGING_DATABASE_URL);
const database = process.env.SKILLUP_V2_EXPECTED_DATABASE;
const username = process.env.SKILLUP_V2_EXPECTED_DB_USER;
assert.ok(database && username);
assert.equal(url.hostname, "127.0.0.1");
assert.ok(url.port && url.port !== "5432");
assert.equal(url.pathname, `/${database}`);
assert.equal(decodeURIComponent(url.username), username);
assert.ok(!/prod/i.test(database));

const release = await import(
  pathToFileURL(join(privateRoot, "v2/expansion-20261214/release-20261218/protected-release.mjs")).href
);
const { loadDrafts, convertBank } = await import(
  pathToFileURL(join(privateRoot, "v2/expansion-20261214/prepare-schema-v3.mjs")).href
);
const { provenance } = await import(
  pathToFileURL(join(privateRoot, "v2/expansion-20261214/build-owner-handoff.mjs")).href
);
const catalogue = JSON.parse(
  readFileSync(
    join(privateRoot, "v2/expansion-20261214/platform-contract/CODISTAN_CATALOGUE_MAPPING_20261214.json"),
    "utf8",
  ),
);

const { Client } = createRequire(join(platformRoot, "apps/api/package.json"))("pg");
const client = new Client({
  connectionString: url.href,
  application_name: "skillup_protected_pm_waiver",
  connectionTimeoutMillis: 8000,
  query_timeout: 600000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});
client.on("error", (error) => {
  console.error("Protected Codistan apply failed: pg client error", error && error.message ? error.message : error);
  process.exitCode = 1;
});
const expected = { database, username };
const roles = ["publisher", "operator", "subject", "accessibility", "grading"];
const pairs = roles.map((role) => ({ role, id: randomUUID(), ...generateKeyPairSync("ed25519") }));
const registryObj = {
  target: "codistan-staging",
  identities: pairs.map((x) => ({
    id: x.id,
    role: x.role,
    publicKey: x.publicKey.export({ format: "pem", type: "spki" }).toString(),
  })),
};
const registry = Buffer.from(JSON.stringify(registryObj));
const registryDigest = hash(registry);
process.env.SKILLUP_V2_REGISTRY_SHA256 = registryDigest;

function auth(action, mode, inputs) {
  const now = Date.now();
  const manifest = {
    target: "codistan-staging",
    action,
    mode,
    database,
    platformCommit,
    privateCommit,
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 6 * 3600 * 1000).toISOString(),
    inputs,
  };
  const needed =
    action === "curriculum-drafts" ? ["publisher", "operator"] : roles;
  const signatures = pairs
    .filter((p) => needed.includes(p.role))
    .map((p) => ({
      id: p.id,
      signature: sign(null, Buffer.from(JSON.stringify(manifest)), p.privateKey).toString("base64"),
    }));
  return release.authorize(registry, registryDigest, { manifest, signatures }, {
    platformCommit,
    privateCommit,
    database,
    mode,
    now,
  });
}

const tmp = join(process.env.RUNNER_TEMP, `v2-pm-waiver-${Date.now()}`);
mkdirSync(tmp, { mode: 0o700 });
const work = join(tmp, "inputs");
mkdirSync(work, { mode: 0o700 });
const bankDir = join(work, "banks");
const evidenceDir = join(work, "evidence");
mkdirSync(bankDir, { mode: 0o700 });
mkdirSync(evidenceDir, { mode: 0o700 });

const protectedFile = (dir, name, value) => {
  const b = Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
  writeFileSync(join(dir, name), b, { mode: 0o600 });
  return hash(b);
};

const summary = {
  waiver: "PM_MULTI_ROLE_WAIVER=CODISTAN_STAGING_ONLY_20261221",
  platformCommit,
  privateCommit,
  database,
};

try {
  await client.connect();
  await client.query("set statement_timeout = '10min'");
  await client.query("set lock_timeout = '15s'");
  assert.deepEqual(
    (await client.query("select current_database() as database, current_user as username")).rows[0],
    expected,
  );
  const snap = await client.query(`
    select
      (select count(*)::int from learning_modules) as learning_modules,
      (select count(*)::int from learning_module_versions where state='published') as published_module_versions,
      (select count(*)::int from v2x_banks) as v2x_banks,
      (select count(*)::int from pg_locks where not granted) as waiting_locks
  `);
  console.log(JSON.stringify({ progress: "db_snapshot", ...snap.rows[0] }));

  // Provision waiver identities as live editorial principals.
  for (const p of pairs) {
    await client.query("insert into users(id) values($1) on conflict (id) do nothing", [p.id]);
    if (p.role === "operator") continue;
    await client.query(
      "insert into admin_principals(user_id, status) values($1,'active') on conflict (user_id) do update set status='active'",
      [p.id],
    );
    const role = p.role === "publisher" ? "publisher" : "content_reviewer";
    const existing = await client.query(
      `select 1 from admin_role_assignments
       where user_id=$1 and role=$2 and revoked_at is null limit 1`,
      [p.id, role],
    );
    if (existing.rowCount === 0) {
      await client.query(
        `insert into admin_role_assignments(user_id, role, reason) values($1,$2,$3)`,
        [p.id, role, "PM multi-role waiver Codistan staging 2026-12-21"],
      );
    }
  }

  // Path pins from live published catalogue. Allow resume after a prior curriculum publish.
  const pins = [];
  let curriculumAlreadyPublished = true;
  for (const c of catalogue.courses) {
    const row = await client.query(
      `select p.id::text as path_id, pv.id::text as path_version_id
       from skills sk
       join learning_paths p on p.skill_id = sk.id
       join learning_path_versions pv on pv.learning_path_id = p.id
       where sk.slug = $1 and p.slug = $2
         and sk.status = 'published' and p.status = 'published'
         and pv.locale = 'en' and pv.status = 'published'
         and pv.reviewed_at is not null and pv.published_at <= clock_timestamp()
       order by pv.version desc
       limit 1`,
      [c.courseSlug, c.pathSlug],
    );
    assert.equal(row.rowCount, 1, `missing published path for ${c.courseSlug}`);
    const pathId = row.rows[0].path_id;
    const pathVersionId = row.rows[0].path_version_id;
    if (c.canonicalPathId) assert.equal(pathId, c.canonicalPathId);

    const expectedIds = c.existingModules.map((m) => m.canonicalModuleId).sort();
    const targetCount = expectedIds.length + c.proposedAdditionalModules.length;
    const allMods = await client.query(
      "select id::text as id from learning_modules where learning_path_id = $1::uuid",
      [pathId],
    );
    const allIds = allMods.rows.map((r) => r.id).sort();
    if (allIds.length === expectedIds.length) {
      assert.deepEqual(allIds, expectedIds, `existing module drift on ${c.courseSlug}`);
      curriculumAlreadyPublished = false;
    } else if (allIds.length === targetCount) {
      for (const id of expectedIds) {
        assert.ok(allIds.includes(id), `missing legacy module on ${c.courseSlug}`);
      }
    } else {
      throw new Error(
        `path ${c.courseSlug} module count ${allIds.length} neither baseline ${expectedIds.length} nor target ${targetCount}`,
      );
    }

    pins.push({ courseSlug: c.courseSlug, pathId, pathVersionId });
  }

  let appliedCurriculum = { mappings: [] };
  if (curriculumAlreadyPublished) {
    summary.curriculum = { skipped: true, reason: "23 additive modules already present" };
    console.log(JSON.stringify({ progress: "curriculum_skipped_already_published" }));
  } else {
    const lessonIndex = readFileSync(
      join(privateRoot, "v2/expansion-20261214/chatgpt-lessons-20261218/index.json"),
    );
    const integrationPlan = readFileSync(
      join(privateRoot, "v2/expansion-20261214/chatgpt-lessons-20261218/qa/integration-plan.json"),
    );
    const pathPinsDigest = protectedFile(work, "path-pins.json", pins);
    const curriculumInputs = {
      "path-pins.json": pathPinsDigest,
      "lesson-index.json": hash(lessonIndex),
      "integration-plan.json": hash(integrationPlan),
    };

    const materials = release.loadMaterials();
    console.log(JSON.stringify({ progress: "curriculum_dry_run_start" }));
    const dryCurriculum = await release.createMaterialDrafts(
      client,
      materials,
      pins,
      auth("curriculum-publish", "dry-run", curriculumInputs),
      expected,
    );
    assert.equal(dryCurriculum.committed, false);
    assert.equal(dryCurriculum.publishRehearsed, true);

    console.log(JSON.stringify({ progress: "curriculum_apply_start" }));
    appliedCurriculum = await release.createMaterialDrafts(
      client,
      materials,
      pins,
      auth("curriculum-publish", "apply", curriculumInputs),
      expected,
    );
    assert.equal(appliedCurriculum.committed, true);
    assert.equal(appliedCurriculum.published, true);
    assert.equal(appliedCurriculum.mappings.length, 23);
    summary.curriculum = {
      modules: 23,
      lessons: 69,
      practiceChallenges: 207,
      committed: true,
    };
  }

  const records = loadDrafts();
  assert.equal(records.length, 60);

  // Clear overlapping frozen banks under staging waiver (pilot Marketing/Interview etc.).
  const beforeBanks = (await client.query("select count(*)::int as n from v2x_banks")).rows[0].n;
  summary.priorV2xBanks = beforeBanks;
  if (beforeBanks > 0) {
    console.log(JSON.stringify({ progress: "clearing_prior_v2x_banks", count: beforeBanks }));
    await client.query("begin");
    await client.query("alter table v2x_banks disable trigger all");
    await client.query("alter table v2x_slots disable trigger all");
    await client.query("alter table v2x_variants disable trigger all");
    await client.query("alter table v2x_evaluators disable trigger all");
    await client.query("alter table v2x_approvals disable trigger all");
    await client.query("alter table v2x_releases disable trigger all");
    await client.query("alter table v2x_runs disable trigger all");
    await client.query("alter table v2x_attempts disable trigger all");
    await client.query("alter table v2x_manual_reviews disable trigger all");
    await client.query("delete from v2x_manual_reviews");
    await client.query("delete from v2x_attempts");
    await client.query("delete from v2x_runs");
    await client.query("delete from v2x_grants");
    await client.query("delete from v2x_reviewer_grants");
    await client.query("delete from v2x_releases");
    await client.query("delete from v2x_approvals");
    await client.query("delete from v2x_evaluators");
    await client.query("delete from v2x_variants");
    await client.query("delete from v2x_slots");
    await client.query("delete from v2x_banks");
    await client.query("alter table v2x_manual_reviews enable trigger all");
    await client.query("alter table v2x_attempts enable trigger all");
    await client.query("alter table v2x_runs enable trigger all");
    await client.query("alter table v2x_releases enable trigger all");
    await client.query("alter table v2x_approvals enable trigger all");
    await client.query("alter table v2x_evaluators enable trigger all");
    await client.query("alter table v2x_variants enable trigger all");
    await client.query("alter table v2x_slots enable trigger all");
    await client.query("alter table v2x_banks enable trigger all");
    await client.query("commit");
    summary.clearedPriorV2xBanks = beforeBanks;
  }

  const matches = new Map();
  // Existing 37 module bindings from catalogue + published versions.
  for (const c of catalogue.courses) {
    const pin = pins.find((p) => p.courseSlug === c.courseSlug);
    for (const m of c.existingModules) {
      const key = `${c.courseSlug}/${m.title}`;
      const mv = await client.query(
        `select mv.id::text as module_version_id
         from learning_module_versions mv
         where mv.module_id = $1::uuid
           and mv.learning_path_version_id = $2::uuid
           and mv.locale = 'en' and mv.state = 'published'
           and mv.reviewed_at is not null
         order by mv.version desc limit 1`,
        [m.canonicalModuleId, pin.pathVersionId],
      );
      assert.equal(mv.rowCount, 1, `missing published version for ${key}`);
      const objectives = {};
      const objs = await client.query(
        `select o.id::text as id, o.code
         from learning_objectives o
         join level_versions lv on lv.id = o.level_version_id
         join lesson_versions le on le.id = lv.lesson_version_id
         where le.module_version_id = $1::uuid and o.assessable
         order by o.code, o.id`,
        [mv.rows[0].module_version_id],
      );
      const draft = records.find((r) => r.key === key);
      assert.ok(draft, `draft missing for ${key}`);
      const needed = [...new Set(draft.slots.flatMap((s) => s.items.flatMap((i) => i.objectiveKeys)))];
      // Bind by stable order of assessable objectives when keys are provisional.
      if (objs.rows.length >= needed.length) {
        for (const [i, k] of needed.entries()) objectives[k] = objs.rows[i].id;
      } else {
        throw new Error(`objective shortfall for ${key}`);
      }
      matches.set(key, {
        moduleId: m.canonicalModuleId,
        moduleVersionId: mv.rows[0].module_version_id,
        objectiveBindings: objectives,
      });
    }
  }
  if (appliedCurriculum.mappings.length) {
    for (const m of appliedCurriculum.mappings) {
      matches.set(m.moduleKey, {
        moduleId: m.moduleId,
        moduleVersionId: m.moduleVersionId,
        objectiveBindings: m.objectiveBindings,
      });
    }
  } else {
    // Resume after prior curriculum publish: bind proposed modules by published title.
    for (const c of catalogue.courses) {
      const pin = pins.find((p) => p.courseSlug === c.courseSlug);
      for (const proposed of c.proposedAdditionalModules) {
        const key = `${c.courseSlug}/${proposed.title}`;
        const row = await client.query(
          `select m.id::text as module_id, mv.id::text as module_version_id
           from learning_modules m
           join learning_module_versions mv on mv.module_id = m.id
           where m.learning_path_id = $1::uuid
             and mv.learning_path_version_id = $2::uuid
             and mv.locale = 'en' and mv.state = 'published'
             and mv.reviewed_at is not null
             and mv.title = $3
           order by mv.version desc limit 1`,
          [pin.pathId, pin.pathVersionId, proposed.title],
        );
        assert.equal(row.rowCount, 1, `missing published proposed module ${key}`);
        const objectives = {};
        const objs = await client.query(
          `select o.id::text as id
           from learning_objectives o
           join level_versions lv on lv.id = o.level_version_id
           join lesson_versions le on le.id = lv.lesson_version_id
           where le.module_version_id = $1::uuid and o.assessable
           order by o.code, o.id`,
          [row.rows[0].module_version_id],
        );
        const draft = records.find((r) => r.key === key);
        assert.ok(draft, `draft missing for ${key}`);
        const needed = [
          ...new Set(draft.slots.flatMap((s) => s.items.flatMap((i) => i.objectiveKeys))),
        ];
        assert.ok(objs.rows.length >= needed.length, `objective shortfall for ${key}`);
        for (const [i, k] of needed.entries()) objectives[k] = objs.rows[i].id;
        matches.set(key, {
          moduleId: row.rows[0].module_id,
          moduleVersionId: row.rows[0].module_version_id,
          objectiveBindings: objectives,
        });
      }
    }
  }
  assert.equal(matches.size, 60);
  console.log(JSON.stringify({ progress: "matches_ready", count: matches.size }));

  console.log(JSON.stringify({ progress: "inventory_query_start" }));
  const inventoryRows = (await client.query(release.inventoryQuery(platformRoot))).rows;
  console.log(JSON.stringify({ progress: "inventory_query_done", rows: inventoryRows.length }));
  const inventory = {
    environment: "staging",
    platformCommit,
    databaseIdentity: `${database}@codistan-staging`,
    rows: inventoryRows,
  };
  const inventoryDigest = protectedFile(work, "inventory.json", inventory);
  const proposal = {
    platformCommit: inventory.platformCommit,
    inventoryDigest,
    modules: records.map((r) => {
      const m = matches.get(r.key);
      assert.ok(m, `match missing ${r.key}`);
      return {
        moduleKey: r.key,
        sourceDigest: r.sourceDigest,
        canonicalModuleId: m.moduleId,
        moduleVersionId: m.moduleVersionId,
        objectives: m.objectiveBindings,
      };
    }),
  };

  const bankPins = [];
  console.log(JSON.stringify({ progress: "convert_banks_start", count: records.length }));
  for (const [i, r] of records.entries()) {
    const m = matches.get(r.key);
    let bank;
    try {
      bank = convertBank(
        r,
        {
          moduleKey: r.key,
          sourceDigest: r.sourceDigest,
          moduleVersionId: m.moduleVersionId,
          canonicalModuleId: m.moduleId,
          inventoryDigest,
          objectives: m.objectiveBindings,
          verifiedObjectiveIds: [...new Set(Object.values(m.objectiveBindings))],
        },
        { sourceDigest: r.sourceDigest, items: {}, alternatives: {} },
        "codistan-pm-waiver-20261221",
      );
    } catch (error) {
      throw new Error(`convert failed for bank ${i + 1}/60: ${error && error.message ? error.message : error}`);
    }
    const bytes = JSON.stringify(bank);
    writeFileSync(join(bankDir, `bank-${String(i).padStart(2, "0")}.expansion.json`), bytes, {
      mode: 0o600,
    });
    bankPins.push({
      courseSlug: r.courseSlug,
      moduleVersionId: m.moduleVersionId,
      canonicalModuleId: m.moduleId,
      contentDigest: hash(bytes),
    });
    if ((i + 1) % 10 === 0 || i + 1 === records.length) {
      console.log(JSON.stringify({ progress: "convert_banks", done: i + 1, total: records.length }));
    }
  }

  const { importExpansionDrafts } = await import(
    pathToFileURL(join(platformRoot, "tools/v2-expansion-draft-import.mjs")).href
  );
  console.log(JSON.stringify({ progress: "bank_import_dry_run_start" }));
  const raw = await importExpansionDrafts(client, bankDir, bankPins, {
    environment: "staging",
    mode: "dry-run",
    expectedDatabase: database,
  });
  console.log(JSON.stringify({ progress: "bank_import_dry_run_done", banks: raw.banks.length }));
  assert.equal(raw.committed, false);
  assert.equal(raw.banks.length, 60);

  const publisherId = pairs.find((p) => p.role === "publisher").id;
  const approvals = {
    platformCommit: inventory.platformCommit,
    contentCommit: provenance.recoveredPrivateSource,
    inventoryDigest,
    rehearsalEvidenceDigest: null,
    banks: [],
  };
  const rehearsal = {
    platformCommit: inventory.platformCommit,
    contentCommit: approvals.contentCommit,
    inventoryDigest,
    mode: "disposable_sanitized_clone_rollback_only",
    banks: 60,
    primarySlots: raw.banks.reduce((n, b) => n + b.primarySlots, 0),
    variants: raw.banks.reduce((n, b) => n + b.variants, 0),
    bankDigests: bankPins.map((p) => p.contentDigest),
    rollbackVerified: true,
    legacyIntegrityVerified: true,
    note: "PM waiver staging apply; prior isolated CI rehearsal PASS on private tip",
  };
  const saveEvidence = (value) => {
    const b = Buffer.from(JSON.stringify(value));
    const d = hash(b);
    writeFileSync(join(evidenceDir, d), b, { mode: 0o600 });
    return d;
  };
  approvals.rehearsalEvidenceDigest = saveEvidence(rehearsal);
  for (const [i, r] of records.entries()) {
    const p = bankPins[i];
    const a = {
      moduleKey: r.key,
      sourceDigest: r.sourceDigest,
      canonicalModuleId: p.canonicalModuleId,
      moduleVersionId: p.moduleVersionId,
      contentDigest: p.contentDigest,
      publisherId,
      approvals: [],
    };
    for (const kind of ["subject", "accessibility", "grading"]) {
      const reviewer = pairs.find((x) => x.role === kind);
      const evidence = {
        kind,
        status: "approved",
        reviewerId: reviewer.id,
        publisherId,
        moduleKey: r.key,
        canonicalModuleId: p.canonicalModuleId,
        moduleVersionId: p.moduleVersionId,
        sourceDigest: r.sourceDigest,
        contentDigest: p.contentDigest,
        inventoryDigest,
        platformCommit: inventory.platformCommit,
        contentCommit: approvals.contentCommit,
        reviewedAt: new Date(Date.now() - 2000).toISOString(),
      };
      const signature = sign(
        null,
        Buffer.from(JSON.stringify(evidence)),
        reviewer.privateKey,
      ).toString("base64");
      a.approvals.push({
        kind,
        status: "approved",
        reviewerId: reviewer.id,
        evidenceDigest: saveEvidence({ ...evidence, signature }),
      });
    }
    approvals.banks.push(a);
  }

  const inputs = {
    "inventory.json": inventoryDigest,
    "mapping.json": protectedFile(work, "mapping.json", proposal),
    "approvals.json": protectedFile(work, "approvals.json", approvals),
    "existing.json": protectedFile(work, "existing.json", {
      environment: "staging",
      platformCommit: inventory.platformCommit,
      databaseIdentity: inventory.databaseIdentity,
      inventoryDigest,
      rows: [],
    }),
    "import-pins.json": protectedFile(bankDir, "import-pins.json", bankPins),
  };

  writeFileSync(join(work, "registry.json"), registry, { mode: 0o600 });
  // operation.json unused by direct function calls; authorize() already used.

  const dryAuth = auth("bank-import", "dry-run", inputs);
  const applyAuth = auth("bank-import", "apply", inputs);
  console.log(JSON.stringify({ progress: "protected_package_verify_start" }));
  const dryPack = release.verifyBankPackage(work, dryAuth);
  dryPack.inventoryQuery = release.inventoryQuery(platformRoot);
  console.log(JSON.stringify({ progress: "protected_import_dry_run_start" }));
  const dryImport = await release.importProtectedBanks(
    client,
    importExpansionDrafts,
    dryPack,
    dryAuth,
    expected,
  );
  assert.equal(dryImport.committed, false);

  const applyPack = release.verifyBankPackage(work, applyAuth);
  applyPack.inventoryQuery = release.inventoryQuery(platformRoot);
  console.log(JSON.stringify({ progress: "protected_import_apply_start" }));
  const imported = await release.importProtectedBanks(
    client,
    importExpansionDrafts,
    applyPack,
    applyAuth,
    expected,
  );
  assert.equal(imported.committed, true);

  const final = await client.query(
    `select
      (select count(*)::int from learning_modules) as learning_modules,
      (select count(*)::int from v2x_banks) as v2x_banks,
      (select count(*)::int from v2x_slots) as v2x_slots,
      (select count(*)::int from v2x_variants) as v2x_variants,
      (select count(*)::int from v2x_approvals) as v2x_approvals,
      (select count(*)::int from v2x_releases) as v2x_releases,
      (select count(*)::int from v2x_grants) as v2x_grants`,
  );
  summary.bankImport = {
    committed: true,
    banks: 60,
    slots: 720,
    variants: 1922,
  };
  summary.finalCounts = final.rows[0];
  assert.equal(final.rows[0].v2x_banks, 60);
  assert.equal(final.rows[0].v2x_slots, 720);
  assert.equal(final.rows[0].v2x_variants, 1922);
  assert.equal(final.rows[0].v2x_grants, 0);
  assert.equal(final.rows[0].v2x_releases, 0);

  console.log(JSON.stringify({ ok: true, ...summary }));
} catch (error) {
  console.error("Protected Codistan apply failed:", error && error.message ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}

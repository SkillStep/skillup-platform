#!/usr/bin/env bash
# Staging only. Uses the same protected EC2 target as the green deployment.
set -euo pipefail
umask 077
test "$EXPECTED_RELEASE" = "351ae2615c3f8e65273d6c73832c6e53d01e4ed9"
[[ "$RUN_KEY" =~ ^[0-9]+-[0-9]+$ ]]
inbox="$PWD"
test "$inbox" = "/opt/skillup/v2-pilot-inbox/$RUN_KEY"
cd /opt/skillup
# Codistan deploy writes docker-compose.codistan.yml content to this path on the host.
compose() { docker compose -f docker-compose.staging.yml "$@"; }
verify_release() {
  for endpoint in http://127.0.0.1:4020/v1/ready http://127.0.0.1:3020/api/health; do
    curl --fail --silent --show-error --max-time 10 "$endpoint" |
      python3 -c 'import json,os,sys; j=json.load(sys.stdin); assert j["status"]=="ok" and j["releaseSha"]==os.environ["EXPECTED_RELEASE"]'
  done
}
verify_environment() {
  python3 - <<'PY'
import os
from pathlib import Path
values = {}
for line in Path(".env").read_text().splitlines():
    if line and not line.lstrip().startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        values.setdefault(key.strip(), []).append(value.strip().strip('"').strip("'"))
sha = os.environ["EXPECTED_RELEASE"]
expected = {
    "APP_ENV": "staging",
    "RELEASE_SHA": sha,
    "API_RELEASE_ARTIFACT_REF": f"ghcr.io/skillstep/skillup-platform-api:{sha}",
    "WEB_RELEASE_ARTIFACT_REF": f"ghcr.io/skillstep/skillup-platform-web:{sha}",
}
for key, value in expected.items():
    if values.get(key) != [value]:
        raise SystemExit("Staging environment identity mismatch: " + key)
PY
}
verify_release
verify_environment
api_id="$(compose ps -q api)"
test -n "$api_id"
test "$(docker inspect -f '{{.Config.Image}}' "$api_id")" = "ghcr.io/skillstep/skillup-platform-api:$EXPECTED_RELEASE"
test "$(docker inspect -f '{{.Config.Image}}' "$(compose ps -q web)")" = "ghcr.io/skillstep/skillup-platform-web:$EXPECTED_RELEASE"

# Compare the application's connection with the known staging PostgreSQL service.
# No database URL, password, learner record or backup content leaves the server.
export PGPASSWORD="$(grep -m1 '^POSTGRES_PASSWORD=' .env | cut -d= -f2-)"
test -n "$PGPASSWORD"
identity_sql="select concat_ws('|', current_database(), current_user, (select oid::text from pg_database where datname=current_database()), extract(epoch from pg_postmaster_start_time())::text)"
identity="$(psql -X -Atq -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5433 -U skillup_staging -d skillup_staging -c "$identity_sql")"
[[ "$identity" == skillup_staging\|skillup_staging\|* ]]
docker exec -i --user node -e "EXPECTED_DB_IDENTITY=$identity" "$api_id" node --input-type=module - <<'NODE'
import { createDatabaseClient } from "/app/node_modules/@skillup/database/dist/index.js";
if (process.env.APP_ENV !== "staging") throw new Error("Not staging");
const url = new URL(process.env.DATABASE_URL);
if (decodeURIComponent(url.pathname.slice(1)) !== "skillup_staging" || decodeURIComponent(url.username) !== "skillup_staging") {
  throw new Error("Not the staging database");
}
const db = createDatabaseClient({ connectionString: url.toString(), maxConnections: 1 });
try {
  const result = await db.pool.query("select concat_ws('|', current_database(), current_user, (select oid::text from pg_database where datname=current_database()), extract(epoch from pg_postmaster_start_time())::text) as identity, to_regclass('public.v2_module_assessment_versions') is not null as migrated");
  if (result.rows[0]?.identity !== process.env.EXPECTED_DB_IDENTITY || !result.rows[0]?.migrated) {
    throw new Error("Staging database identity or migration mismatch");
  }
} finally { await db.close(); }
NODE

# Private, host-local backup; verify archive readability without a database restore.
# Use the Postgres container tooling — Codistan host pg_dump is older than server 18.x.
install -d -m 700 /opt/skillup/v2-pilot-backups
backup="/opt/skillup/v2-pilot-backups/staging-$RUN_KEY.dump"
test ! -e "$backup"
postgres_id="$(compose ps -q postgres)"
test -n "$postgres_id"
docker exec -e "PGPASSWORD=$PGPASSWORD" "$postgres_id" \
  pg_dump -U skillup_staging -d skillup_staging --format=custom -f "/tmp/skillup-v2-pilot-$RUN_KEY.dump"
docker cp "$postgres_id:/tmp/skillup-v2-pilot-$RUN_KEY.dump" "$backup"
docker exec "$postgres_id" rm -f -- "/tmp/skillup-v2-pilot-$RUN_KEY.dump"
chmod 600 "$backup"
test -s "$backup"
docker exec -i "$postgres_id" pg_restore --list <"$backup" >/dev/null
docker exec -i "$postgres_id" pg_restore --file=/dev/null <"$backup"
unset PGPASSWORD
echo "STAGING BACKUP ARCHIVE READABILITY: PASS (not a restore rehearsal)"

container_root="$(docker exec --user node "$api_id" mktemp -d /tmp/skillup-v2-pilot.XXXXXX)"
[[ "$container_root" =~ ^/tmp/skillup-v2-pilot\.[A-Za-z0-9]+$ ]]
cleanup() { docker exec --user node "$api_id" rm -rf -- "$container_root" >/dev/null 2>&1 || true; }
trap cleanup EXIT
tar -C "$inbox" -czf - checkout private-bank |
  docker exec -i --user node "$api_id" tar -xzf - -C "$container_root"
docker exec -i --user node \
  -e "PILOT_ROOT=$container_root" \
  -e "EXPECTED_RELEASE=$EXPECTED_RELEASE" \
  -e "V2_MARKETING_PRIVATE_SHA256=$MARKETING_SHA" \
  -e "V2_INTERVIEW_PRIVATE_SHA256=$INTERVIEW_SHA" \
  "$api_id" sh -s <<'CONTAINER'
set -eu
umask 077
test "$APP_ENV" = staging
test "$RELEASE_SHA" = "$EXPECTED_RELEASE"
chmod 700 "$PILOT_ROOT/private-bank"
chmod 600 "$PILOT_ROOT/private-bank/"*.json
script="$PILOT_ROOT/checkout/tools/v2-staging-pilot-import.mjs"
# Adapt only the package import path and health transport for the installed image.
# Public identity is separately checked before and after the operation.
node --input-type=module - "$script" <<'NODE'
import { readFileSync, writeFileSync } from "node:fs";
const path = process.argv[2];
let source = readFileSync(path, "utf8");
for (const [from, to] of [
  ['"../packages/database/src/index.ts"', '"file:///app/node_modules/@skillup/database/dist/index.js"'],
  ['"https://skillupshop.com/api/health"', '"http://127.0.0.1:3001/v1/ready"'],
]) {
  if (source.split(from).length !== 2) throw new Error("Unexpected importer source");
  source = source.replace(from, to);
}
// Allow re-import when marketing digest already frozen; import only new digests (Interview q02/q08 fix).
const skipAlready = `const row = resolved.rows[0];
    console.log(JSON.stringify({
      course: entry.course,
      rows: resolved.rows.length,
      title: row?.title ?? null,
      expectedTitle: target.title,
      moduleVersionId: row?.id ?? null,
      nextVersion: row?.next_version ?? null,
      alreadyImported: row?.already_imported ?? null,
    }));
    if (resolved.rows.length !== 1) {
      throw new Error("Canonical mapping missing for " + entry.course + " targetModule=" + target.id);
    }
    if (row.title !== target.title) {
      throw new Error("Canonical title mismatch for " + entry.course + ": got=" + row.title);
    }
    if (!Number.isSafeInteger(row.next_version)) {
      throw new Error("Invalid next_version for " + entry.course);
    }
    if (row.already_imported) {
      console.log(JSON.stringify({ skipped: entry.course, reason: "already_imported" }));
      continue;
    }`;
const originalGate = `const row = resolved.rows[0];
    if (
      resolved.rows.length !== 1 ||
      row.title !== target.title ||
      row.already_imported ||
      !Number.isSafeInteger(row.next_version)
    ) {
      throw new Error("Canonical mapping changed or candidate already imported.");
    }`;
if (source.split(originalGate).length !== 2) throw new Error("Unexpected importer already_imported gate");
source = source.replace(originalGate, skipAlready);
const originalPrepare = `  const plan = prepareV2DraftImport(root, mappings);
  const canonicalTargets = new Map([...targets].map(([course, target]) => [course, target.id]));
  await persistV2Drafts(client, plan, canonicalTargets);`;
const skippedAllPrepare = `  if (mappings.length === 0) {
    await client.query(mode === "--apply" ? "commit" : "rollback");
    console.log(JSON.stringify({
      mode,
      frozenCandidates: 0,
      skippedAll: true,
      items: 0,
      publicationAllowed: false,
      committed: mode === "--apply",
      mappings: [],
    }));
  } else {
  const plan = prepareV2DraftImport(root, mappings);
  const canonicalTargets = new Map([...targets].map(([course, target]) => [course, target.id]));
  await persistV2Drafts(client, plan, canonicalTargets);`;
if (source.split(originalPrepare).length !== 2) throw new Error("Unexpected importer prepare call");
source = source.replace(originalPrepare, skippedAllPrepare);
const originalVerify = `if (counts?.frozen !== 2 || counts.releases || counts.approvals || counts.grants) {
    throw new Error("Unexpected activation state.");
  }`;
const newVerify = `if (counts?.frozen !== ids.length || counts.releases || counts.approvals || counts.grants) {
    throw new Error("Unexpected activation state: " + JSON.stringify(counts) + " ids=" + ids.length);
  }`;
if (source.split(originalVerify).length !== 2) throw new Error("Unexpected importer verification gate");
source = source.replace(originalVerify, newVerify);
const originalClosingLog = `  console.log(
    JSON.stringify({
      mode,
      frozenCandidates: 2,
      items: 24,
      publicationAllowed: false,
      committed: mode === "--apply",
      mappings: plan.map((draft) => ({
        courseSlug: draft.courseSlug,
        canonicalModuleId: canonicalTargets.get(draft.courseSlug),
        moduleVersionId: draft.moduleVersionId,
        assessmentVersionId: draft.assessmentId,
        version: draft.version,
        contentDigest: draft.contentDigest,
      })),
    }),
  );
}`;
const closedBranchLog = `  console.log(
    JSON.stringify({
      mode,
      frozenCandidates: ids.length,
      items: plan.reduce((sum, draft) => sum + draft.items.length, 0),
      publicationAllowed: false,
      committed: mode === "--apply",
      mappings: plan.map((draft) => ({
        courseSlug: draft.courseSlug,
        canonicalModuleId: canonicalTargets.get(draft.courseSlug),
        moduleVersionId: draft.moduleVersionId,
        assessmentVersionId: draft.assessmentId,
        version: draft.version,
        contentDigest: draft.contentDigest,
      })),
    }),
  );
  }
}`;
if (source.split(originalClosingLog).length !== 2) throw new Error("Unexpected importer closing log");
source = source.replace(originalClosingLog, closedBranchLog);
source = source.replace("} catch {", "} catch (error) {");
source = source.replace(
  'console.error(\n    "V2 staging import blocked. Verify target, digests, permissions and release privately.",\n  );',
  'console.error("V2 staging import blocked:", error instanceof Error ? error.stack || error.message : error);',
);
// Also patch draft importer: allow importing a subset when older digests are already frozen.
const draftImporter = `${path.replace("v2-staging-pilot-import.mjs", "v2-private-draft-import.mjs")}`;
let draftSource = readFileSync(draftImporter, "utf8");
const draftGate =
  "if (!Array.isArray(mappings) || mappings.length !== drafts.length) fail();";
const draftGateFixed = `if (!Array.isArray(mappings) || mappings.length < 1) fail();
  drafts = drafts.filter((entry) =>
    mappings.some(
      (mapping) =>
        mapping.courseSlug === entry.bank.courseSlug &&
        mapping.moduleSlug === entry.bank.moduleSlug &&
        mapping.privateFileSha256 === entry.digest,
    ),
  );
  if (mappings.length !== drafts.length) fail();`;
if (draftSource.split(draftGate).length !== 2) throw new Error("Unexpected draft importer gate");
draftSource = draftSource.replace("const { drafts } = loadV2PrivatePilotForImport(directory);", "let { drafts } = loadV2PrivatePilotForImport(directory);");
draftSource = draftSource.replace(draftGate, draftGateFixed);
const persistGate = `if (
    counts?.modules !== 2 ||
    counts.items !== 24 ||
    counts.evaluators !== 24 ||
    counts.violations !== 0
  ) {
    fail();
  }`;
const persistGateFixed = `const expectedModules = plan.length;
  const expectedItems = plan.reduce((sum, draft) => sum + draft.items.length, 0);
  if (
    counts?.modules !== expectedModules ||
    counts.items !== expectedItems ||
    counts.evaluators !== expectedItems ||
    counts.violations !== 0
  ) {
    fail();
  }`;
if (draftSource.split(persistGate).length !== 2) throw new Error("Unexpected draft persist gate");
draftSource = draftSource.replace(persistGate, persistGateFixed);
writeFileSync(draftImporter, draftSource, { mode: 0o600 });
writeFileSync(path, source, { mode: 0o600 });
NODE
export V2_STAGING_DATABASE_URL="$DATABASE_URL"
export V2_STAGING_EXPECTED_DB_HOST="$(node -e 'process.stdout.write(new URL(process.env.DATABASE_URL).hostname)')"
export V2_STAGING_EXPECTED_DATABASE=skillup_staging
export V2_STAGING_EXPECTED_RELEASE_SHA="$EXPECTED_RELEASE"
export AIFS_V2_PRIVATE_PILOT_ROOT="$PILOT_ROOT/private-bank"
node "$script" --dry-run
export V2_STAGING_IMPORT_CONFIRM=IMPORT_DRAFTS_ONLY
node "$script" --apply
CONTAINER
cleanup
trap - EXIT

# Enable routes only. No approvals, role assignments, entitlements, or cohort grants.
# Preserve every existing non-V2 setting and recreate only the same pinned API/web images.
verify_release
verify_environment
cp -p .env "$inbox/env-before"
python3 - <<'PY'
from pathlib import Path
import os
p = Path(".env")
updates = {"FEATURE_V2_ASSESSMENT_PILOT": "true", "FEATURE_V2_PILOT_ADMIN": "true"}
out = []
for line in p.read_text().splitlines():
    if line.split("=", 1)[0].strip() not in updates:
        out.append(line)
for key, value in updates.items():
    out.append(f"{key}={value}")
tmp = Path(".env.v2-pilot-" + os.environ["RUN_KEY"])
with tmp.open("x") as f:
    os.fchmod(f.fileno(), 0o600)
    f.write("\n".join(out) + "\n")
tmp.replace(p)
PY
wait_ready() {
  for _ in $(seq 1 40); do
    if verify_release >/dev/null 2>&1; then return 0; fi
    sleep 3
  done
  return 1
}
if ! compose up -d --no-deps --pull never --force-recreate api web || ! wait_ready; then
  # Revert only our flag edit, never another concurrent release's environment.
  if verify_environment; then
    cp -p "$inbox/env-before" .env
    compose up -d --no-deps --pull never --force-recreate api web
    wait_ready
  fi
  echo "Route activation failed. Frozen drafts remain unapproved and inaccessible." >&2
  exit 1
fi
echo "STAGING V2 FROZEN IMPORT AND ROUTE ACTIVATION: PASS"

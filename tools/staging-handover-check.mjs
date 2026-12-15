import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const origin = "https://skillupshop.com";
const sha = /^[a-f0-9]{40}$/;
const flagModes = new Set(["disabled", "enabled"]);
const titles = [
  "Interview and Workplace Communication",
  "Practical English for Study and Work",
  "AI Tools for Study and Work",
  "Freelancing Foundations",
  "Digital Marketing Foundations",
];
const expectedChecks = [
  "web_identity",
  "api_identity",
  "database_readiness",
  "catalogue",
  "anonymous_session_boundary",
  "expansion_route_boundary",
];
const manualAreas = [
  "OTP/login/session",
  "Learner onboarding and legacy progress",
  "Premium and sandbox payment lifecycle",
  "Assessment content and canonical curriculum mapping",
  "MCQ/matching/ordering/numeric scoring",
  "Written review, grant and settlement",
  "Two attempts, cooldown, resume and concurrency",
  "Module/course progress and certificates",
  "Cross-account isolation and accessibility",
  "Admin, paid TikTok and all-source reporting",
  "Rollback rehearsal on staging",
  "Independent approvals and release decision",
];
const certificationAreas = [
  "deployment_identity",
  "api_runtime",
  "authentication",
  "learner_fixture",
  "ai_provider",
  "payments",
  "visual_regression",
  "http_smoke",
  "playwright",
];

function validate(expectedSha, mode) {
  assert.match(expectedSha, sha, "Expected full lowercase deployment SHA");
  assert.ok(flagModes.has(mode), "Expected disabled or enabled");
}

async function fetchBounded(path, fetcher) {
  const response = await fetcher(origin + path, {
    method: "GET",
    headers: { accept: "application/json, text/html;q=0.9", "cache-control": "no-cache" },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (response.redirected || (response.url && response.url !== origin + path)) {
    throw new Error("Unexpected redirect");
  }
  return response;
}
async function boundedText(response, limit = 2_000_000) {
  assert.ok(response.body, "Missing body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0,
    text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("Response too large");
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}
async function json(response) {
  return JSON.parse(await boundedText(response, 100_000));
}
function security(response) {
  assert.match(response.headers.get("strict-transport-security") ?? "", /max-age=31536000/);
}
function privateCache(response) {
  assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/i);
}
export async function runSmoke(expectedSha, mode = "disabled", fetcher = fetch) {
  validate(expectedSha, mode);
  const checks = [];
  async function check(name, operation) {
    const start = performance.now();
    try {
      await operation();
      checks.push({ name, status: "PASS", durationMs: Math.round(performance.now() - start) });
    } catch {
      // No response bodies, account data, URLs from responses or error details are retained.
      checks.push({ name, status: "FAIL", durationMs: Math.round(performance.now() - start) });
    }
  }
  await check("web_identity", async () => {
    const r = await fetchBounded("/api/health", fetcher);
    assert.equal(r.status, 200);
    security(r);
    privateCache(r);
    const x = await json(r);
    assert.equal(x.service, "skillup-web");
    assert.equal(x.status, "ok");
    assert.equal(x.releaseSha, expectedSha);
  });
  await check("api_identity", async () => {
    const r = await fetchBounded("/api/v1/version", fetcher);
    assert.equal(r.status, 200);
    security(r);
    const x = await json(r);
    assert.equal(x.service, "skillup-api");
    assert.equal(x.releaseSha, expectedSha);
  });
  // Do not probe a different release, even if it is reachable at the staging edge.
  if (checks.some((x) => x.status === "FAIL")) {
    for (const name of expectedChecks.slice(2)) checks.push({ name, status: "BLOCKED" });
  } else {
    await check("database_readiness", async () => {
      const r = await fetchBounded("/api/v1/ready", fetcher);
      assert.equal(r.status, 200);
      assert.equal((await json(r)).status, "ok");
    });
    await check("catalogue", async () => {
      const r = await fetchBounded("/en/skills", fetcher);
      assert.equal(r.status, 200);
      const html = await boundedText(r);
      for (const title of titles) assert.ok(html.includes(title));
    });
    await check("anonymous_session_boundary", async () => {
      const r = await fetchBounded("/api/v1/auth/session", fetcher);
      assert.equal(r.status, 401);
      privateCache(r);
      await r.body?.cancel();
    });
    await check("expansion_route_boundary", async () => {
      const r = await fetchBounded("/api/v1/assessments/expansion/reviews", fetcher);
      assert.equal(r.status, mode === "disabled" ? 404 : 401);
      privateCache(r);
      await r.body?.cancel();
    });
  }
  return {
    schemaVersion: "skillup-readonly-smoke-v1",
    generatedAt: new Date().toISOString(),
    expectedSha,
    origin,
    mode,
    decision: checks.every((x) => x.status === "PASS") ? "PASS" : "FAIL",
    checks,
    scope: "Unauthenticated GET requests only; not staging or production release certification.",
  };
}
export function summarize(smoke, certification = null) {
  assert.equal(smoke.schemaVersion, "skillup-readonly-smoke-v1");
  validate(smoke.expectedSha, smoke.mode);
  assert.equal(smoke.origin, origin);
  assert.deepEqual(
    smoke.checks.map((x) => x.name),
    expectedChecks,
  );
  assert.ok(smoke.checks.every((x) => ["PASS", "FAIL", "BLOCKED"].includes(x.status)));
  const smokeStatus = smoke.checks.every((x) => x.status === "PASS") ? "PASS" : "FAIL";
  assert.equal(smoke.decision, smokeStatus);
  const imported = certificationAreas.map((name) => ({ name, status: "NOT_RUN" }));
  if (certification !== null) {
    assert.equal(certification.schemaVersion, "skillup-staging-certification-v1");
    assert.equal(
      certification.expected?.releaseSha,
      smoke.expectedSha,
      "Different certification SHA",
    );
    for (const entry of imported) {
      const status = certification.areas?.[entry.name]?.status;
      if (status !== undefined) {
        assert.ok(["PASS", "FAIL", "BLOCKED"].includes(status), "Unknown certification status");
        entry.status = status;
      }
    }
  }
  return {
    schemaVersion: "skillup-staging-handover-v1",
    generatedAt: new Date().toISOString(),
    releaseSha: smoke.expectedSha,
    flagMode: smoke.mode,
    smokeStatus,
    smokeChecks: smoke.checks.map(({ name, status }) => ({ name, status })),
    importedCertification: imported,
    manualQA: manualAreas.map((name) => ({ name, status: "PENDING" })),
    decision:
      smokeStatus === "FAIL" || imported.some((x) => x.status === "FAIL" || x.status === "BLOCKED")
        ? "BLOCKED"
        : "MANUAL_QA_AND_APPROVALS_PENDING",
    productionAuthorized: false,
    limitations:
      "Imported statuses are report data, not authenticated approvals. No payment, OTP, learner, reviewer or publisher actions performed.",
  };
}
export function markdown(report) {
  return [
    "# SkillUp staging QA handover",
    "",
    "Release: " + report.releaseSha,
    "Flag mode: " + report.flagMode,
    "Decision: " + report.decision,
    "Production authorized: NO",
    "",
    "| Check | Status |",
    "| --- | --- |",
    ...[...report.smokeChecks, ...report.importedCertification, ...report.manualQA].map(
      (x) => "| " + x.name + " | " + x.status + " |",
    ),
    "",
    report.limitations,
    "",
  ].join("\n");
}
async function writeEvidence(dir, name, content) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(resolve(dir, name), content, { mode: 0o600, flag: "wx" });
}
async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "smoke" && args.length === 3) {
    const [expectedSha, mode, dir] = args;
    const smoke = await runSmoke(expectedSha, mode);
    const raw = JSON.stringify(smoke, null, 2) + "\n";
    await writeEvidence(dir, "smoke.json", raw);
    const report = summarize(smoke);
    await writeEvidence(dir, "qa-report.json", JSON.stringify(report, null, 2) + "\n");
    await writeEvidence(dir, "qa-report.md", markdown(report));
    await writeEvidence(
      dir,
      "smoke.sha256",
      createHash("sha256").update(raw).digest("hex") + "  smoke.json\n",
    );
    console.log("Read-only smoke: " + smoke.decision);
    process.exitCode = smoke.decision === "PASS" ? 0 : 1;
  } else if (command === "report" && args.length === 3) {
    const [smokePath, certificationPath, dir] = args;
    const report = summarize(
      JSON.parse(await readFile(smokePath, "utf8")),
      JSON.parse(await readFile(certificationPath, "utf8")),
    );
    await writeEvidence(dir, "qa-report.json", JSON.stringify(report, null, 2) + "\n");
    await writeEvidence(dir, "qa-report.md", markdown(report));
    process.exitCode = report.decision === "BLOCKED" ? 1 : 0;
  } else {
    throw new Error(
      "Usage: smoke <SHA> <disabled|enabled> <new-output-dir> OR report <smoke.json> <certification.json> <new-output-dir>",
    );
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    console.error("Staging handover check failed closed.");
    process.exitCode = 1;
  });
}

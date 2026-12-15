import assert from "node:assert/strict";
import test from "node:test";
import { runSmoke, summarize, markdown } from "./staging-handover-check.mjs";

const sha = "a".repeat(40);
const titles = [
  "Interview and Workplace Communication",
  "Practical English for Study and Work",
  "AI Tools for Study and Work",
  "Freelancing Foundations",
  "Digital Marketing Foundations",
];
function fixture({
  wrong = false,
  enabled = false,
  route = null,
  leak = false,
  redirect = false,
  missing = false,
  ready = true,
  missingHsts = false,
} = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.cookie, undefined);
    assert.equal(options.headers.authorization, undefined);
    const parsed = new URL(url);
    assert.equal(parsed.origin, "https://skillupshop.com");
    calls.push(parsed.pathname);
    const headers = {
      "cache-control": leak && parsed.pathname.includes("/auth/session") ? "public" : "no-store",
    };
    if (!missingHsts) headers["strict-transport-security"] = "max-age=31536000";
    const path = parsed.pathname;
    if (redirect && path === "/api/health") throw new Error("redirect");
    const data =
      path === "/api/health"
        ? { status: "ok", service: "skillup-web", releaseSha: wrong ? "b".repeat(40) : sha }
        : path === "/api/v1/version"
          ? { service: "skillup-api", releaseSha: sha }
          : path === "/api/v1/ready"
            ? { status: ready ? "ok" : "degraded" }
            : path === "/en/skills"
              ? titles.slice(0, missing ? 4 : 5).join(" ")
              : { secret: "not captured" };
    const status =
      path === "/api/v1/auth/session"
        ? 401
        : path.endsWith("/reviews")
          ? (route ?? (enabled ? 401 : 404))
          : 200;
    return new Response(typeof data === "string" ? data : JSON.stringify(data), {
      status,
      headers,
    });
  };
  return { fetcher, calls };
}
test("disabled deployment passes six read-only checks", async () => {
  const f = fixture();
  const r = await runSmoke(sha, "disabled", f.fetcher);
  assert.equal(r.decision, "PASS");
  assert.equal(f.calls.length, 6);
  assert.equal(r.checks.length, 6);
  assert.ok(!JSON.stringify(r).includes("not captured"));
});
test("wrong SHA fails closed before further probes", async () => {
  const f = fixture({ wrong: true });
  const r = await runSmoke(sha, "disabled", f.fetcher);
  assert.equal(r.decision, "FAIL");
  assert.equal(f.calls.length, 2);
  assert.equal(r.checks.filter((x) => x.status === "BLOCKED").length, 4);
});
test("enabled mode requires anonymous 401, not public review access", async () => {
  assert.equal(
    (await runSmoke(sha, "enabled", fixture({ enabled: true }).fetcher)).decision,
    "PASS",
  );
  assert.equal((await runSmoke(sha, "enabled", fixture({ route: 200 }).fetcher)).decision, "FAIL");
});
test("unexpected enabled route fails disabled mode", async () => {
  assert.equal(
    (await runSmoke(sha, "disabled", fixture({ enabled: true }).fetcher)).decision,
    "FAIL",
  );
});
test("redirect, public cache, missing HSTS, catalogue or readiness fail", async () => {
  for (const x of [
    { redirect: true },
    { leak: true },
    { missingHsts: true },
    { missing: true },
    { ready: false },
  ]) {
    assert.equal((await runSmoke(sha, "disabled", fixture(x).fetcher)).decision, "FAIL");
  }
});
test("invalid SHA and flag rejected before request", async () => {
  const f = fixture();
  await assert.rejects(runSmoke("abc", "disabled", f.fetcher));
  await assert.rejects(runSmoke(sha, "auto", f.fetcher));
  assert.equal(f.calls.length, 0);
});
test("report is always pending manual QA and omits raw imported data", async () => {
  const smoke = await runSmoke(sha, "disabled", fixture().fetcher);
  const cert = {
    schemaVersion: "skillup-staging-certification-v1",
    expected: { releaseSha: sha },
    areas: { playwright: { status: "PASS", detail: "secret" }, extra: { status: "PASS" } },
  };
  const r = summarize(smoke, cert);
  assert.equal(r.productionAuthorized, false);
  assert.equal(r.decision, "MANUAL_QA_AND_APPROVALS_PENDING");
  assert.equal(r.manualQA.length, 12);
  assert.ok(r.manualQA.every((x) => x.status === "PENDING"));
  assert.ok(!markdown(r).includes("secret"));
  assert.ok(!JSON.stringify(r).includes("extra"));
});
test("failed smoke or blocked imported evidence blocks report", async () => {
  const bad = await runSmoke(sha, "disabled", fixture({ missing: true }).fetcher);
  assert.equal(summarize(bad).decision, "BLOCKED");
  const good = await runSmoke(sha, "disabled", fixture().fetcher);
  assert.equal(
    summarize(good, {
      schemaVersion: "skillup-staging-certification-v1",
      expected: { releaseSha: sha },
      areas: { payments: { status: "BLOCKED" } },
    }).decision,
    "BLOCKED",
  );
});
test("mismatched release or forged status rejected", async () => {
  const good = await runSmoke(sha, "disabled", fixture().fetcher);
  assert.throws(() =>
    summarize(good, {
      schemaVersion: "skillup-staging-certification-v1",
      expected: { releaseSha: "b".repeat(40) },
    }),
  );
  assert.throws(() => summarize({ ...good, decision: "FAIL" }));
  assert.throws(() =>
    summarize(good, {
      schemaVersion: "skillup-staging-certification-v1",
      expected: { releaseSha: sha },
      areas: { payments: { status: "GO" } },
    }),
  );
});

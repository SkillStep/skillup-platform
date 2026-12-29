// Shared by the offline inventory and disposable tests. No run-time feature flag.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { planDrafts } from "./level-practice-preflight.mjs";

const source = "e87aaaa8d846362579d9923b76776688c2eed9a1cbc1fa3c55b7dbdf34a9dee7";
const release = "e327786f475d563526b82f06449b38354dd1c77647717ccf87b5bb8b6d3a15cb";
const subset = "4e281d795a0a851ca672d02322a70fd162f5591467b428062f58484e2cc911bc";
const sha = (x) => createHash("sha256").update(x).digest("hex");
const scope = new Map([
  ["ai-tools-study-work", 21],
  ["digital-marketing-foundations", 21],
  ["freelancing-foundations", 21],
  ["interview-workplace-communication", 24],
  ["practical-english-study-work", 21],
  ["prompt-engineering-generative-ai", 30],
]);

export function loadBank(root, phaseOne) {
  const manifest = JSON.parse(readFileSync(resolve(root, "bank-manifest.json")));
  assert.equal(manifest.publicationAllowed, false);
  assert.equal(manifest.independentReviewCompleted, false);
  const original = manifest.bankSetSha256;
  assert.ok(original === source || original === release);
  if (original === release) assert.equal(manifest.sourceBankSetSha256, source);
  assert.equal(sha(manifest.skillBanks.map((b) => b.sha256).join("\n")), original);
  const banks = manifest.skillBanks.filter((b) => !phaseOne || scope.has(b.skill));
  const digest = phaseOne ? subset : original;
  assert.equal(sha(banks.map((b) => b.sha256).join("\n")), digest);
  const levels = banks.flatMap((b) => {
    assert.match(b.skill, /^[a-z0-9-]+$/);
    assert.equal(b.path, "banks/" + b.skill + ".json");
    const bytes = readFileSync(resolve(root, b.path));
    assert.equal(sha(bytes), b.sha256);
    const bank = JSON.parse(bytes);
    assert.equal(bank.levels.length, b.levels);
    if (phaseOne) {
      assert.equal(bank.levels.length, scope.get(b.skill));
      assert.equal(new Set(bank.levels.map((l) => l.moduleId)).size, 6);
    }
    assert.ok(bank.levels.every((l) => l.skill === b.skill));
    return bank.levels;
  });
  const n = phaseOne ? 138 : 258;
  assert.equal(levels.length, n);
  assert.equal(new Set(levels.map((l) => l.skill)).size, phaseOne ? 6 : 10);
  assert.equal(new Set(levels.map((l) => l.moduleId)).size, phaseOne ? 36 : 60);
  const checked = planDrafts({ levels, bindings: [], bankSetSha256: digest });
  assert.equal(checked.questionCount, n * 10);
  const prompts = levels.flatMap((l) =>
    l.challenges.map((q) => q.prompt.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ")),
  );
  assert.equal(new Set(prompts).size, n * 10);
  return { levels, digest, original };
}

// Accept only an exact six-skill export or the full protected audit. Never silently
// ignore extra rows belonging to an in-scope skill or a reassigned level.
export function phaseOnePlan(root, rows) {
  const { levels, digest } = loadBank(root, true);
  assert.ok(Array.isArray(rows) && [138, 258].includes(rows.length));
  assert.equal(new Set(rows.map((r) => r.level_id)).size, rows.length);
  const ids = new Set(levels.map((l) => l.levelId));
  const bindings = rows.filter((r) => scope.has(r.skill_slug) || ids.has(r.level_id));
  assert.equal(bindings.length, 138);
  assert.equal(new Set(bindings.map((b) => b.level_version_id)).size, 138);
  assert.ok(bindings.every((b) => b.active_requirement_count === 1));
  const plan = planDrafts({ levels, bindings, bankSetSha256: digest });
  assert.equal(plan.matched, 138);
  assert.equal(plan.missing.length, 0);
  assert.ok(plan.plans.every((p) => p.certificateCutoverBlocked && p.questions.length === 10));
  return plan;
}

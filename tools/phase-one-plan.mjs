// Run in an isolated operator workspace. Only writes an aggregate to stdout.
// Usage: node tools/phase-one-plan.mjs PRIVATE_BANK_ROOT [protected-audit.json]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadBank, phaseOnePlan } from "./level-practice-scope.mjs";

const [, , root, audit] = process.argv;
assert.ok(root && process.argv.length <= 4, "Expected bank directory and optional JSON audit");
const { levels, digest, original } = loadBank(root, true);
const plan = audit ? phaseOnePlan(root, JSON.parse(readFileSync(audit, "utf8"))) : null;
const skills = [...new Set(levels.map((l) => l.skill))].map((skill) => {
  const entries = levels.filter((l) => l.skill === skill);
  return {
    skill,
    modules: new Set(entries.map((l) => l.moduleId)).size,
    levels: entries.length,
    questions: entries.length * 10,
  };
});
console.log(
  JSON.stringify({
    sourceDigest: original,
    selectionDigest: digest,
    skills,
    levels: levels.length,
    questions: levels.length * 10,
    matched: plan?.matched ?? null,
    activeCertificateBindings:
      plan?.plans.filter((l) => l.certificateCutoverBlocked).length ?? null,
    protectedBindingsChecked: Boolean(plan),
    publicationAllowed: false,
    writes: 0,
  }),
);

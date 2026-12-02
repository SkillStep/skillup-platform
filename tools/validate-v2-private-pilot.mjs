import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { validatePrivateBankRoot } from "./validate-private-assessment-bank.mjs";

const PILOTS = [
  ["digital-marketing-foundations", "campaign-metrics-budget-decisions", 1, 1],
  ["interview-workplace-communication", "evidence-based-star-answers", 0, 2],
];
const CRITERIA = ["accuracy", "reasoning", "completeness", "practical_relevance", "clarity"];
const MAX_BYTES = 1024 * 1024;

function requireValid(condition, message) {
  if (!condition) throw new Error("V2 private draft validation: " + message);
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value, min = 1, max = 10000) {
  return typeof value === "string" && value.trim().length >= min && value.length <= max;
}

function normalize(value) {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

function readProtectedFile(root, name) {
  requireValid(process.platform !== "win32", "use an owner-restricted POSIX operator environment");
  let fd;
  try {
    fd = openSync(join(root, name), constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    requireValid(
      stat.isFile() && stat.nlink === 1 && stat.size <= MAX_BYTES && (stat.mode & 0o077) === 0,
      "private file must be regular, owner-only, unlinked and at most 1 MiB",
    );
    requireValid(stat.uid === process.getuid(), "private file owner must be the operator");
    const content = readFileSync(fd);
    requireValid(content.length <= MAX_BYTES, "private file exceeds limit");
    return { bank: JSON.parse(content.toString("utf8")), digest: hash(content) };
  } catch {
    throw new Error("V2 private draft validation: inaccessible, unsafe or malformed private file");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function validateItem(item, objectives, ids, prompts) {
  requireValid(object(item), "invalid item");
  requireValid(text(item.id, 4, 128), "invalid item ID");
  requireValid(text(item.prompt, 20, 4000), "invalid scenario");
  const prompt = hash(normalize(item.prompt));
  requireValid(!ids.has(item.id) && !prompts.has(prompt), "duplicate item ID or normalized prompt");
  ids.add(item.id);
  prompts.add(prompt);
  requireValid(
    Array.isArray(item.objectiveIds) &&
      item.objectiveIds.length > 0 &&
      new Set(item.objectiveIds).size === item.objectiveIds.length &&
      item.objectiveIds.every((id) => objectives.has(id)),
    "invalid objective mapping",
  );
  requireValid(text(item.sourceReference, 5, 1000), "missing provenance");
  requireValid(
    ["beginner", "intermediate", "advanced"].includes(item.difficulty),
    "invalid difficulty",
  );
  const rule = item.privateEvaluation;
  requireValid(object(rule), "missing private evaluation");
  if (item.type === "choice") {
    requireValid(item.points === 10, "invalid choice points");
    requireValid(Array.isArray(item.options) && item.options.length === 4, "four choices required");
    requireValid(
      item.options.every((option) => object(option) && text(option.id) && text(option.label)),
      "invalid choices",
    );
    const keys = new Set(item.options.map((option) => option.id));
    const labels = new Set(item.options.map((option) => normalize(option.label)));
    requireValid(keys.size === 4 && labels.size === 4, "duplicate choice");
    const correct = rule.correctOptionKeys;
    requireValid(
      Array.isArray(correct) &&
        correct.length > 0 &&
        new Set(correct).size === correct.length &&
        correct.every((key) => keys.has(key)),
      "invalid answer-key membership",
    );
    requireValid(
      Number.isInteger(item.selectionLimit) &&
        (item.category === "multi_select"
          ? correct.length >= 2 && item.selectionLimit >= correct.length && item.selectionLimit <= 4
          : correct.length === 1 && item.selectionLimit === 1),
      "invalid selection rule",
    );
    requireValid(
      object(rule.rationales) &&
        Object.keys(rule.rationales).length === 4 &&
        [...keys].every(
          (key) => Object.hasOwn(rule.rationales, key) && text(rule.rationales[key], 10),
        ),
      "all choices need rationales",
    );
    return;
  }
  requireValid(item.points === 25, "invalid practical points");
  if (item.type === "numeric") {
    const decimal = /^-?\d{1,12}(?:\.\d{1,6})?$/;
    requireValid(
      text(item.unit, 1, 32) &&
        rule.unit === item.unit &&
        Number.isInteger(rule.places) &&
        rule.places >= 0 &&
        rule.places <= 6 &&
        typeof rule.expected === "string" &&
        typeof rule.tolerance === "string" &&
        decimal.test(rule.expected) &&
        decimal.test(rule.tolerance) &&
        !rule.tolerance.startsWith("-") &&
        [rule.expected, rule.tolerance].every(
          (value) => (value.split(".")[1] ?? "").length <= rule.places,
        ) &&
        text(rule.marking, 10),
      "invalid numeric rule",
    );
  } else if (item.type === "written") {
    requireValid(
      Number.isInteger(item.maxLength) &&
        item.maxLength >= 100 &&
        item.maxLength <= 10000 &&
        text(rule.rubricVersionId) &&
        object(rule.anchors) &&
        Object.keys(rule.anchors).length === 5 &&
        CRITERIA.every((key) => {
          const anchors = rule.anchors[key];
          return (
            Array.isArray(anchors) &&
            anchors.length === 3 &&
            anchors.every(
              (anchor, index) => text(anchor, 8) && anchor.startsWith(["0:", "3:", "5:"][index]),
            )
          );
        }) &&
        text(rule.reference, 20),
      "invalid written rubric",
    );
  } else {
    requireValid(false, "unsupported item type");
  }
}

/** Structural draft preflight only, never actual approval or import. No private text in output. */
export function loadV2PrivatePilotForImport(directory) {
  const root = validatePrivateBankRoot(directory);
  const ids = new Set();
  const prompts = new Set();
  const summaries = [];
  const drafts = [];
  for (const [course, module, numericCount, writtenCount] of PILOTS) {
    const { bank, digest } = readProtectedFile(root, module + ".draft.json");
    requireValid(
      object(bank) &&
        bank.schemaVersion === 2 &&
        bank.status === "unapproved_editorial_draft" &&
        bank.publicationAllowed === false &&
        bank.courseSlug === course &&
        bank.moduleSlug === module &&
        text(bank.version) &&
        text(bank.source, 20) &&
        text(bank.briefing, 20) &&
        text(bank.workedExample, 20),
      "invalid pilot draft header",
    );
    requireValid(
      object(bank.scoring) &&
        bank.scoring.modulePassPercent === 70 &&
        bank.scoring.maximum === 150 &&
        bank.scoring.policyStatus === "proposed",
      "invalid proposed scoring policy",
    );
    requireValid(
      Array.isArray(bank.objectives) &&
        bank.objectives.length > 0 &&
        bank.objectives.every(
          (objective) => object(objective) && text(objective.id) && text(objective.outcome),
        ),
      "missing objectives",
    );
    const objectives = new Set(bank.objectives.map((objective) => objective.id));
    requireValid(objectives.size === bank.objectives.length, "duplicate objective");
    requireValid(Array.isArray(bank.items) && bank.items.length === 12, "12 pilot items required");
    for (const item of bank.items) validateItem(item, objectives, ids, prompts);
    const choices = bank.items.filter((item) => item.type === "choice");
    const count = (key, value) => choices.filter((item) => item[key] === value).length;
    requireValid(
      choices.length === 10 &&
        count("category", "decision") === 4 &&
        count("category", "evidence") === 2 &&
        count("category", "multi_select") === 2 &&
        count("category", "diagnosis") === 2 &&
        count("difficulty", "beginner") === 2 &&
        count("difficulty", "intermediate") === 5 &&
        count("difficulty", "advanced") === 3 &&
        bank.items.filter((item) => item.type === "numeric").length === numericCount &&
        bank.items.filter((item) => item.type === "written").length === writtenCount &&
        bank.items.reduce((sum, item) => sum + item.points, 0) === 150,
      "pilot distribution mismatch",
    );
    summaries.push({ course, module, itemCount: 12, maxPoints: 150, privateFileSha256: digest });
    drafts.push({ bank, digest });
  }
  return {
    summary: {
      status: "draft_structure_only",
      publicationAllowed: false,
      items: ids.size,
      modules: summaries,
    },
    drafts,
  };
}

export function validateV2PrivatePilot(directory) {
  return loadV2PrivatePilotForImport(directory).summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = validateV2PrivatePilot(process.env.AIFS_V2_PRIVATE_PILOT_ROOT);
    console.log(JSON.stringify(result));
  } catch {
    console.error("V2 private pilot preflight failed. Inspect privately; no content was logged.");
    process.exitCode = 1;
  }
}

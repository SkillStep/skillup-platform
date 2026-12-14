import { z } from "zod";
import { ModuleAssessmentItemV2Schema } from "./module-assessment-v2.js";

// Separate expansion contract; never reinterpret an already frozen pilot or V1 item.
const id = z.string().trim().min(1).max(128);
const option = z.object({ id, label: z.string().trim().min(1).max(1000) }).strict();
const common = {
  id,
  versionId: id,
  objectiveIds: z.array(id).min(1),
  difficulty: z.enum(["beginner", "intermediate", "advanced"]),
  prompt: z.string().trim().min(20).max(4000),
  sourceReference: z.string().trim().min(1).max(1000),
  points: z.literal(10),
};
const ordering = z
  .object({ ...common, type: z.literal("ordering"), options: z.array(option).min(3).max(10) })
  .strict();
const matching = z
  .object({
    ...common,
    type: z.literal("matching"),
    left: z.array(option).min(3).max(10),
    right: z.array(option).min(3).max(10),
  })
  .strict();
export const ExpansionPublicItemSchema = z.union([
  ModuleAssessmentItemV2Schema,
  ordering,
  matching,
]);
const decimal = z.string().regex(/^-?\d{1,12}(?:\.\d{1,6})?$/);
const pair = z.object({ leftKey: id, rightKey: id }).strict();
const criterion = z
  .object({
    key: z.enum(["accuracy", "reasoning", "completeness", "practical_relevance", "clarity"]),
    anchors: z.array(z.string().trim().min(5).max(2000)).length(6),
  })
  .strict();
const evaluation = z.discriminatedUnion("type", [
  z.object({ type: z.literal("choice"), correctOptionKeys: z.array(id).min(1).max(4) }).strict(),
  z.object({ type: z.literal("ordering"), correctOrder: z.array(id).min(3).max(10) }).strict(),
  z.object({ type: z.literal("matching"), correctPairs: z.array(pair).min(3).max(10) }).strict(),
  z
    .object({
      type: z.literal("numeric"),
      expected: decimal,
      tolerance: decimal,
      places: z.number().int().min(0).max(6),
      unit: z.string().max(32),
    })
    .strict(),
  z
    .object({
      type: z.literal("written"),
      rubricVersionId: id,
      criteria: z.array(criterion).length(5),
      reference: z.string().trim().min(20).max(4000),
    })
    .strict(),
]);
const variant = z
  .object({
    item: ExpansionPublicItemSchema,
    evaluatorVersion: id,
    evaluation,
    hint: z.string().trim().min(12).max(1000).nullable(),
    explanation: z.string().trim().min(12).max(4000),
    distractorRationales: z.record(id, z.string().trim().min(8).max(2000)),
  })
  .strict();
const slot = z.object({ slotId: id, variants: z.array(variant).min(1).max(12) }).strict();
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const sameSet = (a: readonly string[], b: readonly string[]) =>
  unique(a) && unique(b) && a.length === b.length && a.every((key) => b.includes(key));
const distinctOptions = (options: readonly { id: string; label: string }[]) =>
  unique(options.map((o) => o.id)) && unique(options.map((o) => normalize(o.label)));

// A private draft contract only. Structural validity is not an editorial approval.
export const ExpansionPrivateBankSchema = z
  .object({
    schemaVersion: z.literal(3),
    policyVersion: z.literal("expansion-daily-v1"),
    courseSlug: id,
    moduleVersionId: id,
    objectiveIds: z.array(id).min(1),
    status: z.literal("unapproved_editorial_draft"),
    slots: z.array(slot).min(12).max(15),
  })
  .strict()
  .superRefine((bank, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const ids = new Set<string>();
    const versions = new Set<string>();
    const prompts = new Set<string>();
    const covered = new Set<string>();
    const categories = { decision: 0, evidence: 0, multi_select: 0, diagnosis: 0 };
    const difficulty = { beginner: 0, intermediate: 0, advanced: 0 };
    let practical = 0;
    if (!unique(bank.objectiveIds) || !unique(bank.slots.map((s) => s.slotId))) {
      fail("Duplicate objective or slot");
    }
    for (const group of bank.slots) {
      const primary = group.variants[0]?.item;
      if (!primary) continue;
      if (primary.type === "choice") {
        categories[primary.category]++;
        difficulty[primary.difficulty]++;
      }
      if (primary.type === "numeric" || primary.type === "written") practical++;
      if (primary.type === "written" ? group.variants.length !== 1 : group.variants.length < 3) {
        fail("Written slots require one variant; objective slots require three or more");
      }
      for (const v of group.variants) {
        const { item, evaluation: rule } = v;
        const prompt = normalize(item.prompt);
        if (ids.has(item.id) || versions.has(item.versionId) || prompts.has(prompt)) {
          fail("Duplicate item, version or normalized prompt");
        }
        ids.add(item.id);
        versions.add(item.versionId);
        prompts.add(prompt);
        if (
          item.type !== primary.type ||
          item.points !== primary.points ||
          item.difficulty !== primary.difficulty ||
          !sameSet(item.objectiveIds, primary.objectiveIds) ||
          item.objectiveIds.some((key) => !bank.objectiveIds.includes(key))
        ) {
          fail("Variant is not structurally equivalent to its primary slot");
        }
        for (const key of item.objectiveIds) covered.add(key);
        if (item.type !== rule.type || (item.type !== "written" && !v.hint)) {
          fail("Evaluator type or objective hint missing");
        }
        if (item.type === "choice" && rule.type === "choice") {
          const keys = item.options.map((o) => o.id);
          if (
            primary.type !== "choice" ||
            item.category !== primary.category ||
            item.selectionLimit !== primary.selectionLimit ||
            !distinctOptions(item.options) ||
            (item.category === "multi_select"
              ? item.selectionLimit < 2
              : item.selectionLimit !== 1) ||
            !unique(rule.correctOptionKeys) ||
            rule.correctOptionKeys.length !== item.selectionLimit ||
            rule.correctOptionKeys.some((key) => !keys.includes(key)) ||
            !sameSet(Object.keys(v.distractorRationales), keys)
          ) {
            fail("Invalid choice key, rationale or variant category");
          }
        } else if (item.type === "ordering" && rule.type === "ordering") {
          if (
            primary.type !== "ordering" ||
            item.options.length !== primary.options.length ||
            !distinctOptions(item.options) ||
            !sameSet(
              rule.correctOrder,
              item.options.map((o) => o.id),
            )
          ) {
            fail("Invalid ordering key");
          }
        } else if (item.type === "matching" && rule.type === "matching") {
          if (
            primary.type !== "matching" ||
            item.left.length !== primary.left.length ||
            item.right.length !== primary.right.length ||
            !distinctOptions(item.left) ||
            !distinctOptions(item.right) ||
            !sameSet(
              rule.correctPairs.map((p) => p.leftKey),
              item.left.map((o) => o.id),
            ) ||
            !sameSet(
              rule.correctPairs.map((p) => p.rightKey),
              item.right.map((o) => o.id),
            )
          ) {
            fail("Invalid one-to-one matching key");
          }
        } else if (item.type === "numeric" && rule.type === "numeric") {
          if (
            primary.type !== "numeric" ||
            item.unit !== primary.unit ||
            item.unit !== rule.unit ||
            rule.tolerance.startsWith("-") ||
            [rule.expected, rule.tolerance].some(
              (n) => (n.split(".")[1]?.length ?? 0) > rule.places,
            )
          ) {
            fail("Invalid numeric evaluator");
          }
        } else if (item.type === "written" && rule.type === "written") {
          if (
            item.rubricVersionId !== rule.rubricVersionId ||
            !unique(rule.criteria.map((c) => c.key)) ||
            v.hint !== null
          ) {
            fail("Invalid written rubric");
          }
        }
      }
    }
    if (
      categories.decision < 4 ||
      categories.evidence < 2 ||
      categories.multi_select < 2 ||
      categories.diagnosis < 2 ||
      practical < 2 ||
      bank.objectiveIds.some((key) => !covered.has(key))
    ) {
      fail("Insufficient primary assessment or objective coverage");
    }
    const choiceCount = Object.values(categories).reduce((sum, n) => sum + n, 0);
    if (
      choiceCount === 10 &&
      (difficulty.beginner !== 2 || difficulty.intermediate !== 5 || difficulty.advanced !== 3)
    ) {
      fail("Ten primary MCQs require 2/5/3 difficulty distribution");
    }
  });

export type ExpansionPrivateBank = z.infer<typeof ExpansionPrivateBankSchema>;
export type ExpansionPublicItem = z.infer<typeof ExpansionPublicItemSchema>;

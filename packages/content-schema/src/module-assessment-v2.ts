import { z } from "zod";

const StableId = z.string().min(1).max(128);
const ObjectiveIds = z.array(StableId).min(1);
const Difficulty = z.enum(["beginner", "intermediate", "advanced"]);
const common = {
  id: StableId,
  versionId: StableId,
  objectiveIds: ObjectiveIds,
  difficulty: Difficulty,
  prompt: z.string().trim().min(20).max(4000),
  sourceReference: z.string().trim().min(1).max(1000),
};

const Option = z
  .object({
    id: StableId,
    label: z.string().trim().min(1).max(1000),
  })
  .strict();

const ChoiceItem = z
  .object({
    ...common,
    type: z.literal("choice"),
    category: z.enum(["decision", "evidence", "multi_select", "diagnosis"]),
    points: z.literal(10),
    options: z.array(Option).length(4),
    selectionLimit: z.number().int().min(1).max(4),
  })
  .strict();

const NumericItem = z
  .object({
    ...common,
    type: z.literal("numeric"),
    points: z.literal(25),
    unit: z.string().trim().max(32),
  })
  .strict();

const WrittenItem = z
  .object({
    ...common,
    type: z.literal("written"),
    points: z.literal(25),
    rubricVersionId: StableId,
    maxLength: z.number().int().min(100).max(10000),
  })
  .strict();

export const ModuleAssessmentItemV2Schema = z.discriminatedUnion("type", [
  ChoiceItem,
  NumericItem,
  WrittenItem,
]);

export const ModuleAssessmentV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    assessmentVersionId: StableId,
    moduleVersionId: StableId,
    curriculumVersionId: StableId,
    policyVersionId: StableId,
    objectiveIds: ObjectiveIds,
    passPercent: z.literal(70),
    items: z.array(ModuleAssessmentItemV2Schema).min(12).max(200),
  })
  .strict()
  .superRefine((value, ctx) => {
    const objectives = new Set(value.objectiveIds);
    const ids = new Set<string>();
    const versions = new Set<string>();
    const prompts = new Set<string>();
    const categories = { decision: 0, evidence: 0, multi_select: 0, diagnosis: 0 };
    let practical = 0;
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if (objectives.size !== value.objectiveIds.length) issue("Duplicate objectives");
    for (const item of value.items) {
      const prompt = item.prompt.toLowerCase().replace(/\s+/g, " ");
      if (ids.has(item.id) || versions.has(item.versionId) || prompts.has(prompt)) {
        issue("Duplicate item ID, version or normalized prompt");
      }
      ids.add(item.id);
      versions.add(item.versionId);
      prompts.add(prompt);
      if (
        new Set(item.objectiveIds).size !== item.objectiveIds.length ||

export type ModuleAssessmentV2 = z.infer<typeof ModuleAssessmentV2Schema>;
export type ModuleAssessmentItemV2 = z.infer<typeof ModuleAssessmentItemV2Schema>;

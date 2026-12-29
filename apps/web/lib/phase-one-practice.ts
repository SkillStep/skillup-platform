// Phase 1 affects the learner journey only. Historical assessments remain available
// to the existing review and reporting services.
const phaseOneSkills = new Set([
  "ai-tools-study-work",
  "digital-marketing-foundations",
  "freelancing-foundations",
  "interview-workplace-communication",
  "practical-english-study-work",
  "prompt-engineering-generative-ai",
]);

export function isPhaseOneSkill(slug?: string) {
  return slug !== undefined && phaseOneSkills.has(slug);
}

export function showModuleAssessments(slug: string, environment?: string, enabled?: string) {
  return environment === "staging" && enabled === "true" && !isPhaseOneSkill(slug);
}

export function levelProgress(
  session: {
    skillSlug?: string | undefined;
    challengeCount?: number | undefined;
    currentChallengeOrdinal: number;
    awardedPoints: number;
    maxPoints: number;
  },
  showingFinalFeedback: boolean,
) {
  // An exhausted retry advances the sequence without adding points. Never infer
  // a total from the score or pretend an older pinned session has ten questions.
  const completed = session.currentChallengeOrdinal;
  const ordinal = Math.max(1, completed + (showingFinalFeedback ? 0 : 1));
  const count = isPhaseOneSkill(session.skillSlug) ? session.challengeCount : undefined;
  const maximum = count ?? session.maxPoints;
  const value = count ? completed : session.awardedPoints;
  return {
    label: count ? `Challenge ${Math.min(count, ordinal)} of ${count}` : `Challenge ${ordinal}`,
    description: count ? "Challenges completed in this level" : "Points earned in this level",
    maximum,
    value,
    percent: maximum > 0 ? Math.min(100, Math.round((value / maximum) * 100)) : 0,
  };
}

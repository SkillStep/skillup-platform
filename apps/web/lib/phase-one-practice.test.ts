import { describe, expect, it } from "vitest";

import { isPracticeSkill, levelProgress, showModuleAssessments } from "./phase-one-practice";

const session = {
  skillSlug: "interview-workplace-communication",
  currentChallengeOrdinal: 0,
  challengeCount: 10,
  awardedPoints: 0,
  maxPoints: 100,
};

describe("level practice learner journey", () => {
  it("removes the separate assessment for exactly the ten approved skill paths", () => {
    for (const slug of [
      "interview-workplace-communication",
      "practical-english-study-work",
      "ai-tools-study-work",
      "freelancing-foundations",
      "digital-marketing-foundations",
      "prompt-engineering-generative-ai",
      "applied-ai-workflows",
      "cybersecurity-digital-safety",
      "data-analytics-dashboards",
      "sales-client-negotiation",
    ]) {
      expect(isPracticeSkill(slug)).toBe(true);
      expect(showModuleAssessments(slug, "staging", "true")).toBe(false);
      const progress = levelProgress({ ...session, skillSlug: slug }, false);
      expect(progress.label).toBe("Challenge 1 of 10");
    }
    for (const slug of ["unknown", "sales-client-negotiation-copy"]) {
      expect(isPracticeSkill(slug)).toBe(false);
      expect(showModuleAssessments(slug, "staging", "true")).toBe(true);
      expect(showModuleAssessments(slug, "production", "true")).toBe(false);
      expect(showModuleAssessments(slug, "staging", "false")).toBe(false);
    }
  });

  it("counts finished challenges independently of awarded points", () => {
    expect(levelProgress(session, false)).toMatchObject({
      label: "Challenge 1 of 10",
      value: 0,
      percent: 0,
    });
    const missed = { ...session, currentChallengeOrdinal: 1 };
    expect(levelProgress(missed, true)).toMatchObject({ label: "Challenge 1 of 10", percent: 10 });
    expect(levelProgress(missed, false).label).toBe("Challenge 2 of 10");
    const end = { ...session, currentChallengeOrdinal: 10, awardedPoints: 90 };
    expect(levelProgress(end, true)).toMatchObject({ label: "Challenge 10 of 10", percent: 100 });
  });

  it("reports the real size of a pinned session and preserves unknown paths", () => {
    expect(levelProgress({ ...session, challengeCount: 3 }, false).label).toBe("Challenge 1 of 3");
    expect(levelProgress({ ...session, skillSlug: "unknown" }, false)).toMatchObject({
      label: "Challenge 1",
      maximum: 100,
    });
  });
});

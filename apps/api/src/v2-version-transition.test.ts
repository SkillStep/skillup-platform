import { describe, expect, it } from "vitest";

import {
  decideVersionTransition,
  describeHistoricalCredit,
  type PinnedSession,
  type VersionCandidate,
} from "./v2-version-transition.js";

const current: VersionCandidate = {
  versionId: "v2",
  canonicalLevelId: "level",
  locale: "en",
  state: "published",
  reviewedAndPublished: true,
  withdrawn: false,
};
const old: VersionCandidate = { ...current, versionId: "v1", state: "superseded" };
const session: PinnedSession = {
  userId: "learner",
  canonicalLevelId: "level",
  levelVersionId: "v1",
  locale: "en",
  state: "active",
  expiresAt: "2026-12-02T10:00:00Z",
};
const input = {
  authenticatedUserId: "learner",
  canonicalLevelId: "level",
  locale: "en" as const,
  now: new Date("2026-12-02T09:00:00Z"),
  currentAccessAllowed: true,
  selectedPublishedVersion: current,
  pinned: { session, version: old },
};

describe("V2 version transition policy", () => {
  it("resumes only the owned pinned normally superseded version", () => {
    expect(decideVersionTransition(input)).toEqual({ action: "resume", versionId: "v1" });
    expect(decideVersionTransition({ ...input, pinned: null })).toEqual({
      action: "start",
      versionId: "v2",
    });
  });

  it("rejects expired or unauthorized access without grandfathering entitlement", () => {
    expect(decideVersionTransition({ ...input, currentAccessAllowed: false })).toEqual({
      action: "deny",
      reason: "access",
    });
    expect(decideVersionTransition({ ...input, now: new Date(session.expiresAt) })).toEqual({
      action: "deny",
      reason: "session",
    });
    expect(
      decideVersionTransition({
        ...input,
        pinned: { session: { ...session, expiresAt: "bad" }, version: old },
      }),
    ).toEqual({ action: "deny", reason: "session" });
  });

  it("denies another owner and mismatched versions", () => {
    expect(decideVersionTransition({ ...input, authenticatedUserId: "other" })).toEqual({
      action: "deny",
      reason: "ownership",
    });
    expect(decideVersionTransition({ ...input, pinned: { session, version: current } })).toEqual({
      action: "deny",
      reason: "version",
    });
  });

  it("never starts a new session on superseded or withdrawn content", () => {
    expect(
      decideVersionTransition({ ...input, pinned: null, selectedPublishedVersion: old }),
    ).toEqual({ action: "deny", reason: "version" });
    expect(
      decideVersionTransition({
        ...input,
        pinned: { session, version: { ...old, withdrawn: true } },
      }),
    ).toEqual({ action: "deny", reason: "withdrawn" });
  });

  it("rejects archived, draft and never-published content for resume", () => {
    for (const version of [
      { ...old, state: "archived" as const },
      { ...old, state: "draft" as const },
      { ...old, reviewedAndPublished: false },
      { ...old, locale: "ur" as const },
    ]) {
      expect(decideVersionTransition({ ...input, pinned: { session, version } })).toEqual({
        action: "deny",
        reason: "version",
      });
    }
  });

  it("does not turn prior learning into new mastery, XP or certificate issuance", () => {
    expect(
      describeHistoricalCredit({
        oldVersionId: "v1",
        newVersionId: "v2",
        completed: true,
        equivalentMappingApproved: true,
      }),
    ).toEqual({
      historicalCompletion: true,
      displayEquivalentPriorLearning: true,
      newCompletionAuthorized: false,
      newRewardAuthorized: false,
      newCertificateAuthorized: false,
    });
  });
});

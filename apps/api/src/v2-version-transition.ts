/** Pure V2 transition policy. Not registered as a live route.
 * Inputs must come from authenticated server-side ownership, entitlement,
 * immutable publication/withdrawal evidence and session queries, never client flags.
 */
type PublicationState =
  | "draft"
  | "in_review"
  | "approved"
  | "scheduled"
  | "published"
  | "superseded"
  | "archived"
  | "rejected";

export type VersionCandidate = Readonly<{
  versionId: string;
  canonicalLevelId: string;
  locale: "en" | "ur";
  state: PublicationState;
  reviewedAndPublished: boolean;
  withdrawn: boolean;
}>;

export type PinnedSession = Readonly<{
  userId: string;
  canonicalLevelId: string;
  levelVersionId: string;
  locale: "en" | "ur";
  state: "active" | "completed" | "abandoned" | "expired";
  expiresAt: string;
}>;

export type TransitionDecision =
  | { action: "resume"; versionId: string }
  | { action: "start"; versionId: string }
  | { action: "deny"; reason: "access" | "ownership" | "version" | "session" | "withdrawn" };

export function decideVersionTransition(
  input: Readonly<{
    authenticatedUserId: string;
    canonicalLevelId: string;
    locale: "en" | "ur";
    now: Date;
    currentAccessAllowed: boolean;
    selectedPublishedVersion: VersionCandidate | null;
    pinned: Readonly<{ session: PinnedSession; version: VersionCandidate }> | null;
  }>,
): TransitionDecision {
  if (!input.currentAccessAllowed) return { action: "deny", reason: "access" };
  const valid = (version: VersionCandidate) =>
    version.canonicalLevelId === input.canonicalLevelId &&
    version.locale === input.locale &&
    version.reviewedAndPublished &&
    !version.withdrawn;
  if (input.pinned) {
    const { session, version } = input.pinned;
    if (session.userId !== input.authenticatedUserId) {
      return { action: "deny", reason: "ownership" };
    }
    if (
      session.canonicalLevelId !== input.canonicalLevelId ||
      session.levelVersionId !== version.versionId ||
      session.locale !== input.locale
    ) {
      return { action: "deny", reason: "version" };
    }
    if (version.withdrawn) return { action: "deny", reason: "withdrawn" };
    const expiry = Date.parse(session.expiresAt);
    if (
      session.state !== "active" ||
      !Number.isFinite(expiry) ||
      !Number.isFinite(input.now.getTime()) ||
      expiry <= input.now.getTime()
    ) {
      return { action: "deny", reason: "session" };
    }
    if (!valid(version) || !["published", "superseded"].includes(version.state)) {
      return { action: "deny", reason: "version" };
    }
    return { action: "resume", versionId: session.levelVersionId };
  }
  const selected = input.selectedPublishedVersion;
  if (!selected || !valid(selected) || selected.state !== "published") {
    return { action: "deny", reason: "version" };
  }
  return { action: "start", versionId: selected.versionId };
}

/** Historical mastery is display evidence only, never new completion, reward or award evidence.
 * An independently approved mapping may show equivalent prior learning, but cannot create
 * a new completion or certificate by itself. No V1 data mutations occur here.
 */
export function describeHistoricalCredit(
  input: Readonly<{
    oldVersionId: string;
    newVersionId: string;
    completed: boolean;
    equivalentMappingApproved: boolean;
  }>,
) {
  return {
    historicalCompletion: input.completed,
    displayEquivalentPriorLearning:
      input.completed &&
      input.oldVersionId !== input.newVersionId &&
      input.equivalentMappingApproved,
    newCompletionAuthorized: false,
    newRewardAuthorized: false,
    newCertificateAuthorized: false,
  } as const;
}

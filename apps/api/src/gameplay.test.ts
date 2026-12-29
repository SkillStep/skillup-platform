import type { DatabaseClient } from "@skillup/database";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildApi } from "./app.js";
import type { AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import {
  createGameplayService as createRealGameplayService,
  type GameplayService,
  type GameplaySessionView,
} from "./gameplay.js";

const applications: ReturnType<typeof buildApi>[] = [];

const testConfig: ApiConfig = {
  APP_ENV: "test",
  API_HOST: "127.0.0.1",
  API_PORT: 3001,
  PUBLIC_APP_URL: "https://skillup.example",
  DATABASE_URL: "postgresql://skillup_test:test-only@127.0.0.1:5432/skillup_test",
  DATABASE_MAX_CONNECTIONS: 2,
  SESSION_COOKIE_NAME: "skillup_session",
  SESSION_SECRET: "test-only-session-secret-at-least-32-bytes",
  SESSION_IDLE_MINUTES: 60,
  SESSION_ABSOLUTE_HOURS: 168,
  AUTH_CHALLENGE_MINUTES: 10,
  EMAIL_PROVIDER: "disabled",
  SMTP_PORT: 587,
  SMTP_SECURE: false,
  SMTP_REQUIRE_TLS: true,
  FEATURE_PREMIUM_ENABLED: false,
  FEATURE_JAZZCASH_ENABLED: false,
  JAZZCASH_MODE: "disabled",
  JAZZCASH_VERSION: "1.1",
  JAZZCASH_TXN_TYPE: "MWALLET",
  JAZZCASH_BANK_ID: "TBANK",
  JAZZCASH_PRODUCT_ID: "RETL",
  JAZZCASH_CHECKOUT_MINUTES: 15,
  RELEASE_SHA: "test-sha",
  LOG_LEVEL: "silent",
};

const learner = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "learner@example.com",
  phone: null,
  profile: {
    displayName: "Areeba",
    locale: "en" as const,
    ageBand: "18_24" as const,
    avatarKey: null,
    learningGoal: "Prepare for my first job interview",
    onboardingStatus: "completed" as const,
  },
};

const levelId = "22222222-2222-4222-8222-222222222222";
const levelVersionId = "33333333-3333-4333-8333-333333333333";
const gameplaySessionId = "44444444-4444-4444-8444-444444444444";
const challengeId = "55555555-5555-4555-8555-555555555555";
const challengeVersionId = "66666666-6666-4666-8666-666666666666";
const idempotencyKey = "77777777-7777-4777-8777-777777777777";

const sessionView: GameplaySessionView = {
  id: gameplaySessionId,
  levelId,
  levelVersionId,
  state: "active",
  currentChallengeOrdinal: 0,
  awardedPoints: 0,
  maxPoints: 20,
  attemptsUsed: 0,
  maxAttempts: 2,
  startedAt: "2026-07-30T12:00:00.000Z",
  expiresAt: "2026-07-31T12:00:00.000Z",
  lessonMaterial: {
    title: "Evidence lesson",
    instructions: "Compare the evidence with an observable outcome.",
  },
  practiceHint: "Look for a specific observable action.",
  currentChallenge: {
    id: challengeId,
    versionId: challengeVersionId,
    contentVersion: 1,
    locale: "en",
    slug: "choose-strongest-evidence",
    type: "multiple_choice",
    prompt: "Which response gives the strongest evidence that a work process improved?",
    instruction: "Choose one answer.",
    points: 10,
    selectionLimit: 1,
    options: [
      { key: "claim", label: "I work hard and always improve things." },
      {
        key: "evidence",
        label: "I created a template that reduced weekly preparation time.",
      },
    ],
  },
};

function createAuthService(): AuthService {
  return {
    startSignIn: vi.fn(async ({ identity }) => ({
      challengeId: "77777777-7777-4777-8777-777777777777",
      expiresAt: new Date("2026-07-30T12:10:00.000Z"),
      channel: identity.includes("@") ? ("email" as const) : ("phone" as const),
      maskedDestination: identity.includes("@") ? "l***@example.com" : "0300 *** 4567",
    })),
    verifySignIn: vi.fn(async () => {
      throw new Error("Not used by this test.");
    }),
    listIdentities: vi.fn(async () => []),
    startIdentityLink: vi.fn(async () => {
      throw new Error("Not used by this test.");
    }),
    verifyIdentityLink: vi.fn(async () => []),
    removeIdentity: vi.fn(async () => []),
    startEmailSignIn: vi.fn(async () => ({
      challengeId: "88888888-8888-4888-8888-888888888888",
      expiresAt: new Date("2026-07-30T12:10:00.000Z"),
    })),
    verifyEmailSignIn: vi.fn(async () => ({
      sessionToken: "browser-session-token",
      sessionExpiresAt: new Date("2026-08-06T12:00:00.000Z"),
      learner,
    })),
    resolveSession: vi.fn(async (token) => (token === "browser-session-token" ? learner : null)),
    resolveOrCreatePhoneLearnerForCheckout: vi.fn(async () => ({ userId: learner.id })),
    signInAdminPassword: vi.fn(async () => {
      throw new Error("not implemented in test mock");
    }),
    signInLearnerPassword: vi.fn(async () => {
      throw new Error("not implemented in test mock");
    }),
    registerLearnerPassword: vi.fn(async () => {
      throw new Error("not implemented in test mock");
    }),
    mergePhoneCheckoutAccountIfNeeded: vi.fn(async () => ({ merged: false })),
    revokeSession: vi.fn(async () => undefined),
    updateProfile: vi.fn(async () => learner),
  };
}

function createGameplayService(): GameplayService {
  return {
    startLevel: vi.fn(async () => sessionView),
    getSession: vi.fn(async () => sessionView),
    submit: vi.fn(async () => ({
      result: {
        challengeId,
        challengeVersionId,
        status: "correct" as const,
        awardedPoints: 10,
        maxPoints: 10,
        explanation: "Specific actions and results provide stronger evidence than broad claims.",
        retryAllowed: false,
        attemptNumber: 1,
        evaluatedAt: "2026-07-30T12:01:00.000Z",
      },
      session: {
        ...sessionView,
        currentChallengeOrdinal: 1,
        awardedPoints: 10,
        currentChallenge: null,
      },
    })),
  };
}

function createTestApi(
  authService: AuthService = createAuthService(),
  gameplayService: GameplayService = createGameplayService(),
) {
  const app = buildApi({
    config: testConfig,
    now: () => new Date("2026-07-30T12:00:00.000Z"),
    authService,
    gameplayService,
  });
  applications.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(applications.splice(0).map((app) => app.close()));
});

describe("server-authoritative gameplay routes", () => {
  it("rejects unauthenticated level-session creation", async () => {
    const gameplayService = createGameplayService();
    const response = await createTestApi(createAuthService(), gameplayService).inject({
      method: "POST",
      url: `/v1/gameplay/levels/${levelId}/sessions`,
      headers: { origin: "https://skillup.example" },
      payload: { locale: "en" },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: "request_error" });
    expect(gameplayService.startLevel).not.toHaveBeenCalled();
  });

  it("starts a version-pinned session for the authenticated learner", async () => {
    const gameplayService = createGameplayService();
    const response = await createTestApi(createAuthService(), gameplayService).inject({
      method: "POST",
      url: `/v1/gameplay/levels/${levelId}/sessions`,
      headers: {
        origin: "https://skillup.example",
        cookie: "skillup_session=browser-session-token",
      },
      payload: { locale: "en", levelVersionId },
    });

    expect(response.statusCode).toBe(201);
    expect(gameplayService.startLevel).toHaveBeenCalledWith(learner.id, levelId, {
      locale: "en",
      levelVersionId,
    });
    expect(response.json()).toMatchObject({
      id: gameplaySessionId,
      levelVersionId,
      lessonMaterial: sessionView.lessonMaterial,
      practiceHint: sessionView.practiceHint,
      currentChallenge: { id: challengeId, versionId: challengeVersionId },
    });
  });

  it("rejects state changes from an untrusted origin", async () => {
    const gameplayService = createGameplayService();
    const response = await createTestApi(createAuthService(), gameplayService).inject({
      method: "POST",
      url: `/v1/gameplay/levels/${levelId}/sessions`,
      headers: {
        origin: "https://attacker.example",
        cookie: "skillup_session=browser-session-token",
      },
      payload: { locale: "en" },
    });

    expect(response.statusCode).toBe(403);
    expect(gameplayService.startLevel).not.toHaveBeenCalled();
  });

  it("restores the exact current challenge after refresh", async () => {
    const gameplayService = createGameplayService();
    const response = await createTestApi(createAuthService(), gameplayService).inject({
      method: "GET",
      url: `/v1/gameplay/sessions/${gameplaySessionId}`,
      headers: { cookie: "skillup_session=browser-session-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(gameplayService.getSession).toHaveBeenCalledWith(learner.id, gameplaySessionId);
    expect(response.json()).toMatchObject({
      currentChallengeOrdinal: 0,
      attemptsUsed: 0,
      currentChallenge: { versionId: challengeVersionId },
    });
  });

  it("submits only the authenticated learner and exact content version", async () => {
    const gameplayService = createGameplayService();
    const response = await createTestApi(createAuthService(), gameplayService).inject({
      method: "POST",
      url: `/v1/gameplay/sessions/${gameplaySessionId}/submissions`,
      headers: {
        origin: "https://skillup.example",
        cookie: "skillup_session=browser-session-token",
      },
      payload: {
        challengeId,
        challengeVersionId,
        idempotencyKey,
        response: { type: "multiple_choice", selectedOptionKeys: ["evidence"] },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(gameplayService.submit).toHaveBeenCalledWith(learner.id, {
      sessionId: gameplaySessionId,
      challengeId,
      challengeVersionId,
      idempotencyKey,
      response: { type: "multiple_choice", selectedOptionKeys: ["evidence"] },
    });
    expect(response.json()).toMatchObject({
      result: { status: "correct", awardedPoints: 10, retryAllowed: false },
    });
  });

  it("never returns protected answer or evaluator fields", async () => {
    const response = await createTestApi().inject({
      method: "GET",
      url: `/v1/gameplay/sessions/${gameplaySessionId}`,
      headers: { cookie: "skillup_session=browser-session-token" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain("privateEvaluation");
    expect(response.body).not.toContain("correctOptionKeys");
    expect(response.body).not.toContain("correctOrder");
    expect(response.body).not.toContain("rubric");
  });
});

describe("published version-pinned teaching material", () => {
  function fixture(published: boolean, hint: unknown, mixedPractice = false, start = false) {
    const query = vi.fn(async (sql: string, args?: unknown[]) => {
      if (sql.includes("select lv.level_id, lv.id as level_version_id")) {
        return {
          rows: [{ level_id: levelId, level_version_id: "99999999-9999-4999-8999-999999999999" }],
        };
      }
      if (sql.includes("from level_play_sessions")) {
        if (start) {
          expect(args).toEqual([learner.id, levelId, "en", null]);
          expect(sql).toContain("lv.locale = $3");
        } else {
          expect(args).toEqual([gameplaySessionId, learner.id]);
        }
        return {
          rows: [
            {
              id: gameplaySessionId,
              user_id: learner.id,
              level_id: levelId,
              level_version_id: levelVersionId,
              state: "active",
              current_challenge_ordinal: 0,
              awarded_points: 0,
              max_points: 10,
              started_at: new Date("2026-07-30T12:00:00Z"),
              expires_at: new Date("2026-07-31T12:00:00Z"),
            },
          ],
        };
      }
      if (sql.includes("select lv.title, lv.instructions")) {
        expect(args).toEqual([levelVersionId, levelId, gameplaySessionId]);
        expect(sql).toContain("from level_session_challenges where session_id = $3");
        expect(sql).toContain("lv.state = 'published'");
        expect(sql).toContain("lsv.state = 'published'");
        expect(sql).toContain("mv.state = 'published'");
        return {
          rows: published
            ? [
                {
                  ...sessionView.lessonMaterial,
                  skill_slug: "ai-tools-study-work",
                  challenge_count: 1,
                },
              ]
            : [],
        };
      }
      if (sql.includes("from level_session_challenges")) {
        return {
          rows: [
            {
              ordinal: 0,
              challenge_id: challengeId,
              challenge_version_id: challengeVersionId,
              max_attempts: 2,
              max_points: 10,
            },
          ],
        };
      }
      if (sql.includes("from challenge_versions cv")) {
        return {
          rows: [
            {
              challenge_id: challengeId,
              challenge_version_id: challengeVersionId,
              slug: "choose-evidence",
              version: 1,
              locale: "en",
              type: "multiple_choice",
              prompt: "Which response is supported by relevant evidence?",
              instruction: "Choose one answer.",
              explanation: "Only after submission should the explanation be shown.",
              public_payload: {
                selectionLimit: 1,
                practiceHint: hint,
                correctOptionKeys: ["a"],
                ...(mixedPractice ? { practicePolicy: "level_practice_v1" } : {}),
              },
              private_evaluation: {
                correctOptionKeys: ["a"],
                confidential: "not-returned",
                ...(mixedPractice ? { policy: "level_practice_v1", type: "multiple_choice" } : {}),
              },
              points: 10,
            },
          ],
        };
      }
      if (sql.includes("from challenge_answer_options")) {
        return {
          rows: [
            { option_key: "a", label: "A checked example", accessible_label: null },
            { option_key: "b", label: "An unsupported claim", accessible_label: null },
            ...(mixedPractice
              ? ["c", "d", "e"].map((option_key) => ({
                  option_key,
                  label: `Synthetic option ${option_key}`,
                  accessible_label: null,
                }))
              : []),
          ],
        };
      }
      if (sql.includes("from challenge_attempts")) return { rows: [{ attempts: 0 }] };
      return { rows: [] };
    });
    const pool = {
      connect: async () => ({ query, release: () => undefined }),
    } as unknown as DatabaseClient["pool"];
    return createRealGameplayService({ pool, now: () => new Date("2026-07-30T12:00:00Z") });
  }

  it("returns only the published lesson and explicit formative hint, never evaluation fields", async () => {
    const result = await fixture(true, "Look for the checked example.").getSession(
      learner.id,
      gameplaySessionId,
    );
    expect(result.lessonMaterial).toEqual(sessionView.lessonMaterial);
    expect(result.skillSlug).toBe("ai-tools-study-work");
    expect(result.challengeCount).toBe(1);
    expect(result.practiceHint).toBe("Look for the checked example.");
    expect(JSON.stringify(result)).not.toContain("correctOptionKeys");
    expect(JSON.stringify(result)).not.toContain("not-returned");
    expect(JSON.stringify(result)).not.toContain("Only after submission");
  });

  it("does not expose draft or unavailable lesson instructions or a hint", async () => {
    const result = await fixture(false, "A draft hint is not released.").getSession(
      learner.id,
      gameplaySessionId,
    );
    expect(result.lessonMaterial).toBeNull();
    expect(result.practiceHint).toBeNull();
  });

  it("shuffles opt-in practice on the API without leaking keys, and repeats on resume", async () => {
    const service = fixture(true, null, true);
    const a = await service.getSession(learner.id, gameplaySessionId);
    const b = await service.getSession(learner.id, gameplaySessionId);
    expect(a.currentChallenge).toEqual(b.currentChallenge);
    if (a.currentChallenge?.type !== "multiple_choice") throw new Error("missing fixture");
    expect(a.currentChallenge.options.map((option) => option.key).sort()).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
    expect(JSON.stringify(a)).not.toContain("correctOptionKeys");
    expect(JSON.stringify(a)).not.toContain("not-returned");
    expect(JSON.stringify(a)).not.toContain("level_practice_v1");
  });

  it("resumes an old active published version when a new level version exists", async () => {
    const service = fixture(true, null, true, true);
    const result = await service.startLevel(learner.id, levelId, { locale: "en" });
    expect(result.id).toBe(gameplaySessionId);
    expect(result.levelVersionId).toBe(levelVersionId);
    expect(result.currentChallenge?.versionId).toBe(challengeVersionId);
  });

  it("ignores malformed hints rather than forwarding arbitrary payloads", async () => {
    const result = await fixture(true, { evaluation: "secret" }).getSession(
      learner.id,
      gameplaySessionId,
    );
    expect(result.lessonMaterial).toEqual(sessionView.lessonMaterial);
    expect(result.practiceHint).toBeNull();
  });
});

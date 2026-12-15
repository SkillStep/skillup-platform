export const reviewCriteria = [
  "accuracy",
  "reasoning",
  "completeness",
  "practical_relevance",
  "clarity",
] as const;
export type ReviewCriterion = (typeof reviewCriteria)[number];
export type ReviewScores = Record<ReviewCriterion, number>;
type ReviewMode = "advisory_review" | "manual_fallback";
export type ReviewJob = {
  attemptId: string;
  evaluatorVersion: string;
  reviewMode: ReviewMode;
};
export type ReviewDetail = ReviewJob & {
  prompt: string;
  response: string;
  anchors: Record<ReviewCriterion, string[]>;
  reference: string;
};
type Data = Record<string, unknown>;

function invalid(): never {
  throw new Error("Invalid review response.");
}

function fields(value: unknown, keys: readonly string[]): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const result = value as Data;
  if (
    Object.keys(result).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(result, key))
  ) {
    return invalid();
  }
  return result;
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) return invalid();
  return value;
}

function id(value: unknown): string {
  const result = text(value, 36);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result)) {
    return invalid();
  }
  return result;
}

const jobKeys = ["attemptId", "evaluatorVersion", "reviewMode"];

function job(data: Data): ReviewJob {
  const mode = data["reviewMode"];
  if (mode !== "advisory_review" && mode !== "manual_fallback") return invalid();
  return {
    attemptId: id(data["attemptId"]),
    evaluatorVersion: text(data["evaluatorVersion"], 128),
    reviewMode: mode,
  };
}

export function reviewTotal(scores: Partial<ReviewScores>): number | null {
  if (Object.keys(scores).length !== reviewCriteria.length) return null;
  let total = 0;
  for (const key of reviewCriteria) {
    const score = scores[key];
    if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 5) {
      return null;
    }
    total += score;
  }
  return total;
}

export function parseReviewDetail(raw: unknown, anchorCount = 3): ReviewDetail {
  const data = fields(raw, [...jobKeys, "prompt", "response", "anchors", "reference"]);
  const source = fields(data["anchors"], reviewCriteria);
  const anchors = Object.fromEntries(
    reviewCriteria.map((key) => {
      const values = source[key];
      if (!Array.isArray(values) || values.length !== anchorCount) return invalid();
      return [key, values.map((value) => text(value, 10000))];
    }),
  ) as ReviewDetail["anchors"];
  return {
    ...job(data),
    prompt: text(data["prompt"], 4000),
    response: text(data["response"], 10000),
    anchors,
    reference: text(data["reference"], 10000),
  };
}

export class ReviewRequestError extends Error {
  constructor(readonly status: number) {
    super("Review request unavailable.");
  }
}

/** Same-origin, memory-only reviewer transport. Never persist response or rubric. */
export function createReviewTransport(fetcher: typeof fetch = fetch, expansion = false) {
  const base = expansion
    ? "/api/v1/assessments/expansion/reviews"
    : "/api/v1/assessments/v2/reviews";
  async function request(path: string, body?: unknown): Promise<unknown> {
    const init: RequestInit = {
      method: body === undefined ? "GET" : "POST",
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
    };
    if (body !== undefined) {
      init.headers = { "content-type": "application/json" };
      init.body = JSON.stringify(body);
    }
    const result = await fetcher(base + path, init);
    if (!result.ok) throw new ReviewRequestError(result.status);
    return result.json();
  }
  return {
    async list(): Promise<ReviewJob[]> {
      const raw = await request("");
      if (!Array.isArray(raw) || raw.length > 50) return invalid();
      const jobs = raw.map((entry) => job(fields(entry, jobKeys)));
      if (new Set(jobs.map((entry) => entry.attemptId)).size !== jobs.length) return invalid();
      return jobs;
    },
    async read(attemptId: string): Promise<ReviewDetail> {
      const detail = parseReviewDetail(await request(`/${id(attemptId)}`), expansion ? 6 : 3);
      if (detail.attemptId !== attemptId) return invalid();
      return detail;
    },
    async settle(detail: ReviewJob, scores: ReviewScores): Promise<number> {
      const total = reviewTotal(scores);
      if (total === null) return invalid();
      const result = fields(
        await request(`/${id(detail.attemptId)}/${expansion ? "settle" : "settlement"}`, {
          evaluatorVersion: text(detail.evaluatorVersion, 128),
          criteria: scores,
        }),
        ["attemptId", "awardedPoints", "maxPoints", "status"],
      );
      if (
        result["attemptId"] !== detail.attemptId ||
        result["awardedPoints"] !== total ||
        result["maxPoints"] !== 25 ||
        result["status"] !== "settled"
      ) {
        return invalid();
      }
      return total;
    },
  };
}

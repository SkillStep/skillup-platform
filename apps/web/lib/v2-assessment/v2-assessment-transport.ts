import type { AssessmentAnswer, AssessmentItem, AssessmentSession } from "./v2-assessment-model";

type Data = Record<string, unknown>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(): never {
  throw new Error("Invalid assessment response.");
}

function object(value: unknown, keys: readonly string[]): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const data = value as Data;
  if (Object.keys(data).length !== keys.length || keys.some((key) => !Object.hasOwn(data, key))) {
    return invalid();
  }
  return data;
}

function text(value: unknown, max: number, min = 1): string {
  if (typeof value !== "string" || value.length < min || value.length > max) return invalid();
  return value;
}

function id(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) return invalid();
  return value;
}

function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    return invalid();
  }
  return value;
}

function flag(value: unknown): boolean {
  if (typeof value !== "boolean") return invalid();
  return value;
}

function item(value: unknown): AssessmentItem {
  const type = (value as Data | null)?.["type"];
  const common = [
    "itemId",
    "ordinal",
    "prompt",
    "points",
    "attemptsUsed",
    "bestPoints",
    "pending",
    "type",
  ];
  const extra =
    type === "choice"
      ? ["options", "selectionLimit"]
      : type === "numeric"
        ? ["unit"]
        : type === "written"
          ? ["maxLength"]
          : invalid();
  const data = object(value, [...common, ...extra]);
  const points = integer(data["points"], 10, 25);
  if (points !== (type === "choice" ? 10 : 25)) return invalid();
  const base = {
    itemId: id(data["itemId"]),
    ordinal: integer(data["ordinal"], 0, 199),
    prompt: text(data["prompt"], 20000),
    points,
    attemptsUsed: integer(data["attemptsUsed"], 0, 20),
    bestPoints: data["bestPoints"] === null ? null : integer(data["bestPoints"], 0, points),
    pending: flag(data["pending"]),
  };
  if (base.attemptsUsed === 0 && (base.pending || base.bestPoints !== null)) return invalid();
  if (type === "choice") {
    const options = data["options"];
    if (!Array.isArray(options) || options.length !== 4) return invalid();
    const parsed = options.map((option) => {
      const fields = object(option, ["id", "label"]);
      return { id: text(fields["id"], 128), label: text(fields["label"], 10000) };
    });
    if (new Set(parsed.map((option) => option.id)).size !== 4) return invalid();
    return {
      ...base,
      type,
      options: parsed,
      selectionLimit: integer(data["selectionLimit"], 1, 4),
    };
  }
  if (type === "numeric") return { ...base, type, unit: text(data["unit"], 32, 0) };
  if (type === "written") {
    return { ...base, type, maxLength: integer(data["maxLength"], 100, 10000) };
  }
  return invalid();
}

export function parseAssessmentSession(raw: unknown): AssessmentSession {
  const data = object(raw, [
    "sessionId",
    "assessmentVersionId",
    "expiresAt",
    "maximum",
    "earned",
    "complete",
    "passed",
    "pendingAttempts",
    "items",
  ]);
  const rawItems = data["items"];
  if (!Array.isArray(rawItems) || rawItems.length < 12 || rawItems.length > 200) return invalid();
  const items = rawItems.map(item);
  const expiresAt = text(data["expiresAt"], 40);
  if (!Number.isFinite(Date.parse(expiresAt))) return invalid();
  const maximum = integer(data["maximum"], 150, 5000);
  const earned = integer(data["earned"], 0, maximum);
  const pendingAttempts = integer(data["pendingAttempts"], 0, 4000);
  const complete = flag(data["complete"]);
  const passed = data["passed"] === null ? null : flag(data["passed"]);
  if (
    new Set(items.map((entry) => entry.itemId)).size !== items.length ||
    items.some((entry, index) => entry.ordinal !== index) ||
    items.reduce((sum, entry) => sum + entry.points, 0) !== maximum ||
    items.reduce((sum, entry) => sum + (entry.bestPoints ?? 0), 0) !== earned ||
    items.filter((entry) => entry.pending).length !== pendingAttempts ||
    complete !== (pendingAttempts === 0 && items.every((entry) => entry.bestPoints !== null)) ||
    passed !== (complete ? earned * 100 >= maximum * 70 : null)
  ) {
    return invalid();
  }
  return {
    sessionId: id(data["sessionId"]),
    assessmentVersionId: id(data["assessmentVersionId"]),
    expiresAt,
    maximum,
    earned,
    complete,
    passed,
    pendingAttempts,
    items,
  };
}

function validateReceipt(raw: unknown): void {
  const data = object(raw, ["attemptId", "status", "awardedPoints", "maxPoints"]);
  id(data["attemptId"]);
  const max = integer(data["maxPoints"], 10, 25);
  if (max !== 10 && max !== 25) return invalid();
  if (data["status"] === "pending" && data["awardedPoints"] === null) return;
  if (data["status"] !== "settled") return invalid();
  integer(data["awardedPoints"], 0, max);
}

export class AssessmentRequestError extends Error {
  constructor(readonly status: number) {
    super("Assessment request could not be completed.");
  }
}

/** Same-origin, authenticated candidate transport. No browser storage of answers. */
export function createAssessmentTransport(fetcher: typeof fetch = fetch) {
  const base = "/api/v1/assessments/v2";
  async function request(path: string, body?: unknown): Promise<unknown> {
    const init: RequestInit = {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
    };
    if (body !== undefined) {
      init.headers = { "content-type": "application/json" };
      init.body = JSON.stringify(body);
    }
    const response = await fetcher(base + path, init);
    if (!response.ok) throw new AssessmentRequestError(response.status);
    return response.json();
  }
  async function read(sessionId: string) {
    const session = parseAssessmentSession(await request(`/sessions/${id(sessionId)}`));
    if (session.sessionId !== sessionId) return invalid();
    return session;
  }
  return {
    async start(moduleId: string, locale: "en" | "ur") {
      if (locale !== "en" && locale !== "ur") return invalid();
      return parseAssessmentSession(await request(`/modules/${id(moduleId)}/sessions`, { locale }));
    },
    read,
    async submitAndRefresh(
      sessionId: string,
      itemId: string,
      idempotencyKey: string,
      response: AssessmentAnswer,
    ) {
      validateReceipt(
        await request(`/sessions/${id(sessionId)}/submissions`, {
          itemId: id(itemId),
          idempotencyKey: id(idempotencyKey),
          response,
        }),
      );
      return read(sessionId);
    },
  };
}

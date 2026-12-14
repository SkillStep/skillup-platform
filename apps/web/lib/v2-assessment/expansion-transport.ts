type Option = { id: string; label: string };
type Definition =
  | { type: "choice"; prompt: string; options: Option[]; selectionLimit: number }
  | { type: "ordering"; prompt: string; options: Option[] }
  | { type: "matching"; prompt: string; left: Option[]; right: Option[] }
  | { type: "numeric"; prompt: string; unit: string }
  | { type: "written"; prompt: string; maxLength: number };
type Score = {
  earned: number;
  maximum: number;
  complete: boolean;
  scoreOutOf100: number;
  passed: boolean | null;
};
type State = "active" | "locked" | "passed" | "superseded";
export type ExpansionRun = {
  runId: string;
  state: State;
  unlockAt: string | null;
  score: Score;
  next: {
    slotId: string;
    variantId: string;
    definition: Definition;
    attemptsRemaining: number;
    hint: string | null;
  } | null;
};
export type CourseProjection = {
  modules: {
    moduleId: string;
    state: State | "not_started";
    score: Score | null;
    unlockAt: string | null;
  }[];
  courseResult: { score: number | null; passed: boolean | null };
};
export type ExpansionAnswer =
  | { type: "choice"; selected: string[] }
  | { type: "ordering"; ordered: string[] }
  | { type: "matching"; matches: { leftKey: string; rightKey: string }[] }
  | { type: "numeric"; value: string; unit: string }
  | { type: "written"; value: string };

type Data = Record<string, unknown>;
const fail = (): never => {
  throw new Error("Invalid assessment response.");
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function data(raw: unknown): Data {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail();
  return raw as Data;
}
function text(raw: unknown, max = 4000): string {
  return typeof raw === "string" && raw.length <= max ? raw : fail();
}
function id(raw: unknown) {
  const value = text(raw, 36);
  return uuid.test(value) ? value : fail();
}
function num(raw: unknown, min: number, max: number) {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= min && raw <= max ? raw : fail();
}
function flag(raw: unknown) {
  return typeof raw === "boolean" ? raw : fail();
}
function timestamp(raw: unknown) {
  if (raw === null) return null;
  const value = text(raw, 50);
  return Number.isFinite(Date.parse(value)) ? value : fail();
}
function options(raw: unknown): Option[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 10) return fail();
  const result = raw.map((entry) => {
    const value = data(entry);
    return { id: text(value["id"], 128), label: text(value["label"]) };
  });
  if (new Set(result.map((o) => o.id)).size !== result.length) return fail();
  return result;
}
function definition(raw: unknown): Definition {
  const value = data(raw);
  const prompt = text(value["prompt"]);
  switch (value["type"]) {
    case "choice":
      return {
        type: "choice",
        prompt,
        options: options(value["options"]),
        selectionLimit: num(value["selectionLimit"], 1, 4),
      };
    case "ordering":
      return { type: "ordering", prompt, options: options(value["options"]) };
    case "matching":
      return {
        type: "matching",
        prompt,
        left: options(value["left"]),
        right: options(value["right"]),
      };
    case "numeric":
      return { type: "numeric", prompt, unit: text(value["unit"], 32) };
    case "written":
      return { type: "written", prompt, maxLength: num(value["maxLength"], 100, 10000) };
    default:
      return fail();
  }
}
function score(raw: unknown): Score {
  const v = data(raw);
  const maximum = num(v["maximum"], 1, 5000);
  const earned = num(v["earned"], 0, maximum);
  const complete = flag(v["complete"]);
  const passed = v["passed"] === null ? null : flag(v["passed"]);
  if (passed !== (complete ? earned * 100 >= maximum * 70 : null)) return fail();
  return { earned, maximum, complete, passed, scoreOutOf100: num(v["scoreOutOf100"], 0, 100) };
}
function state(raw: unknown): State {
  if (raw === "active" || raw === "locked" || raw === "passed" || raw === "superseded") return raw;
  return fail();
}
export function parseExpansionRun(raw: unknown): ExpansionRun {
  const v = data(raw);
  const next = v["next"] === null ? null : data(v["next"]);
  const runState = state(v["state"]);
  if (next && runState !== "active") return fail();
  return {
    runId: id(v["runId"]),
    state: runState,
    unlockAt: timestamp(v["unlockAt"]),
    score: score(v["score"]),
    next: next
      ? {
          slotId: text(next["slotId"], 128),
          variantId: text(next["variantId"], 128),
          definition: definition(next["definition"]),
          attemptsRemaining: num(next["attemptsRemaining"], 1, 2),
          hint: next["hint"] === null ? null : text(next["hint"], 1000),
        }
      : null,
  };
}
export function parseCourseProjection(raw: unknown): CourseProjection {
  const v = data(raw);
  if (!Array.isArray(v["modules"]) || v["modules"].length > 6) return fail();
  const modules = v["modules"].map((entry) => {
    const m = data(entry);
    const moduleState = m["state"] === "not_started" ? ("not_started" as const) : state(m["state"]);
    return {
      moduleId: id(m["moduleId"]),
      state: moduleState,
      score: m["score"] === null ? null : score(m["score"]),
      unlockAt: timestamp(m["unlockAt"]),
    };
  });
  if (new Set(modules.map((m) => m.moduleId)).size !== modules.length) return fail();
  const result = data(v["courseResult"]);
  return {
    modules,
    courseResult: {
      score: result["score"] === null ? null : num(result["score"], 0, 100),
      passed: result["passed"] === null ? null : flag(result["passed"]),
    },
  };
}
export function createExpansionTransport(fetcher: typeof fetch = fetch) {
  const base = "/api/v1/assessments/expansion";
  async function request(path: string, body?: unknown) {
    const response = await fetcher(base + path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error("Assessment request unavailable.");
    return response.json() as Promise<unknown>;
  }
  async function read(runId: string) {
    const result = parseExpansionRun(await request(`/runs/${id(runId)}`));
    if (result.runId !== runId) return fail();
    return result;
  }
  return {
    async course(slug: string) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return fail();
      return parseCourseProjection(await request(`/courses/${slug}?locale=en`));
    },
    async start(moduleId: string) {
      return parseExpansionRun(await request(`/modules/${id(moduleId)}/runs`, { locale: "en" }));
    },
    read,
    async submit(
      runId: string,
      payload: { slotId: string; variantId: string; requestKey: string; response: ExpansionAnswer },
    ) {
      await request(`/runs/${id(runId)}/submissions`, payload);
      return read(runId);
    },
  };
}

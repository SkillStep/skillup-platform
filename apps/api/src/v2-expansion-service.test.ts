import Fastify from "fastify";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import {
  createExpansionService,
  evaluateExpansionItem,
  registerExpansionRoutes,
} from "./v2-expansion-service.js";

const common = {
  id: "synthetic",
  versionId: "synthetic-v",
  objectiveIds: ["synthetic-objective"],
  difficulty: "intermediate",
  prompt: "Synthetic test scenario for assessment engine.",
  sourceReference: "Synthetic fixture",
};
const options = ["a", "b", "c", "d"].map((id) => ({ id, label: "Synthetic option " + id }));

describe("isolated expansion API evaluator", () => {
  it("scores choice and rejects forged responses", () => {
    const item = {
      ...common,
      type: "choice",
      points: 10,
      options,
      category: "multi_select",
      selectionLimit: 2,
    };
    const rule = { evaluation: { type: "choice", correctOptionKeys: ["a", "b"] } };
    expect(evaluateExpansionItem(item, rule, { type: "choice", selected: ["b", "a"] })).toBe(10);
    expect(evaluateExpansionItem(item, rule, { type: "choice", selected: ["a"] })).toBe(0);
    expect(() => evaluateExpansionItem(item, rule, { type: "choice", selected: ["x"] })).toThrow();
  });
  it("scores ordering and matching without exposing their keys", () => {
    const item = { ...common, type: "ordering", points: 10, options };
    const rule = { evaluation: { type: "ordering", correctOrder: ["a", "b", "c", "d"] } };
    expect(
      evaluateExpansionItem(item, rule, { type: "ordering", ordered: ["a", "b", "c", "d"] }),
    ).toBe(10);
    expect(
      evaluateExpansionItem(item, rule, { type: "ordering", ordered: ["b", "a", "c", "d"] }),
    ).toBe(0);
    const matches = options.map((o) => ({ leftKey: o.id, rightKey: o.id }));
    expect(
      evaluateExpansionItem(
        { ...common, type: "matching", points: 10, left: options, right: options },
        { evaluation: { type: "matching", correctPairs: matches } },
        { type: "matching", matches: [...matches].reverse() },
      ),
    ).toBe(10);
  });
  it("validates exact decimal boundaries, unit, precision and written length", () => {
    const item = { ...common, type: "numeric", points: 25, unit: "PKR" };
    const rule = {
      evaluation: { type: "numeric", expected: "20.00", tolerance: "0.05", places: 2, unit: "PKR" },
    };
    for (const value of ["19.95", "20", "20.05"]) {
      expect(evaluateExpansionItem(item, rule, { type: "numeric", value, unit: "PKR" })).toBe(25);
    }
    for (const value of ["19.94", "20.06"]) {
      expect(evaluateExpansionItem(item, rule, { type: "numeric", value, unit: "PKR" })).toBe(0);
    }
    expect(evaluateExpansionItem(item, rule, { type: "numeric", value: "20", unit: "USD" })).toBe(
      0,
    );
    for (const value of ["20.001", "1e3", "invalid"]) {
      expect(() =>
        evaluateExpansionItem(item, rule, { type: "numeric", value, unit: "PKR" }),
      ).toThrow();
    }
    const written = {
      ...common,
      type: "written",
      points: 25,
      rubricVersionId: "rubric",
      maxLength: 100,
    };
    expect(
      evaluateExpansionItem(
        written,
        { evaluation: {} },
        {
          type: "written",
          value: "a".repeat(100),
        },
      ),
    ).toBeNull();
    for (const value of [" ", "a".repeat(101)]) {
      expect(() =>
        evaluateExpansionItem(written, { evaluation: {} }, { type: "written", value }),
      ).toThrow();
    }
  });
  it("keeps written pending and denies default-off service before any database access", async () => {
    expect(
      evaluateExpansionItem(
        { ...common, type: "written", points: 25, rubricVersionId: "rubric", maxLength: 500 },
        { evaluation: {} },
        { type: "written", value: "Synthetic response" },
      ),
    ).toBeNull();
    const service = createExpansionService({} as Pool);
    await expect(service.start("not-used", "not-used", "en")).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

describe("expansion activation boundary", () => {
  it("does not register expansion in default-off mode or permit production activation", async () => {
    const app = Fastify();
    const service = createExpansionService({} as Pool);
    const options = {
      config: { APP_ENV: "production" },
      authService: {},
      service,
    } as unknown as Parameters<typeof registerExpansionRoutes>[1];
    try {
      registerExpansionRoutes(app, options);
      expect(() => registerExpansionRoutes(app, { ...options, enabled: true })).toThrow(
        "Expansion routes unavailable outside staging/test.",
      );
      const result = await app.inject({ url: "/v1/assessments/expansion/reviews" });
      expect(result.statusCode).toBe(404);
      await expect(service.reviewQueue("not-used")).rejects.toMatchObject({ statusCode: 404 });
      await expect(service.assignReviewer("not-used", "not-used", {})).rejects.toMatchObject({
        statusCode: 404,
      });
    } finally {
      await app.close();
    }
  });
});

describe("expansion transaction recovery", () => {
  const actor = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
  it.each(["40001", "23505", "08006"])("bounds retries for database code %s", async (code) => {
    let connections = 0;
    let releases = 0;
    let rollbacks = 0;
    const pool = {
      async connect() {
        connections++;
        return {
          async query(sql: string) {
            if (sql === "rollback") {
              rollbacks++;
              return {};
            }
            if (sql.startsWith("begin")) return {};
            throw Object.assign(new Error("Synthetic database failure"), { code });
          },
          release() {
            releases++;
          },
        };
      },
    } as unknown as Pool;
    const service = createExpansionService(pool, true);
    await expect(service.start(actor, actor, "en")).rejects.toMatchObject({
      statusCode: code === "08006" ? 503 : 409,
    });
    expect(connections).toBe(code === "40001" ? 4 : 1);
    expect(releases).toBe(connections);
    expect(rollbacks).toBe(connections);
  });

  it("does not retry a rejected rollback or a domain authorization denial", async () => {
    for (const rollbackFails of [true, false]) {
      let connections = 0;
      const pool = {
        async connect() {
          connections++;
          return {
            async query(sql: string) {
              if (sql.startsWith("begin")) return {};
              if (sql === "rollback") {
                if (rollbackFails) throw new Error("Synthetic rollback failed");
                return {};
              }
              if (rollbackFails) throw Object.assign(new Error("Aborted"), { code: "40001" });
              return { rowCount: 0 };
            },
            release() {},
          };
        },
      } as unknown as Pool;
      await expect(
        createExpansionService(pool, true).start(actor, actor, "en"),
      ).rejects.toMatchObject({ statusCode: rollbackFails ? 409 : 404 });
      expect(connections).toBe(1);
    }
  });
});

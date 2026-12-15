import Fastify from "fastify";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { createExpansionService, registerExpansionRoutes } from "./v2-expansion-service.js";

const root = "/v1/assessments/expansion";
const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const origin = "https://fixture.invalid";
const headers = { cookie: "skillup_session=valid", origin };
const service = createExpansionService({} as Pool, true);

describe("expansion request security boundaries", () => {
  it("rejects malformed paths and bodies without echoing input or touching the database", async () => {
    const app = Fastify({ logger: false });
    const authService = {
      resolveSession: async (token: string) => (token === "valid" ? { id } : null),
    };
    const options = {
      enabled: true,
      config: {
        APP_ENV: "test",
        PUBLIC_APP_URL: origin,
        SESSION_COOKIE_NAME: "skillup_session",
      },
      authService,
      service,
    } as unknown as Parameters<typeof registerExpansionRoutes>[1];
    registerExpansionRoutes(app, options);
    try {
      const cases = [
        { method: "GET", path: "/courses/INVALID?locale=en" },
        { method: "GET", path: "/courses/synthetic?locale=invalid" },
        { method: "GET", path: "/courses/synthetic" },
        { method: "GET", path: "/runs/invalid" },
        { method: "GET", path: "/reviews/invalid" },
        { method: "POST", path: "/modules/invalid/runs", payload: { locale: "en" } },
        { method: "POST", path: "/modules/" + id + "/runs", payload: { locale: "xx" } },
        {
          method: "POST",
          path: "/modules/" + id + "/runs",
          payload: { locale: "en", points: 99 },
        },
        { method: "POST", path: "/runs/invalid/submissions", payload: {} },
        { method: "POST", path: "/banks/invalid/reviewers", payload: {} },
        { method: "PATCH", path: "/banks/" + id + "/reviewers/invalid", payload: {} },
        { method: "POST", path: "/reviews/invalid/settle", payload: {} },
      ] as const;
      for (const entry of cases) {
        const result = await app.inject({
          method: entry.method,
          url: root + entry.path,
          headers,
          ...("payload" in entry ? { payload: entry.payload } : {}),
        });
        expect(result.statusCode).toBe(400);
        expect(result.headers["cache-control"]).toBe("private, no-store");
        expect(result.json().message).toBe("Invalid assessment response.");
      }
      for (const value of ["%", "%ZZ", "%E0%A4%A"]) {
        const result = await app.inject({
          url: root + "/reviews",
          headers: { cookie: "skillup_session=" + value },
        });
        expect(result.statusCode).toBe(401);
        expect(result.headers["cache-control"]).toBe("private, no-store");
      }
      const denied = await app.inject({
        method: "POST",
        url: root + "/modules/" + id + "/runs",
        headers: { ...headers, origin: "https://fixture.invalid.evil.invalid" },
        payload: { locale: "en" },
      });
      expect(denied.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});

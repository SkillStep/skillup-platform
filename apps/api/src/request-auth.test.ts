import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";

import type { ApiConfig } from "./config.js";
import {
  parseRequestCookie,
  RequestAuthorizationError,
  requireTrustedRequestOrigin,
} from "./request-auth.js";

const config = { PUBLIC_APP_URL: "http://localhost:3000" } as ApiConfig;

function request(origin: string | undefined): FastifyRequest {
  return { headers: { origin } } as FastifyRequest;
}

describe("trusted request origin", () => {
  it("allows the configured origin and the IPv4 loopback equivalent", () => {
    expect(() =>
      requireTrustedRequestOrigin(request("http://localhost:3000"), config),
    ).not.toThrow();
    expect(() =>
      requireTrustedRequestOrigin(request("http://127.0.0.1:3000"), config),
    ).not.toThrow();
    expect(() => requireTrustedRequestOrigin(request(undefined), config)).not.toThrow();
  });

  it("rejects a different host", () => {
    expect(() => requireTrustedRequestOrigin(request("http://evil.example"), config)).toThrow(
      RequestAuthorizationError,
    );
  });
});

describe("session cookie input", () => {
  it.each(["%", "%ZZ", "%E0%A4%A"])("rejects malformed encoding %s", (value) => {
    expect(parseRequestCookie("skillup_session=" + value, "skillup_session")).toBeNull();
  });

  it("preserves valid encoded values and ignores unrelated cookies", () => {
    expect(parseRequestCookie("other=x; skillup_session=a%3Db", "skillup_session")).toBe("a=b");
    expect(parseRequestCookie("other=%ZZ", "skillup_session")).toBeNull();
  });
});

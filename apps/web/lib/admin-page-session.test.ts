import { describe, expect, it } from "vitest";

import { decideAdminPageAccess, readAdminPageSession } from "./admin-page-session";

describe("decideAdminPageAccess", () => {
  it("sends unauthenticated visitors to sign-in", () => {
    expect(decideAdminPageAccess({ status: 401, roles: [] }, "content_reviewer")).toBe(
      "unauthenticated",
    );
  });

  it("hides the page from a signed-in learner", () => {
    expect(decideAdminPageAccess({ status: 403, roles: [] }, "content_reviewer")).toBe("forbidden");
  });

  it("hides the page from an admin without the required role", () => {
    expect(decideAdminPageAccess({ status: 200, roles: ["publisher"] }, "content_reviewer")).toBe(
      "forbidden",
    );
  });

  it("allows a content reviewer", () => {
    expect(
      decideAdminPageAccess({ status: 200, roles: ["content_reviewer"] }, "content_reviewer"),
    ).toBe("allow");
  });

  it("fails closed when the session API is unavailable", () => {
    expect(decideAdminPageAccess({ status: 503, roles: [] }, "content_reviewer")).toBe("forbidden");
  });
});

describe("readAdminPageSession", () => {
  it("forwards the request cookie and returns reviewer roles", async () => {
    const fetchImpl: typeof fetch = async (_input, init) => {
      expect(new Headers(init?.headers).get("cookie")).toBe("skillup_session=abc");
      return new Response(JSON.stringify({ admin: { roles: ["content_reviewer"] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await expect(readAdminPageSession("skillup_session=abc", fetchImpl)).resolves.toEqual({
      status: 200,
      roles: ["content_reviewer"],
    });
  });

  it("fails closed when the session response is malformed", async () => {
    const fetchImpl: typeof fetch = async () => new Response("not-json", { status: 200 });
    await expect(readAdminPageSession("skillup_session=abc", fetchImpl)).resolves.toEqual({
      status: 503,
      roles: [],
    });
  });
});

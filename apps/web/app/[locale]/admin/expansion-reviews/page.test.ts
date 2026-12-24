import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("Expansion reviews page gate", () => {
  it("keeps the staging expansion flag check and requires a server-side reviewer role", () => {
    expect(source).toContain('process.env["APP_ENV"] !== "staging"');
    expect(source).toContain('process.env["FEATURE_V2_EXPANSION"] !== "true"');
    expect(source).toContain('from "../../../../lib/admin-page-session-request"');
    expect(source).toContain(
      'await requireAdminPageRole("content_reviewer", "/en/admin/expansion-reviews")',
    );
    expect(source).toContain("V2ReviewerDashboard");
  });
});

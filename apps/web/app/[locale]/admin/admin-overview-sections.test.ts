import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { SHOW_OVERVIEW_EXTRA_SECTIONS } from "./overview-visibility";

const pageSource = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
const operationsSource = readFileSync(
  new URL("./operations-console.tsx", import.meta.url),
  "utf8",
);

describe("Admin overview sections", () => {
  it("keeps lower Overview sections in code but hidden by default", () => {
    expect(SHOW_OVERVIEW_EXTRA_SECTIONS).toBe(false);

    expect(pageSource).toContain("GovernanceConsole");
    expect(pageSource).toContain("SHOW_OVERVIEW_EXTRA_SECTIONS");

    expect(operationsSource).toContain("AI review and publication queue");
    expect(operationsSource).toContain("Payment reconciliation");
    expect(operationsSource).toContain("Least-privilege learner support");
    expect(operationsSource).toContain("SHOW_OVERVIEW_EXTRA_SECTIONS");
  });
});

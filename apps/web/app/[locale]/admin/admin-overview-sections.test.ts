import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const pageSource = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
const operationsSource = readFileSync(
  new URL("./operations-console.tsx", import.meta.url),
  "utf8",
);

describe("Admin overview sections", () => {
  it("keeps only identity, metrics, and AI generation on overview", () => {
    expect(pageSource).toContain("OperationsConsole");
    expect(pageSource).not.toContain("GovernanceConsole");

    expect(operationsSource).toContain("Operational snapshot");
    expect(operationsSource).toContain("Create bounded AI generation request");
    expect(operationsSource).not.toContain("AI review and publication queue");
    expect(operationsSource).not.toContain("Payment reconciliation");
    expect(operationsSource).not.toContain("Least-privilege learner support");
    expect(operationsSource).not.toContain("Content versions and publication");
  });
});

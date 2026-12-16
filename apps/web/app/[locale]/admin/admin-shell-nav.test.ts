import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./admin-shell.tsx", import.meta.url), "utf8");

describe("Admin top navigation visibility", () => {
  it("keeps Campaign visible and hides Overview, Summary, Manual grant, and the rest", () => {
    expect(source).toContain('{ label: "Overview", href: "/en/admin", showInNav: false }');
    expect(source).toContain(
      '{ label: "Summary", href: "/en/admin/premium?tab=summary", showInNav: false }',
    );
    expect(source).toContain(
      '{ label: "Campaign", href: "/en/admin/premium?tab=campaign", showInNav: true }',
    );
    expect(source).toContain(
      '{ label: "Manual grant", href: "/en/admin/premium/manual-grant", showInNav: false }',
    );

    expect(source).toContain(
      '{ label: "Course drafts", href: "/en/admin/course-drafts", showInNav: false }',
    );
    expect(source).toContain(
      '{ label: "Payments", href: "/en/admin/premium?tab=payments", showInNav: false }',
    );
    expect(source).toContain(
      '{ label: "Memberships", href: "/en/admin/premium?tab=memberships", showInNav: false }',
    );
    expect(source).toContain(
      '{ label: "Recurring", href: "/en/admin/premium?tab=recurring", showInNav: false }',
    );
    expect(source).toContain(
      '{ label: "Reconciliation", href: "/en/admin/premium?tab=reconciliation", showInNav: false }',
    );
    expect(source).toContain(
      '{ label: "Plans", href: "/en/admin/premium?tab=plans", showInNav: false }',
    );
    expect(source).toContain(
      '{ label: "Exports", href: "/en/admin/premium?tab=exports", showInNav: false }',
    );

    expect(source).toContain("VISIBLE_ADMIN_TABS");
    expect(source).toContain("Logout");
  });
});

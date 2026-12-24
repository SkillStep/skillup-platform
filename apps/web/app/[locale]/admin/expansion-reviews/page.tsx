import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireAdminPageRole } from "../../../../lib/admin-page-session-request";
import { V2ReviewerDashboard } from "../../../../lib/v2-assessment/v2-review-dashboard";
import styles from "../admin.module.css";
import { AdminHeader } from "../admin-shell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Expansion written assessment reviews",
  robots: { index: false, follow: false, noarchive: true },
};

export default async function ExpansionReviewsPage({
  params,
}: Readonly<{ params: Promise<{ locale: string }> }>) {
  const { locale } = await params;
  if (
    locale !== "en" ||
    process.env["APP_ENV"] !== "staging" ||
    process.env["FEATURE_V2_EXPANSION"] !== "true"
  ) {
    notFound();
  }

  await requireAdminPageRole("content_reviewer", "/en/admin/expansion-reviews");

  return (
    <>
      <AdminHeader />
      <main className={styles["main"]}>
        <V2ReviewerDashboard expansion />
      </main>
    </>
  );
}

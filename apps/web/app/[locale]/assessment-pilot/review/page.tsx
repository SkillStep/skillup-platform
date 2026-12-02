import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { stagingAssessmentPilotEnabled } from "../../../../lib/v2-assessment/staging-pilot";
import { V2ReviewerDashboard } from "../../../../lib/v2-assessment/v2-review-dashboard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Assessment pilot review",
  robots: { index: false, follow: false, noarchive: true },
};

export default async function AssessmentPilotReviewPage({
  params,
}: Readonly<{ params: Promise<{ locale: string }> }>) {
  const { locale } = await params;
  if (!stagingAssessmentPilotEnabled() || locale !== "en") notFound();
  return (
    <main>
      <Link href="/en">Return to SkillUp</Link>
      <h1>Assessment pilot review</h1>
      <V2ReviewerDashboard />
    </main>
  );
}

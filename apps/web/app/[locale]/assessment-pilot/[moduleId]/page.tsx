import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { stagingAssessmentPilotEnabled } from "../../../../lib/v2-assessment/staging-pilot";
import { V2AssessmentEntry } from "../../../../lib/v2-assessment/v2-assessment-entry";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Module assessment pilot",
  robots: { index: false, follow: false, noarchive: true },
};

type PageProps = Readonly<{ params: Promise<{ locale: string; moduleId: string }> }>;

export default async function AssessmentPilotPage({ params }: PageProps) {
  const { locale, moduleId } = await params;
  if (
    !stagingAssessmentPilotEnabled() ||
    locale !== "en" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(moduleId)
  ) {
    notFound();
  }
  return (
    <main>
      <Link href="/en">Return to SkillUp</Link>
      <h1>Module assessment pilot</h1>
      <p>Staging pilot. Written submissions require human review.</p>
      <V2AssessmentEntry moduleId={moduleId} locale="en" />
    </main>
  );
}

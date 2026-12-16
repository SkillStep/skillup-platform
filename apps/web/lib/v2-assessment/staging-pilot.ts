/** Server-only staging route visibility. No browser-side environment flag is trusted. */
export function stagingAssessmentPilotEnabled(environment: NodeJS.ProcessEnv = process.env) {
  return (
    environment["APP_ENV"] === "staging" && environment["FEATURE_V2_ASSESSMENT_PILOT"] === "true"
  );
}

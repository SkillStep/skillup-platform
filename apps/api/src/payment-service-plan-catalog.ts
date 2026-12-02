import type { ApiConfig } from "./config.js";
import type { ExternalPaymentClient, ExternalPaymentPlan } from "./external-payment-client.js";

export type LocalPaymentPlanCode = "premium-monthly" | "premium-yearly";

export type LaunchPaymentPlan = Readonly<{
  localCode: LocalPaymentPlanCode;
  external: ExternalPaymentPlan;
}>;

/**
 * Digisphere Skill up catalog uses `monthly` / `yearly`. SkillUp commercial catalog
 * uses `premium-monthly` / `premium-yearly`. Never send commercial codes upstream —
 * including when PAYMENT_SERVICE_*_PLAN_CODE is mis-set to the commercial code.
 */
export function digispherePlanCodeForLocal(
  config: ApiConfig,
  localCode: LocalPaymentPlanCode,
): string {
  const configured =
    localCode === "premium-yearly"
      ? (config.PAYMENT_SERVICE_YEARLY_PLAN_CODE ?? "yearly")
      : (config.PAYMENT_SERVICE_MONTHLY_PLAN_CODE ?? "monthly");
  if (configured === "premium-monthly") return "monthly";
  if (configured === "premium-yearly") return "yearly";
  return configured;
}

export function launchPaymentServicePlans(config: ApiConfig): readonly LaunchPaymentPlan[] {
  return [
    {
      localCode: "premium-monthly",
      external: {
        code: digispherePlanCodeForLocal(config, "premium-monthly"),
        interval: "monthly",
        fullAmountMinor: 99_000,
        // Digisphere step-charge (Elite Value / partial wallet debit) for monthly.
        stepAmountMinor: 60_000,
        // Digisphere Skill up product catalog uses a 24h trial window.
        trialHours: 24,
        currency: "PKR",
      },
    },
    {
      localCode: "premium-yearly",
      external: {
        code: digispherePlanCodeForLocal(config, "premium-yearly"),
        interval: "yearly",
        fullAmountMinor: 499_900,
        stepAmountMinor: 499_900,
        trialHours: 24,
        currency: "PKR",
      },
    },
  ] as const;
}

export function paymentServicePlanMatches(
  expected: ExternalPaymentPlan,
  actual: ExternalPaymentPlan | undefined,
): boolean {
  // Accept Digisphere step amounts that are positive and at most the full launch price.
  // Exact step equality is too brittle when Digisphere enables/adjusts step charging.
  const stepOk = Boolean(
    actual &&
      Number.isSafeInteger(actual.stepAmountMinor) &&
      actual.stepAmountMinor > 0 &&
      actual.stepAmountMinor <= expected.fullAmountMinor,
  );
  return Boolean(
    actual &&
      actual.code === expected.code &&
      actual.interval === expected.interval &&
      actual.fullAmountMinor === expected.fullAmountMinor &&
      stepOk &&
      (actual.trialHours ?? 0) === (expected.trialHours ?? 0) &&
      actual.currency === "PKR",
  );
}

export function assertPaymentServiceLaunchPlans(
  config: ApiConfig,
  actualPlans: readonly ExternalPaymentPlan[],
): void {
  for (const expected of launchPaymentServicePlans(config)) {
    const actual = actualPlans.find((plan) => plan.code === expected.external.code);
    if (!paymentServicePlanMatches(expected.external, actual)) {
      throw new Error(
        `Payment-service plan ${expected.external.code} is missing or does not match SkillUp launch pricing.`,
      );
    }
  }
}

export async function syncPaymentServiceLaunchPlans(
  config: ApiConfig,
  client: ExternalPaymentClient,
): Promise<readonly LaunchPaymentPlan[]> {
  const expected = launchPaymentServicePlans(config);
  await client.upsertPlans(expected.map((plan) => plan.external));
  const actual = await client.listPlans();
  assertPaymentServiceLaunchPlans(config, actual);
  return expected;
}

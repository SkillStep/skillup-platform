export type JazzCashLinkStartResponse = Readonly<{
  actionUrl?: string;
  fields?: Readonly<Record<string, string>>;
  checkoutMode?: string;
}>;

export type BillingErrorBody = Readonly<{
  error?: string;
  message?: string;
}>;

export function newCheckoutIdempotencyKey(planCode: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${planCode}-${crypto.randomUUID()}`;
  }
  return `${planCode}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Sandbox merchants (MC*) must post to the orchestrator host.
 * If payments.codistan.org is misconfigured with JAZZCASH_BASE_URL=pgw while the
 * product merchant is still MC990984, CSP on staging blocks pgw and the UI sticks
 * on "Opening JazzCash…". Rewrite the form action back to the sandbox portal.
 */
export function resolveJazzCashLinkPortalUrl(
  actionUrl: string,
  fields?: Readonly<Record<string, string>>,
): string {
  const merchant = fields?.["pp_MerchantID"] ?? fields?.["pp_MerchantId"] ?? "";
  const isSandboxMerchant = /^MC/i.test(merchant);
  if (!isSandboxMerchant) return actionUrl;
  try {
    const url = new URL(actionUrl);
    if (url.hostname !== "pgw.jazzcash.com.pk") return actionUrl;
    return `https://onlinepayments.jazzcash.com.pk/payment-orchestrator/WalletLinkingPortal/wallet/LinkWallet`;
  } catch {
    return actionUrl;
  }
}

export function postHostedJazzCashForm(
  actionUrl: string,
  fields: Readonly<Record<string, string>>,
): void {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = resolveJazzCashLinkPortalUrl(actionUrl, fields);
  form.acceptCharset = "UTF-8";
  form.style.display = "none";
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  // Synchronous navigation handoff to JazzCash; do not remove or re-render before submit finishes.
  form.submit();
}

export async function readBillingError(response: Response): Promise<BillingErrorBody> {
  try {
    return (await response.json()) as BillingErrorBody;
  } catch {
    return {};
  }
}

export function isValidJazzCashMsisdn(value: string): boolean {
  return /^\d{11,15}$/.test(value);
}

export const LANDING_MSISDN_STORAGE_KEY = "skillup.landing.msisdn";

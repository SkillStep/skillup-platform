import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  CONVERSION_RECEIPT_COOKIE,
  CONVERSION_RECEIPT_PARAM,
  conversionReceiptCookieOptions,
  signConversionReceipt,
} from "../../lib/conversion-receipt";
import { publicAppOrigin } from "../../lib/public-app-origin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Compatibility return path. Prefer /en/account/payment-return for JazzCash allowlists.
 * On granted success, appends `cv=` + SameSite=None Secure receipt cookie (§3A).
 */

function apiBaseUrl(): URL {
  const value = process.env["API_BASE_URL"] ?? "http://127.0.0.1:3001";
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("API_BASE_URL must use HTTP or HTTPS.");
  }
  return url;
}

function paymentResultRedirect(
  request: NextRequest,
  status: string,
  orderId?: string,
): NextResponse {
  // Homepage first (Premium Features Unlocked popup), even without a session cookie.
  const appOrigin = publicAppOrigin(request);
  const home = new URL("/en", appOrigin);
  home.searchParams.set("payment", status);
  if (orderId) home.searchParams.set("orderId", orderId);

  const receipt = status === "succeeded" && orderId ? signConversionReceipt(orderId, status) : null;
  if (receipt) {
    home.searchParams.set(CONVERSION_RECEIPT_PARAM, receipt);
  }

  const response = NextResponse.redirect(home, 303);
  if (receipt) {
    response.cookies.set(CONVERSION_RECEIPT_COOKIE, receipt, conversionReceiptCookieOptions(home));
  }
  return response;
}

async function collectFields(request: NextRequest): Promise<Record<string, string>> {
  const fields: Record<string, string> = {};
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const form = await request.formData();
    for (const [key, value] of form.entries()) {
      if (typeof value === "string" && key.startsWith("pp_")) fields[key] = value;
    }
    return fields;
  }
  for (const [key, value] of request.nextUrl.searchParams.entries()) {
    if (key.startsWith("pp_")) fields[key] = value;
  }
  return fields;
}

/**
 * JazzCash LinkWallet failure (wrong OTP / cancel / unmatched wallet).
 * Digisphere docs cite 999; live returns may use other non-000 codes or omit the code
 * after Digisphere collapses the outcome — treat any unsuccessful LinkWallet return the same.
 */
function isJazzCashWalletLinkRejected(fields: Readonly<Record<string, string>>): boolean {
  const code = (fields["pp_ResponseCode"] ?? "").trim();
  if (!code) return false;
  return code !== "000";
}

async function completeLink(request: NextRequest): Promise<NextResponse> {
  try {
    const fields = await collectFields(request);
    if (Object.keys(fields).length === 0) {
      return paymentResultRedirect(request, "error");
    }

    const appOrigin = publicAppOrigin(request);
    const cookie = request.headers.get("cookie") ?? "";
    const upstream = await fetch(
      new URL("/v1/premium/billing/jazzcash-v11/link/complete", apiBaseUrl()),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
          origin: appOrigin,
        },
        body: JSON.stringify({ fields }),
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(45_000),
      },
    );

    // Prefer JazzCash pp_* over Digisphere's generic failed ack.
    if (isJazzCashWalletLinkRejected(fields)) {
      return paymentResultRedirect(request, "wallet_not_found");
    }

    if (!upstream.ok) {
      const failure = (await upstream.json().catch(() => ({}))) as Readonly<{
        error?: string;
        message?: string;
      }>;
      if (
        failure.error === "jazzcash_wallet_not_found" ||
        failure.error === "jazzcash_wallet_link_failed" ||
        (typeof failure.message === "string" &&
          (failure.message.toLocaleLowerCase("en-US").includes("not linked to a jazzcash") ||
            failure.message
              .toLocaleLowerCase("en-US")
              .includes("wallet linking failed") ||
            failure.message
              .toLocaleLowerCase("en-US")
              .includes("wallet does not exist")))
      ) {
        return paymentResultRedirect(request, "wallet_not_found");
      }
      return paymentResultRedirect(request, "error");
    }

    const payload = (await upstream.json()) as Readonly<{
      order?: Readonly<{ id?: string; status?: string }>;
    }>;
    const status = payload.order?.status;
    const normalized =
      status === "succeeded" ||
      status === "pending" ||
      status === "failed" ||
      status === "cancelled" ||
      status === "expired" ||
      status === "refunded"
        ? status
        : "error";
    return paymentResultRedirect(request, normalized, payload.order?.id);
  } catch {
    return paymentResultRedirect(request, "error");
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return completeLink(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return completeLink(request);
}

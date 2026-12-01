import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  CONVERSION_RECEIPT_COOKIE,
  CONVERSION_RECEIPT_PARAM,
  conversionReceiptCookieOptions,
  signConversionReceipt,
} from "../../../../lib/conversion-receipt";
import { publicAppOrigin } from "../../../../lib/public-app-origin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * JazzCash MWallet recurring return URL handler (DOC 2026).
 * Staging return URL: /en/account/payment-return
 * Collects pp_* from form POST or query, completes wallet-link + pay-via-token server-side.
 *
 * Session cookie is optional here: JazzCash returns via cross-site POST and often omits it.
 * The API completes from the signed pp_RequestID → wallet-link intent mapping.
 *
 * On granted success, appends `cv=<signed receipt>` and sets a SameSite=None Secure receipt
 * cookie so TikTok Subscribe can verify after the cross-site JazzCash POST (§3A).
 */

function apiBaseUrl(): URL {
  const value = process.env["API_BASE_URL"];
  if (!value) throw new Error("API_BASE_URL is required for the JazzCash return handler.");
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
  // Always land on homepage first so the Premium Features Unlocked popup can show,
  // even when JazzCash omitted the SkillUp session cookie (pay-first / cross-site return).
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

function emptyGetResponse(request: NextRequest): NextResponse {
  const accept = request.headers.get("accept") ?? "";
  // Browser navigations should not sit on the smoke-check plain-text page.
  if (accept.includes("text/html")) {
    return paymentResultRedirect(request, "error");
  }
  return new NextResponse("JazzCash return handler ready", {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

function isJazzCashWalletLinkRejected(fields: Readonly<Record<string, string>>): boolean {
  const code = (fields["pp_ResponseCode"] ?? "").trim();
  if (!code) return false;
  return code !== "000";
}

async function completeLink(request: NextRequest): Promise<NextResponse> {
  try {
    const fields = await collectFields(request);
    if (Object.keys(fields).length === 0) {
      if (request.method === "GET") return emptyGetResponse(request);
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

    // Any non-000 LinkWallet return (999 or other) → wallet-missing homepage copy.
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

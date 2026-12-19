"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useId, useState } from "react";

import { trackPaymentConversion, trackWalletLinkResult } from "../../lib/landing-analytics";
import { consumePostPremiumReturn, peekPostPremiumReturn } from "../../lib/post-premium-return";
import { markPremiumUnlocked } from "../../lib/premium-unlock";
import { withReturnTo } from "../../lib/return-to";

type PaymentBannerProps = Readonly<{
  payment?: string | null;
  orderId?: string | null;
  /** Signed conversion receipt (`cv`) from JazzCash payment-return (§3A). */
  conversionReceipt?: string | null;
}>;

async function verifyConversionReceipt(
  orderId: string,
  receipt: string | null | undefined,
): Promise<"verified" | "rejected" | "unavailable"> {
  try {
    const response = await fetch("/api/campaign/conversion-receipt", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orderId,
        ...(receipt ? { receipt } : {}),
      }),
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => ({}))) as Readonly<{
      ok?: boolean;
      reason?: string;
    }>;
    if (response.ok && payload.ok === true) return "verified";
    // Explicit crypto / payload rejection — do not fire Subscribe.
    if (response.status === 400) return "rejected";
    // Route missing / 5xx / HTML error page — do not block granted orderId (§3A).
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

/** Reasons Skill Up already shows for a JazzCash return that did not link the wallet. */
function walletLinkFailureReason(payment: string): string | null {
  if (payment === "wallet_not_found") {
    return "Wallet does not exist or the provided information does not match";
  }
  if (payment === "failed" || payment === "error") return "wallet_link_failed";
  if (payment === "cancelled") return "checkout_cancelled";
  if (payment === "expired") return "checkout_expired";
  return null;
}

function paymentCopy(payment: string | null | undefined): Readonly<{
  tone: "success" | "pending" | "error";
  title: string;
  body: string;
  showPricingLink: boolean;
  showAuthPrompt: boolean;
}> | null {
  if (!payment) return null;
  if (payment === "succeeded") {
    return {
      tone: "success",
      title: "Premium Features Unlocked",
      body: "Your JazzCash subscription is active. Sign up with the same JazzCash number to set your password and use Premium.",
      showPricingLink: false,
      showAuthPrompt: true,
    };
  }
  if (payment === "pending") {
    return {
      tone: "pending",
      title: "Payment pending",
      body: "Your JazzCash payment is still being confirmed. Premium unlocks once verification finishes.",
      showPricingLink: false,
      showAuthPrompt: false,
    };
  }
  if (payment === "wallet_not_found") {
    return {
      tone: "error",
      title: "Payment not completed",
      body: "Wallet does not exist or the provided information does not match",
      showPricingLink: true,
      showAuthPrompt: false,
    };
  }
  if (payment === "failed" || payment === "error") {
    return {
      tone: "error",
      title: "Payment not completed",
      body: "No Premium access was granted. You can try again from Premium pricing.",
      showPricingLink: true,
      showAuthPrompt: false,
    };
  }
  if (payment === "cancelled") {
    return {
      tone: "error",
      title: "Checkout cancelled",
      body: "No payment was recorded. Return to Premium pricing when you are ready.",
      showPricingLink: true,
      showAuthPrompt: false,
    };
  }
  if (payment === "expired") {
    return {
      tone: "error",
      title: "Checkout expired",
      body: "Start a new checkout from Premium pricing when you are ready.",
      showPricingLink: true,
      showAuthPrompt: false,
    };
  }
  if (payment === "refunded") {
    return {
      tone: "pending",
      title: "Payment refunded",
      body: "The payment was refunded and Premium access was updated.",
      showPricingLink: false,
      showAuthPrompt: false,
    };
  }
  return null;
}

export function HomePaymentBanner({ payment, orderId, conversionReceipt }: PaymentBannerProps) {
  const titleId = useId();
  const [resolvedPayment, setResolvedPayment] = useState(payment ?? null);
  const copy = paymentCopy(resolvedPayment);
  const [visible, setVisible] = useState(Boolean(paymentCopy(payment)));
  const [guestAuthPrompt, setGuestAuthPrompt] = useState(false);

  useEffect(() => {
    setResolvedPayment(payment ?? null);
    setVisible(Boolean(paymentCopy(payment)));
  }, [payment]);

  // If JazzCash returned pending (charge still settling), poll billing status briefly
  // and upgrade the banner to succeeded once Premium is granted.
  useEffect(() => {
    if (payment !== "pending") return;
    let cancelled = false;
    let attempts = 0;
    const poll = async () => {
      attempts += 1;
      try {
        const response = await fetch("/api/v1/billing/status", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (cancelled) return;
        if (response.ok) {
          const payload = (await response.json().catch(() => ({}))) as Readonly<{
            status?: Readonly<{
              wallet_linked?: boolean;
              subscription_status?: string;
              current_period_paid?: boolean;
              last_payment_status?: string | null;
            }>;
            alreadySubscribed?: boolean;
          }>;
          const st = payload.status;
          const active =
            payload.alreadySubscribed === true ||
            st?.subscription_status === "active" ||
            st?.subscription_status === "trialing" ||
            st?.last_payment_status === "completed" ||
            (st?.wallet_linked === true && st?.current_period_paid === true);
          if (active) {
            setResolvedPayment("succeeded");
            return;
          }
        }
      } catch {
        // keep pending; retry below
      }
      if (!cancelled && attempts < 15) {
        window.setTimeout(() => {
          void poll();
        }, 2000);
      }
    };
    const timer = window.setTimeout(() => {
      void poll();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [payment]);

  useEffect(() => {
    if (!copy || !resolvedPayment) return;
    if (copy.tone === "success") markPremiumUnlocked();

    let cancelled = false;
    void (async () => {
      // TikTok Subscribe (§3A): verify `cv` when present. Reject only on explicit
      // bad receipt; if verify is unavailable, still fire on granted orderId.
      if (orderId) {
        let receiptVerified = false;
        let allowConversion = true;
        if (resolvedPayment === "succeeded") {
          const hasQueryReceipt = Boolean(conversionReceipt?.trim());
          const verifyResult = await verifyConversionReceipt(orderId, conversionReceipt);
          receiptVerified = verifyResult === "verified";
          if (hasQueryReceipt && verifyResult === "rejected") {
            allowConversion = false;
          }
        }
        if (!cancelled && allowConversion) {
          trackPaymentConversion({
            paymentStatus: resolvedPayment,
            transactionId: orderId,
            receiptVerified,
          });
        }
      }

      if (!cancelled && resolvedPayment === "succeeded") {
        trackWalletLinkResult({
          outcome: "success",
          ...(orderId ? { transactionId: orderId } : {}),
        });
      } else if (!cancelled) {
        const failureReason = walletLinkFailureReason(resolvedPayment);
        if (failureReason) {
          trackWalletLinkResult({
            outcome: "failed",
            failureReason,
            ...(orderId ? { transactionId: orderId } : {}),
          });
        }
      }

      // Course CTAs stash a return path before Premium checkout; send them there after unlock.
      if (!cancelled && copy.tone === "success") {
        const courseReturn = consumePostPremiumReturn();
        if (courseReturn) {
          window.location.replace(courseReturn);
          return;
        }
      }

      if (!copy.showAuthPrompt) {
        setGuestAuthPrompt(false);
        return;
      }
      try {
        const response = await fetch("/api/v1/commercial/account", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (cancelled) return;
        // Guests need Sign up / Sign in after JazzCash; signed-in learners only see status.
        setGuestAuthPrompt(response.status === 401);
      } catch {
        if (!cancelled) setGuestAuthPrompt(true);
      }
    })();

    const url = new URL(window.location.href);
    url.searchParams.delete("payment");
    url.searchParams.delete("orderId");
    url.searchParams.delete("cv");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);

    return () => {
      cancelled = true;
    };
  }, [conversionReceipt, copy, orderId, resolvedPayment]);

  if (!copy || !visible) return null;

  const showModal = copy.showAuthPrompt && guestAuthPrompt;
  const courseReturn = peekPostPremiumReturn() ?? "/en";
  const signUpHref = withReturnTo("/en/sign-up", courseReturn) as Route;
  const signInHref = withReturnTo("/en/sign-in", courseReturn) as Route;

  if (showModal) {
    return (
      <div className="home-payment-modal-root" role="presentation">
        <button
          type="button"
          className="home-payment-modal-backdrop"
          aria-label="Dismiss sign-in prompt"
          onClick={() => setVisible(false)}
        />
        <div
          className="home-payment-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <p className="home-payment-banner-title" id={titleId}>
            {copy.title}
          </p>
          <p className="home-payment-banner-body">{copy.body}</p>
          {orderId ? <p className="home-payment-banner-ref">Reference: {orderId}</p> : null}
          <div className="home-payment-modal-actions">
            <Link className="button button-primary" href={signUpHref}>
              Sign up
            </Link>
            <Link className="button button-secondary" href={signInHref}>
              Sign in
            </Link>
          </div>
          <button
            className="home-payment-banner-dismiss"
            type="button"
            onClick={() => setVisible(false)}
          >
            Maybe later
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`home-payment-banner home-payment-banner-${copy.tone}`}
      role="status"
      aria-live="polite"
    >
      <div>
        <p className="home-payment-banner-title">{copy.title}</p>
        <p className="home-payment-banner-body">{copy.body}</p>
        {orderId && copy.tone === "success" ? (
          <p className="home-payment-banner-ref">Reference: {orderId}</p>
        ) : null}
        {copy.showPricingLink ? (
          <p className="home-payment-banner-body">
            <Link href={"/en/pricing" as Route}>Premium pricing</Link>
          </p>
        ) : null}
      </div>
      <button
        className="home-payment-banner-dismiss"
        type="button"
        onClick={() => setVisible(false)}
      >
        Dismiss
      </button>
    </div>
  );
}

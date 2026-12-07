# TikTok Pixel integration (SkillUp)

**Status:** implemented in web app (browser Pixel + Events API dual-send).  
**Purpose:** let TikTok Ads measure and optimize traffic to the SkillUp TikTok landing and Premium conversions.  
**Rule:** TikTok Pixel / Events API are marketing only. Official Premium Subs / revenue reporting remains payment + attribution data in SkillUp admin — never Pixel counts.

---

## 1. Client input (received)

| Item | Value |
| --- | --- |
| Campaign landing | `https://skillupshop.com/landing2?utm=T&package=2&parameter=scotty&payment=jazzcash` |
| SkillUp Pixel ID | `DBU5QHBC77UCDH70PUAG` |

### Landing meaning

| Query / path | Meaning |
| --- | --- |
| `/landing2` | TikTok / promo landing page |
| `utm=T` | TikTok traffic source |
| `package=2` | Yearly Premium package |
| `parameter=scotty` | Live TikTok yearly offer (legacy: `20percentoff`) |
| `payment=jazzcash` | JazzCash checkout |

This is **not** the default `/mainLanding` page (`utm=D`).

### Activate `Subscribe` in Events Manager (campaign setup)

Upper-funnel events (`PageView`, `ViewContent`, `InitiateCheckout`, `AddPaymentInfo`) can show Active after landing CTA clicks. **`Subscribe` only becomes Active after TikTok receives at least one `Subscribe` beacon** (real JazzCash success, or opt-in Test Events activation below).

1. In TikTok Events Manager → Pixel `DBU5QHBC77UCDH70PUAG` → **Test Events**, copy the `TEST…` code.
2. Open (developer / QA):  
   `https://skillupshop.com/landing2?utm=T&package=2&parameter=scotty&payment=jazzcash&tt_debug=1&tt_test_event_code=TEST…&tt_activate_subscribe=1`  
   That enables Pixel debug, attaches the Test Events code, and fires one priming `Subscribe` so the event can be marked Active.
3. **Team must also complete a real subscribe** on the landing URL (JazzCash MPIN → return with `orderId` + `cv`) so production `Subscribe` traffic is validated — Test Events alone is not enough for ongoing campaign optimization.
4. Overview cards can lag ~30 minutes; use Test Events / Pixel Helper / Network `analytics.tiktok.com` for immediate proof.

### Client-approved TikTok events only

| TikTok Pixel event | SkillUp moment |
| --- | --- |
| `PageView` | Landing open |
| `ViewContent` | Landing open |
| `InitiateCheckout` | Subscribe button click |
| `AddPaymentInfo` | JazzCash number submitted with Subscribe |
| `Subscribe` | Successful subscription / payment success |

**Removed / do not fire:** `AddToCart`, `CompletePayment`, and any other TikTok standard events.

---

## 2. What was implemented

### Runtime config

- Meta tag: `skillup-tiktok-pixel-id`
- Component: `apps/web/app/tiktok-runtime-config.tsx` (root layout)
- Resolution order:
  1. `TIKTOK_PIXEL_ID` (server / container runtime)
  2. `NEXT_PUBLIC_TIKTOK_PIXEL_ID` (build-time)
  3. Fallback: client Pixel `DBU5QHBC77UCDH70PUAG`

### Browser loader

- `apps/web/lib/tiktok-pixel.ts`
- Loads `https://analytics.tiktok.com/i18n/pixel/events.js`
- Never throws into checkout / payment UI

### Event wiring

| SkillUp moment | GA4 (unchanged) | TikTok Pixel |
| --- | --- | --- |
| Landing open (`LandingAnalyticsBoot`) | `landing_view`, `view_item` | `PageView`, `ViewContent` |
| Subscribe CTA (`trackAddToCart`) | `add_to_cart`, `begin_checkout` | `InitiateCheckout`, `AddPaymentInfo` |
| JazzCash / payment success | `purchase` / `subscribe` | **`Subscribe` only** (`event_id` = order id) |

`Subscribe` is deduped per `transaction_id` / order id (session **and** localStorage).

### Events API (server-side) dual-send

Browser Pixel + Events API 2.0 for the same five events, with a **shared `event_id`** so TikTok dedupes across channels.

| Piece | Role |
| --- | --- |
| `TIKTOK_EVENTS_API_ACCESS_TOKEN` | Server-only access token (GitHub/staging secret; never commit) |
| `POST /api/campaign/tiktok-event` | Browser → SkillUp → `business-api.tiktok.com/.../event/track/` |
| `ttclid` | Captured from landing URL + stored 30 days; sent on Events API `user.ttclid` |
| `_ttp` cookie | Forwarded when present for matching |
| IP + User-Agent | Taken from the API request for matching |

Funnel events generate a UUID `event_id` and pass it to both Pixel and Events API. `Subscribe` uses the JazzCash **order id** as `event_id` on both channels.

### JazzCash return + Subscribe reliability (§3A)

JazzCash returns via **cross-site POST** to `/en/account/payment-return` (or `/callback`). SkillUp then redirects to `/en?payment=succeeded&orderId=<id>&cv=<signed receipt>`.

| Mechanism | Why |
| --- | --- |
| `orderId` only when API grants a succeeded order | Wallet-link alone must not fire Subscribe |
| `cv` query + `SameSite=None; Secure` receipt cookie | Survives cross-site return better than Lax-only cookies |
| `POST /api/campaign/conversion-receipt` | Home banner verifies receipt before conversion tracking |
| Dual-write `lp_context` (session + localStorage) + UTM rebuild | Prevents silent drop when sessionStorage is empty after return |

Signing uses `CONVERSION_RECEIPT_SECRET` if set (min 32 chars), else `SESSION_SECRET` from the shared web `.env`.

### CSP

`apps/web/next.config.ts` allows TikTok (and GA) script/connect/image hosts so the Pixel can load in production.

---

## 3. Environment

Set on the **web** service (staging/production):

```dotenv
# Preferred runtime (works with standalone image without rebuild)
TIKTOK_PIXEL_ID=DBU5QHBC77UCDH70PUAG

# Optional build-time fallback
NEXT_PUBLIC_TIKTOK_PIXEL_ID=DBU5QHBC77UCDH70PUAG

# Server-only Events API token (required for dual-send). Never commit the real value.
TIKTOK_EVENTS_API_ACCESS_TOKEN=

# Optional: Events Manager → Test events code (staging verification only)
# TIKTOK_EVENTS_API_TEST_CODE=
```

If Pixel IDs are unset, the app still uses the client-provided SkillUp Pixel ID above. Without `TIKTOK_EVENTS_API_ACCESS_TOKEN`, browser Pixel still works; Events API calls are skipped.

---

## 4. How to verify

1. Open the TikTok landing:  
   `/landing2?utm=T&package=2&parameter=scotty&payment=jazzcash`
2. Install [TikTok Pixel Helper](https://ads.tiktok.com/help/) (Chrome) or watch Network for `analytics.tiktok.com`.
3. Landing open → `PageView` + `ViewContent`.
4. Click **Subscribe Now** (with JazzCash number) → `InitiateCheckout` + `AddPaymentInfo` only (no `AddToCart`).
5. Complete a JazzCash success return: URL must include `orderId=` **and** `cv=`. Confirm one `Subscribe` with matching `event_id` (no `CompletePayment`). Also confirm `POST /api/campaign/conversion-receipt` → `{ ok: true }`.
6. In TikTok Events Manager → Test Events, confirm Pixel `DBU5QHBC77UCDH70PUAG` receives only those five event types.
7. If CTA events are Active but `Subscribe` is missing → use **Activate Subscribe** steps above, then diagnose with `docs/product/TIKTOK_PIXEL_AGENT_GUIDE.md` §3A (do not change Pixel ID first).

Do **not** treat Pixel conversion totals as official subscription counts. Cross-check Admin → Premium → Campaign attribution (`utm=T`, `package=2`, `parameter=scotty`).

---

## 5. Out of scope / not included

| Item | Status |
| --- | --- |
| Meta (Facebook) Pixel | Not implemented (no Meta Pixel ID provided) |
| TikTok Events API (server-side) | **Implemented** (token via `TIKTOK_EVENTS_API_ACCESS_TOKEN`) |
| Changing JazzCash / billing flags | Unchanged |
| Replacing GA4 or admin attribution | Unchanged — Pixel / Events API are additive |

---

## 6. Related files

| File | Role |
| --- | --- |
| `apps/web/lib/tiktok-pixel.ts` | Pixel bootstrap + `logTikTokEvent` |
| `apps/web/lib/tiktok-events-api.ts` | Events API 2.0 payload + sender (server) |
| `apps/web/lib/tiktok-events-client.ts` | Browser bridge + `ttclid` / `_ttp` capture |
| `apps/web/app/api/campaign/tiktok-event/route.ts` | Dual-send API route |
| `apps/web/app/tiktok-runtime-config.tsx` | Runtime meta tag |
| `apps/web/lib/landing-analytics.ts` | Fires TikTok Pixel + Events API + GA4 |
| `apps/web/app/mainLanding/landing-analytics-boot.tsx` | Landing view |
| `apps/web/app/mainLanding/landing-subscribe.tsx` | CTA → InitiateCheckout + AddPaymentInfo |
| `apps/web/app/[locale]/home-payment-banner.tsx` | Payment success → verify `cv` → Subscribe |
| `apps/web/lib/conversion-receipt.ts` | Sign/verify JazzCash conversion receipt |
| `apps/web/app/api/campaign/conversion-receipt/route.ts` | Receipt verify API |
| `apps/web/app/[locale]/account/payment-return/route.ts` | JazzCash return → `orderId` + `cv` |
| `apps/web/next.config.ts` | CSP allowlist |
| `docs/product/PREMIUM_CAMPAIGN_ANALYTICS_IMPLEMENTATION.md` | Attribution + GA4 source of truth |
| `docs/product/TIKTOK_PIXEL_AGENT_GUIDE.md` | Reusable agent playbook (§3A) |
| `resources/TIKTOK_PIXEL_AGENT_GUIDE.md` | Portable §3A playbook (Jalwa origin) |

---

## 7. Follow-ups for the client (optional)

1. Confirm TikTok Ads Manager expects exactly: `PageView`, `ViewContent`, `InitiateCheckout`, `AddPaymentInfo`, `Subscribe`.
2. Grant Events Manager access for Test Events verification on staging.
3. Confirm Events Manager shows **Server** / **Server & browser** for SkillUp Pixel after dual-send is live.
4. Provide Meta Pixel ID separately if Meta ads need the same treatment.

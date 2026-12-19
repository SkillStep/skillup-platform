# GA4 / GTM landing verification (staging)

Measurement ID: `G-GF9V7B4HSL` · GTM: `GTM-KX542Z7G`

Use **staging** (`https://skillupshop.codistan.org`) after deploy. Open an incognito window.

## Automated (repo)

```bash
pnpm --filter @skillup/web exec vitest run \
  lib/landing-analytics.test.ts \
  lib/ga4.test.ts \
  app/campaign-landings-analytics.test.ts
```

These assert: first-load `page_view` ownership, TikTok/GA4 once-per-load dedupe, classic `utm_source=tiktok`, and global `CampaignLandingsAnalytics` coverage for any `/landingN`.

## Manual — Realtime

1. Open Tag Assistant or GA4 **Reports → Realtime**.
2. Load:
   - `/landing2?utm=T&package=2&parameter=scotty&payment=jazzcash`
   - `/mainLanding?utm=D&package=default&parameter=default&payment=jazzcash`
3. Confirm events: `page_view`, `landing_view`, `landing_page_view`, `view_item`.
4. Confirm `page_path` is `/landing2` (not only `/en`).
5. Confirm event params include `utm_source=tiktok` (landing2) vs `utm_source=direct` (mainLanding), plus `landing`, `package_id`, `banner_parameter`.

## Manual — Landing Page report

1. GA4 **Reports → Engagement → Landing page** (or Explore with Landing page + Sessions).
2. After data delay (often minutes–hours), expect separate rows for `/landing2`, `/landing3`, … and `/mainLanding`.

## Manual — Traffic Acquisition

1. GA4 **Reports → Acquisition → Traffic acquisition**.
2. Session source should show **tiktok** for `utm=T` landings (not only the short code `T`).
3. Default / direct traffic should not be labeled as TikTok.

## Manual — TikTok Pixel (no duplicates)

1. TikTok Pixel Helper on `/landing2` — expect **one** PageView and **one** ViewContent per load.
2. Hard refresh once — still one of each for that URL in the page session (app dedupes global + page boot).
3. Complete a test subscribe when allowed — one Subscribe with the order id as `event_id`.

## Screenshots to attach for stakeholders

| Shot | Where |
| --- | --- |
| Realtime with `/landing2` page_view | GA4 Realtime |
| Landing page report showing `/landing2` | GA4 Landing page |
| Traffic acquisition with `tiktok` | GA4 Traffic acquisition |
| Pixel Helper single PageView/ViewContent | Chrome extension |

> Code cannot export GA4 console screenshots. Capture these after staging deploy and attach to the ticket.

## Off-session events (Measurement Protocol)

Set `GA4_API_SECRET` on the API (optional `GA4_MEASUREMENT_ID`, default `G-GF9V7B4HSL`). Without the secret, browser events still send and these server events are skipped:

| Webhook | GA4 event |
| --- | --- |
| `payment.completed` with a positive amount | `purchase` (PKR, amount, transaction id) |
| `payment.failed` | `payment_failed` |
| `subscription.renewed` | `renewal_success` |
| `subscription.payment_failed` | `renewal_failed` |

Browser `client_id` / `session_id` are stored on campaign attribution at wallet-link start and attached to these hits. If the cookies were missing, the hit uses `skillup.<userId>`.

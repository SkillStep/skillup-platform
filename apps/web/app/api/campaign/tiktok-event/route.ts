import { NextResponse } from "next/server";

import {
  isTikTokEventsApiConfigured,
  normalizeTikTokEventsApiEventName,
  sendTikTokEventsApiEvent,
} from "../../../../lib/tiktok-events-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type TikTokEventBody = Readonly<{
  event?: string;
  eventId?: string;
  eventTime?: number;
  pageUrl?: string;
  pageReferrer?: string;
  ttclid?: string;
  ttp?: string;
  email?: string;
  phone?: string;
  externalId?: string;
  value?: number;
  currency?: string;
  contentId?: string;
  contentName?: string;
  orderId?: string;
  testEventCode?: string;
}>;

function clientIp(request: Request): string | undefined {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || undefined;
}

/**
 * Browser → SkillUp → TikTok Events API bridge.
 * Same event_id must be used on Pixel `ttq.track(..., { event_id })` for dedupe.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isTikTokEventsApiConfigured()) {
    return NextResponse.json(
      { ok: false, skipped: true, reason: "token_missing" },
      { status: 200 },
    );
  }

  let body: TikTokEventBody = {};
  try {
    body = (await request.json()) as TikTokEventBody;
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid_json" }, { status: 400 });
  }

  const eventRaw = typeof body.event === "string" ? body.event : "";
  const event = normalizeTikTokEventsApiEventName(eventRaw);
  if (!event) {
    return NextResponse.json({ ok: false, reason: "event_not_allowed" }, { status: 400 });
  }

  const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
  if (!eventId || eventId.length > 128) {
    return NextResponse.json({ ok: false, reason: "event_id_invalid" }, { status: 400 });
  }

  const pageUrl =
    typeof body.pageUrl === "string" && body.pageUrl.trim()
      ? body.pageUrl.trim().slice(0, 2048)
      : request.headers.get("referer")?.trim() || "https://skillupshop.codistan.org/";

  const pageReferrer =
    typeof body.pageReferrer === "string" ? body.pageReferrer.trim().slice(0, 2048) : "";
  const testEventCode =
    typeof body.testEventCode === "string" ? body.testEventCode.trim().slice(0, 64) : "";
  const ttclid = typeof body.ttclid === "string" ? body.ttclid.trim().slice(0, 256) : "";
  const ttp = typeof body.ttp === "string" ? body.ttp.trim().slice(0, 256) : "";
  const email = typeof body.email === "string" ? body.email.trim().slice(0, 320) : "";
  const phone = typeof body.phone === "string" ? body.phone.trim().slice(0, 32) : "";
  const externalId =
    typeof body.externalId === "string" ? body.externalId.trim().slice(0, 128) : "";
  const currency = typeof body.currency === "string" ? body.currency.trim().slice(0, 8) : "";
  const contentId = typeof body.contentId === "string" ? body.contentId.trim().slice(0, 128) : "";
  const contentName =
    typeof body.contentName === "string" ? body.contentName.trim().slice(0, 256) : "";
  const orderId = typeof body.orderId === "string" ? body.orderId.trim().slice(0, 128) : "";
  const ip = clientIp(request);
  const userAgent = request.headers.get("user-agent")?.slice(0, 512) ?? "";
  const value =
    typeof body.value === "number" && Number.isFinite(body.value) ? body.value : undefined;

  const result = await sendTikTokEventsApiEvent({
    event,
    eventId,
    ...(typeof body.eventTime === "number" ? { eventTime: body.eventTime } : {}),
    pageUrl,
    ...(pageReferrer ? { pageReferrer } : {}),
    ...(testEventCode ? { testEventCode } : {}),
    user: {
      ...(ttclid ? { ttclid } : {}),
      ...(ttp ? { ttp } : {}),
      ...(ip ? { ip } : {}),
      ...(userAgent ? { userAgent } : {}),
      ...(email ? { email } : {}),
      ...(phone ? { phoneE164: phone } : {}),
      ...(externalId ? { externalId } : {}),
    },
    properties: {
      ...(typeof value === "number" ? { value } : {}),
      ...(currency ? { currency } : {}),
      ...(contentId ? { contentId } : {}),
      ...(contentName ? { contentName } : {}),
      ...(orderId ? { orderId } : {}),
    },
  });

  // Always 200 for analytics bridge (avoid breaking client UX on TikTok outages).
  return NextResponse.json(result, { status: 200 });
}

import { NextResponse } from "next/server";

const apiBaseUrl = process.env["API_BASE_URL"] ?? "http://localhost:3001";

type RouteContext = Readonly<{
  params: Promise<{ parameter: string; slot: string }>;
}>;

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const { parameter, slot } = await context.params;
  if (slot !== "desktop" && slot !== "mobile") {
    return NextResponse.json({ message: "Banner was not found." }, { status: 404 });
  }

  try {
    const upstream = await fetch(
      new URL(
        `/v1/public/landing-campaigns/${encodeURIComponent(parameter)}/banners/${slot}`,
        apiBaseUrl,
      ),
      { cache: "no-store", signal: AbortSignal.timeout(4_000) },
    );
    if (!upstream.ok) {
      return NextResponse.json({ message: "Banner was not found." }, { status: 404 });
    }
    const bytes = await upstream.arrayBuffer();
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "cache-control": "public, max-age=60",
      },
    });
  } catch {
    return NextResponse.json({ message: "Banner was not found." }, { status: 404 });
  }
}

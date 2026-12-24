export type AdminPageRole =
  | "content_editor"
  | "content_reviewer"
  | "publisher"
  | "learner_support"
  | "payment_operator"
  | "analyst"
  | "security_admin";

export type AdminPageSession = Readonly<{
  status: number;
  roles: readonly string[];
}>;

export type AdminPageDecision = "allow" | "unauthenticated" | "forbidden";

function apiBaseUrl(): string {
  return process.env["API_BASE_URL"] ?? "http://127.0.0.1:3001";
}

function apiUrl(path: string): URL {
  const apiBase = apiBaseUrl();
  const base = apiBase.endsWith("/") ? apiBase : `${apiBase}/`;
  return new URL(path.replace(/^\//, ""), base);
}

export function decideAdminPageAccess(
  session: AdminPageSession,
  requiredRole: AdminPageRole,
): AdminPageDecision {
  if (session.status === 401) return "unauthenticated";
  if (session.status !== 200) return "forbidden";
  return session.roles.includes(requiredRole) ? "allow" : "forbidden";
}

export async function readAdminPageSession(
  cookieHeader: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminPageSession> {
  try {
    const init: RequestInit = { method: "GET", cache: "no-store" };
    if (cookieHeader) init.headers = { cookie: cookieHeader };
    const response = await fetchImpl(apiUrl("v1/admin/session"), init);
    if (response.status !== 200) {
      return { status: response.status, roles: [] };
    }

    const payload = (await response.json()) as {
      admin?: { roles?: unknown };
    };
    const roles = Array.isArray(payload.admin?.roles)
      ? payload.admin.roles.filter((role): role is string => typeof role === "string")
      : [];
    return { status: 200, roles };
  } catch {
    return { status: 503, roles: [] };
  }
}

import type { Route } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import {
  type AdminPageRole,
  decideAdminPageAccess,
  readAdminPageSession,
} from "./admin-page-session";
import { withReturnTo } from "./return-to";

export async function currentRequestCookieHeader(): Promise<string> {
  const store = await cookies();
  return store
    .getAll()
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
}

export async function requireAdminPageRole(
  requiredRole: AdminPageRole,
  returnTo: string,
): Promise<void> {
  const session = await readAdminPageSession(await currentRequestCookieHeader());
  const decision = decideAdminPageAccess(session, requiredRole);
  if (decision === "unauthenticated") {
    redirect(withReturnTo("/en/admin/sign-in", returnTo) as Route);
  }
  if (decision !== "allow") notFound();
}

import { safeReturnTo } from "./return-to";

/** Survives JazzCash cross-site return better than sessionStorage. */
export const POST_PREMIUM_RETURN_STORAGE_KEY = "skillup_post_premium_return";

function browserLocalStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** Persist a safe in-app course destination for after Premium subscribe. */
export function rememberPostPremiumReturn(candidate: string): void {
  const destination = safeReturnTo(candidate, "");
  if (!destination) return;
  try {
    browserLocalStorage()?.setItem(POST_PREMIUM_RETURN_STORAGE_KEY, destination);
  } catch {
    // Ignore quota / private mode.
  }
}

export function peekPostPremiumReturn(): string | null {
  try {
    const raw = browserLocalStorage()?.getItem(POST_PREMIUM_RETURN_STORAGE_KEY);
    if (!raw) return null;
    const destination = safeReturnTo(raw, "");
    return destination || null;
  } catch {
    return null;
  }
}

/** Read and clear the stored course destination. */
export function consumePostPremiumReturn(): string | null {
  const destination = peekPostPremiumReturn();
  try {
    browserLocalStorage()?.removeItem(POST_PREMIUM_RETURN_STORAGE_KEY);
  } catch {
    // Ignore storage access failures.
  }
  return destination;
}

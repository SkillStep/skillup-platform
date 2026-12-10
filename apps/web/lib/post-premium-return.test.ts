import { afterEach, describe, expect, it, vi } from "vitest";

import {
  consumePostPremiumReturn,
  POST_PREMIUM_RETURN_STORAGE_KEY,
  peekPostPremiumReturn,
  rememberPostPremiumReturn,
} from "./post-premium-return";

function stubLocalStorage(): Record<string, string> {
  const store: Record<string, string> = {};
  const localStorage = {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      for (const key of Object.keys(store)) delete store[key];
    },
  };
  vi.stubGlobal("window", { localStorage });
  vi.stubGlobal("localStorage", localStorage);
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("post-premium-return storage", () => {
  it("remembers a safe course path and consumes it once", () => {
    const store = stubLocalStorage();
    rememberPostPremiumReturn("/en/paths/interview-workplace-communication");
    expect(peekPostPremiumReturn()).toBe("/en/paths/interview-workplace-communication");
    expect(store[POST_PREMIUM_RETURN_STORAGE_KEY]).toBe(
      "/en/paths/interview-workplace-communication",
    );
    expect(consumePostPremiumReturn()).toBe("/en/paths/interview-workplace-communication");
    expect(peekPostPremiumReturn()).toBeNull();
  });

  it("ignores unsafe destinations", () => {
    stubLocalStorage();
    rememberPostPremiumReturn("https://attacker.example/en/paths/x");
    expect(peekPostPremiumReturn()).toBeNull();
    rememberPostPremiumReturn("/en/sign-up");
    expect(peekPostPremiumReturn()).toBeNull();
  });
});

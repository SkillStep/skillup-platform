import { describe, expect, it } from "vitest";

import {
  hashLearnerPassword,
  isValidLearnerPassword,
  verifyLearnerPassword,
} from "./learner-password.js";

describe("learner password rules", () => {
  it("accepts strong passwords", () => {
    expect(isValidLearnerPassword("Abc@123")).toBe(true);
    expect(isValidLearnerPassword("short")).toBe(false);
    expect(isValidLearnerPassword("alllowercase1!")).toBe(false);
  });

  it("hashes and verifies with scrypt", async () => {
    const stored = await hashLearnerPassword("Abc@123");
    expect(stored.algorithm).toBe("scrypt");
    await expect(verifyLearnerPassword("Abc@123", stored)).resolves.toBe(true);
    await expect(verifyLearnerPassword("Wrong@123", stored)).resolves.toBe(false);
  });
});

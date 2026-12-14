import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { ExpansionPrivateBankSchema } from "../packages/content-schema/dist/index.js";
import { validatePrivateBankRoot } from "./validate-private-assessment-bank.mjs";

const MAX_BYTES = 4 * 1024 * 1024;
function reject() {
  throw new Error("Expansion private preflight rejected; inspect securely.");
}
function readProtected(root, name) {
  const fd = openSync(join(root, name), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const s = fstatSync(fd);
    if (
      !s.isFile() ||
      s.nlink !== 1 ||
      s.size > MAX_BYTES ||
      s.mode & 0o077 ||
      s.uid !== process.getuid()
    ) {
      reject();
    }
    const data = readFileSync(fd);
    if (data.length > MAX_BYTES) reject();
    return data;
  } finally {
    closeSync(fd);
  }
}

// Structural and exact duplicate gate only. Human/semantic approval is deliberately not inferred.
export function loadExpansionPrivateBanks(directory) {
  if (typeof process.getuid !== "function") reject();
  const root = validatePrivateBankRoot(directory);
  const stat = lstatSync(root);
  if (stat.uid !== process.getuid()) reject();
  const files = readdirSync(root)
    .filter((name) => /^[a-z0-9-]+\.expansion\.json$/.test(name))
    .sort();
  if (!files.length || files.length > 60) reject();
  const bankIds = new Set();
  const itemIds = new Set();
  const versionIds = new Set();
  const prompts = new Set();
  const banks = [];
  const drafts = [];
  for (const name of files) {
    const bytes = readProtected(root, name);
    const parsed = ExpansionPrivateBankSchema.safeParse(JSON.parse(bytes.toString("utf8")));
    if (!parsed.success) reject();
    const bank = parsed.data;
    if (bankIds.has(bank.moduleVersionId)) reject();
    bankIds.add(bank.moduleVersionId);
    let primaryMcqs = 0;
    let practicals = 0;
    let alternatives = 0;
    for (const slot of bank.slots) {
      const primary = slot.variants[0]?.item;
      if (primary?.type === "choice") primaryMcqs++;
      if (primary?.type === "written" || primary?.type === "numeric") practicals++;
      alternatives += slot.variants.length - 1;
      for (const { item } of slot.variants) {
        const prompt = item.prompt.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
        if (itemIds.has(item.id) || versionIds.has(item.versionId) || prompts.has(prompt)) reject();
        itemIds.add(item.id);
        versionIds.add(item.versionId);
        prompts.add(prompt);
      }
    }
    drafts.push({ bank, digest: createHash("sha256").update(bytes).digest("hex") });
    banks.push({
      courseSlug: bank.courseSlug,
      moduleVersionId: bank.moduleVersionId,
      primarySlots: bank.slots.length,
      primaryMcqs,
      practicals,
      alternatives,
      privateFileSha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  return {
    summary: { status: "structural_drafts_only", publicationAllowed: false, banks },
    drafts,
  };
}
export function validateExpansionPrivateBanks(directory) {
  return loadExpansionPrivateBanks(directory).summary;
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    const result = validateExpansionPrivateBanks(process.env.AIFS_V2_EXPANSION_PRIVATE_ROOT);
    console.log(JSON.stringify(result));
  } catch {
    console.error("Expansion private preflight rejected; no private content logged.");
    process.exitCode = 1;
  }
}

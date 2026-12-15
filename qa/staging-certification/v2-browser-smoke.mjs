import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { chromium, expect } from "@playwright/test";

if (process.env.APP_ENV !== "test" || process.env.CI !== "true") {
  throw new Error("Synthetic browser rehearsal requires CI test mode.");
}
const root = new URL("../../", import.meta.url);
const require = createRequire(new URL("package.json", root));
const tsxRequire = createRequire(require.resolve("tsx"));
const { build } = tsxRequire("esbuild");
const web = fileURLToPath(new URL("apps/web/", root));
const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const bundle = await build({
  stdin: {
    contents: `import { createRoot } from "react-dom/client";
      import { V2AssessmentEntry } from "./lib/v2-assessment/v2-assessment-entry";
      import { V2ReviewerDashboard } from "./lib/v2-assessment/v2-review-dashboard";
      import { ExpansionCoursePanel } from "./lib/v2-assessment/expansion-course-panel";
      createRoot(document.getElementById("root")).render(
        location.pathname.endsWith("/review") ? <V2ReviewerDashboard expansion={location.pathname === "/expansion/review"} /> :
          location.pathname === "/expansion" ? <ExpansionCoursePanel slug="synthetic-course" modules={[{id:"${id}", title:"Synthetic module"}]} /> :
          <V2AssessmentEntry moduleId="${id}" locale="en" />
      );`,
    resolveDir: web,
    loader: "tsx",
  },
  bundle: true,
  write: false,
  platform: "browser",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});
const html =
  '<!doctype html><html lang="en"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>Synthetic V2 browser smoke</title><div id="root"></div><script src="/bundle.js"></script>';
const server = createServer((request, response) => {
  response.setHeader("cache-control", "no-store");
  if (request.url === "/bundle.js") {
    response.setHeader("content-type", "application/javascript");
    response.end(bundle.outputFiles[0].contents);
  } else if (
    request.url === "/" ||
    request.url === "/review" ||
    request.url === "/expansion/review" ||
    request.url === "/expansion"
  ) {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(html);
  } else {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;

function sessionFixture() {
  return {
    sessionId: id,
    assessmentVersionId: id,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    maximum: 150,
    earned: 0,
    complete: false,
    passed: null,
    pendingAttempts: 0,
    items: Array.from({ length: 12 }, (_, ordinal) => ({
      itemId: `e8007c13-8e30-432e-91b4-${String(ordinal).padStart(12, "0")}`,
      ordinal,
      prompt: `Synthetic scenario ${ordinal + 1}`,
      points: ordinal < 10 ? 10 : 25,
      attemptsUsed: 0,
      bestPoints: null,
      pending: false,
      ...(ordinal < 10
        ? {
            type: "choice",
            options: ["a", "b", "c", "d"].map((key) => ({ id: key, label: `Option ${key}` })),
            selectionLimit: 1,
          }
        : ordinal === 10
          ? { type: "written", maxLength: 500 }
          : { type: "numeric", unit: "PKR" }),
    })),
  };
}

async function learner(page) {
  const snapshot = sessionFixture();
  const requests = [];
  await page.route("**/api/v1/assessments/v2/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith("/submissions")) {
      requests.push(request.postDataJSON());
      if (requests.length === 1) {
        await route.fulfill({ status: 503 });
        return;
      }
      snapshot.items[0].attemptsUsed = 1;
      snapshot.items[0].bestPoints = 10;
      snapshot.earned = 10;
      await route.fulfill({
        json: { attemptId: id, status: "settled", awardedPoints: 10, maxPoints: 10 },
      });
      return;
    }
    await route.fulfill({ json: snapshot });
  });
  await page.goto(origin);
  await page.getByRole("button", { name: "Start or resume assessment" }).click();
  await expect(page.getByRole("heading", { name: "Module assessment" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit response" })).toBeDisabled();
  await page.getByRole("radio", { name: "Option a" }).check();
  await page.getByRole("button", { name: "Submit response" }).click();
  await expect(page.getByRole("button", { name: "Retry submission" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
  await page.getByRole("button", { name: "Retry submission" }).click();
  await expect(page.getByText("Score: 10 / 150")).toBeVisible();
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests.length, 2);
  for (let i = 0; i < 10; i++) {
    await page.getByRole("button", { name: "Next" }).click();
  }
  await expect(page.getByRole("textbox", { name: /Written response/ })).toBeVisible();
  await page.getByRole("textbox", { name: /Written response/ }).fill("Synthetic answer");
  await expect(page.getByRole("button", { name: "Submit response" })).toBeEnabled();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("textbox", { name: "Answer (PKR)" }).fill("invalid");
  await expect(page.getByRole("button", { name: "Submit response" })).toBeDisabled();
  await page.getByRole("textbox", { name: "Answer (PKR)" }).fill("20.05");
  await expect(page.getByRole("button", { name: "Submit response" })).toBeEnabled();
}

async function expansionLearner(page) {
  const score = { earned: 0, maximum: 150, complete: false, scoreOutOf100: 0, passed: null };
  const options = ["a", "b", "c", "d"].map((key) => ({ id: key, label: "Option " + key }));
  const definitions = [
    { type: "choice", prompt: "Choose one option", options, selectionLimit: 1 },
    { type: "numeric", prompt: "Enter amount", unit: "PKR" },
    { type: "written", prompt: "Explain decision", maxLength: 500 },
  ];
  let index = 0;
  const submissions = [];
  const committed = new Set();
  let interruptRead = false;
  function snapshot() {
    return {
      runId: id,
      state: "active",
      unlockAt: null,
      score,
      next: definitions[index]
        ? {
            slotId: "slot-" + index,
            variantId: "variant-" + index,
            definition: definitions[index],
            attemptsRemaining: 2,
            hint: null,
          }
        : null,
    };
  }
  await page.route("**/api/v1/assessments/expansion/**", async (route) => {
    const request = route.request();
    if (request.url().includes("/courses/")) {
      await route.fulfill({
        json: {
          modules: [{ moduleId: id, state: "not_started", score: null, unlockAt: null }],
          courseResult: { score: null, passed: null },
        },
      });
    } else if (request.url().endsWith("/submissions")) {
      const body = request.postDataJSON();
      submissions.push(body);
      if (!committed.has(body.requestKey)) {
        committed.add(body.requestKey);
        index++;
        if (index === 1) {
          // Simulate loss of the response after the server committed the request.
          await route.abort("failed");
          return;
        }
        if (index === 2) interruptRead = true;
      }
      await route.fulfill({ json: { state: "recorded" } });
    } else {
      if (interruptRead) {
        interruptRead = false;
        await route.fulfill({ status: 503 });
        return;
      }
      await route.fulfill({ json: snapshot() });
    }
  });
  await page.goto(origin + "/expansion");
  const start = page.getByRole("button", { name: /Synthetic module/ });
  await expect(start).toBeVisible();
  await start.focus();
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Choose one option" })).toBeVisible();
  const submit = page.getByRole("button", { name: "Submit response" });
  await expect(submit).toBeDisabled();
  const option = page.getByRole("radio", { name: "Option a" });
  await option.focus();
  await expect(option).toBeFocused();
  await page.keyboard.press("Space");
  await expect(option).toBeChecked();
  await submit.click();
  const retry = page.getByRole("button", { name: "Retry same response" });
  await expect(retry).toBeEnabled();
  await expect(
    page.getByRole("status").filter({ hasText: "Request could not be confirmed" }),
  ).toBeVisible();
  await retry.click();
  const amount = page.getByRole("textbox", { name: "Answer (PKR)" });
  await expect(amount).toBeVisible();
  assert.deepEqual(submissions[0], submissions[1]);
  for (const invalid of ["invalid", "1e3", "1.1234567"]) {
    await amount.fill(invalid);
    await expect(submit).toBeDisabled();
  }
  await amount.fill("20.05");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(retry).toBeEnabled();
  await retry.click();
  const written = page.getByRole("textbox", { name: "Written response" });
  await expect(written).toBeVisible();
  await written.fill("   ");
  await expect(submit).toBeDisabled();
  await written.fill("Synthetic written response");
  await submit.click();
  await expect(page.getByText(/Written submissions await review/)).toBeVisible();
  assert.deepEqual(submissions[2], submissions[3]);
  assert.equal(submissions.length, 5);
  assert.equal(committed.size, 3);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

async function reviewer(page, expansion = false) {
  const job = {
    attemptId: id,
    evaluatorVersion: "synthetic-only",
    reviewMode: expansion ? "manual_fallback" : "advisory_review",
  };
  const criteria = ["accuracy", "reasoning", "completeness", "practical_relevance", "clarity"];
  const detail = {
    ...job,
    prompt: "Synthetic workplace review scenario.",
    response: "Synthetic learner response.",
    reference: "Synthetic reference.",
    anchors: Object.fromEntries(
      criteria.map((key) => [
        key,
        expansion
          ? Array.from({ length: 6 }, (_, n) => `Synthetic ${key} anchor ${n}`)
          : ["0: none", "3: partial", "5: full"],
      ]),
    ),
  };
  let requests = 0;
  const pattern = `**/api/v1/assessments/${expansion ? "expansion" : "v2"}/reviews**`;
  await page.route(pattern, async (route) => {
    const request = route.request();
    if (request.url().endsWith(expansion ? "/settle" : "/settlement")) {
      requests++;
      assert.deepEqual(request.postDataJSON(), {
        evaluatorVersion: "synthetic-only",
        criteria: Object.fromEntries(criteria.map((key) => [key, 4])),
      });
      await route.fulfill({
        json: { attemptId: id, awardedPoints: 20, maxPoints: 25, status: "settled" },
      });
    } else {
      await route.fulfill({ json: request.url().endsWith(id) ? detail : [job] });
    }
  });
  await page.goto(`${origin}${expansion ? "/expansion" : ""}/review`);
  const reload = page.getByRole("button", { name: "Reload review queue" });
  if (expansion) {
    await reload.focus();
    await expect(reload).toBeFocused();
    await page.keyboard.press("Enter");
  } else {
    await reload.click();
  }
  await page.getByRole("button", { name: expansion ? /Manual review/ : /Advisory review/ }).click();
  await expect(page.getByText(detail.response)).toBeVisible();
  if (expansion) {
    await expect(page.getByText("0: Synthetic accuracy anchor 0")).toBeVisible();
    await expect(page.getByText("5: Synthetic accuracy anchor 5")).toBeVisible();
  }
  const submit = page.getByRole("button", { name: "Confirm final settlement" });
  await expect(submit).toBeDisabled();
  for (const key of criteria) {
    const field = page.getByRole("combobox", { name: key.replaceAll("_", " "), exact: true });
    await expect(field).toBeVisible();
    await field.selectOption("4");
  }
  await expect(submit).toBeDisabled();
  const confirmation = page.getByRole("checkbox", { name: /independently reviewed/ });
  if (expansion) {
    await confirmation.focus();
    await expect(confirmation).toBeFocused();
    await page.keyboard.press("Space");
    await expect(confirmation).toBeChecked();
  } else {
    await confirmation.check();
  }
  await submit.click();
  await expect(page.getByRole("status")).toHaveText("Review recorded: 20/25 points.");
  await expect(page.getByText(detail.response)).toHaveCount(0);
  assert.equal(requests, 1);
}

try {
  browser = await chromium.launch({ headless: true });
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
  ]) {
    const context = await browser.newContext({ viewport });
    try {
      const page = await context.newPage();
      await learner(page);
      await page.unrouteAll({ behavior: "wait" });
      await reviewer(page);
      await page.unrouteAll({ behavior: "wait" });
      await reviewer(page, true);
      await page.unrouteAll({ behavior: "wait" });
      await expansionLearner(page);
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    } finally {
      await context.close();
    }
  }
  console.log("V2 synthetic Chromium flows passed on desktop, mobile and tablet.");
  console.log(
    "Expansion learner keyboard, labeled inputs, invalid numeric and replay smoke passed.",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}

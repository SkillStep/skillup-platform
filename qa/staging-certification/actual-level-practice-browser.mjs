// Browser UAT of actual content in local real Next.js/Fastify/PostgreSQL fixture.
// Never stores screenshots/traces/answers, never allows external browser network.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import {
  phaseOne,
  skillCount,
  levelCount,
  map,
  sourceLevels,
  responseFor,
  assertNoKeys,
  webURL,
  digest,
  request,
} from "./actual-level-practice-helpers.mjs";
const viewport = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 360, height: 800 },
  tablet: { width: 768, height: 1024 },
};
const browser = await chromium.launch({ headless: true });
const onePerSkill = [...new Map(map.levels.map((l) => [l.sourceSkill, l])).values()];
assert.equal(onePerSkill.length, skillCount);
const sampleCases = [
  { level: onePerSkill[0], mode: "desktop", audit: true },
  { level: onePerSkill[0], mode: "mobile", audit: true },
  { level: onePerSkill[0], mode: "tablet", audit: true },
  ...onePerSkill
    .slice(1)
    .map((level, i) => ({ level, mode: ["desktop", "mobile", "tablet"][i % 3], audit: false })),
];
const full = process.env.QA_FULL_BROWSER === "1";
const selectedViewport = process.env.QA_BROWSER_VIEWPORT;
const shard = Number(process.env.QA_BROWSER_SHARD ?? 0),
  shards = Number(process.env.QA_BROWSER_SHARDS ?? 3);
if (full) {
  assert.ok(Object.hasOwn(viewport, selectedViewport));
  assert.equal(shards, 3);
  assert.ok(Number.isInteger(shard) && shard >= 0 && shard < shards);
}
const cases = full
  ? map.levels
      .map((level, index) => ({ level, index, mode: selectedViewport, audit: true }))
      .filter((c) => c.index % shards === shard)
  : sampleCases;
let caseNo = 0,
  questions = 0,
  correct = 0,
  wrong = 0,
  feedbackFocus = 0,
  resumes = 0,
  keyboardControls = 0,
  axeChecks = 0,
  layoutChecks = 0,
  complete = 0;
const byViewport = { desktop: [], mobile: [], tablet: [] },
  formats = new Set(),
  visitedSkills = new Set(),
  auditTypes = new Set();
let stage = "initial";
async function noOverflow(page) {
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
    "Horizontal overflow",
  );
  layoutChecks++;
}
async function checkAxe(page, kind, mode) {
  const key = (full ? caseNo + ":" : "") + mode + ":" + kind;
  if (auditTypes.has(key)) return;
  if (!(await page.evaluate(() => !!window.axe)))
    await page.addScriptTag({ path: process.env.QA_AXE_SCRIPT });
  const v = await page.evaluate(async () => ({
    violations: (
      await window.axe.run("main", {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      })
    ).violations.map((x) => ({ id: x.id, impact: x.impact, count: x.nodes.length })),
  }));
  if (v.violations.length) {
    console.error("Accessibility rule violations", mode, kind, JSON.stringify(v.violations));
    throw Error("Accessibility rule violations");
  }
  auditTypes.add(key);
  axeChecks++;
}
async function activate(locator) {
  await locator.focus();
  await locator.press("Enter");
  keyboardControls++;
}
async function fillAnswer(page, current, response) {
  switch (current.type) {
    case "multiple_choice":
    case "scenario":
    case "true_false": {
      const value = response.selectedOptionKeys?.[0] ?? response.selectedOptionKey;
      const control = page.locator('input[name="challenge-answer"][value="' + value + '"]');
      assert.equal(await control.count(), 1);
      await control.focus();
      await control.press("Space");
      assert.equal(await control.isChecked(), true);
      keyboardControls++;
      break;
    }
    case "ordering": {
      const desired = response.orderedOptionKeys;
      const orderList = page.getByRole("list", { name: "Answer order" });
      // Track UI order using the labeled move buttons, not hidden answer attributes.
      const readOrder = async () =>
        orderList
          .locator("li button:first-child")
          .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label").slice(5, -3)));
      for (let target = 0; target < desired.length; target++) {
        const label = current.options.find((o) => o.key === desired[target]).label;
        let order = await readOrder(),
          pos = order.indexOf(label);
        assert.ok(pos >= 0);
        while (pos > target) {
          const button = page.getByRole("button", { name: "Move " + label + " up", exact: true });
          await activate(button);
          order = await readOrder();
          const next = order.indexOf(label);
          assert.equal(next, pos - 1);
          pos = next;
        }
      }
      assert.deepEqual(
        await readOrder(),
        desired.map((k) => current.options.find((o) => o.key === k).label),
      );
      break;
    }
    case "matching": {
      for (const pair of response.matches) {
        const select = page.locator('select[id="match-' + pair.leftKey + '"]');
        assert.equal(await select.count(), 1);
        await select.focus();
        // Test actual native keyboard selection; use Home/ArrowDown with disabled options skipped.
        await select.press("Home");
        for (
          let i = 0;
          i < current.right.length + 2 && (await select.inputValue()) !== pair.rightKey;
          i++
        )
          await select.press("ArrowDown");
        if ((await select.inputValue()) !== pair.rightKey) {
          // Some Chromium native dropdowns require committing via Enter.
          await select.press("Enter");
        }
        assert.equal(
          await select.inputValue(),
          pair.rightKey,
          "Native keyboard match selection failed",
        );
        keyboardControls++;
      }
      break;
    }
    case "fill_blank":
    case "short_response": {
      const field = page.getByRole("textbox", {
        name: current.type === "fill_blank" ? "Your answer" : "Your response",
      });
      await field.focus();
      await field.fill(response.value);
      assert.equal(await field.inputValue(), response.value);
      keyboardControls++;
      if (current.type === "short_response")
        assert.ok((await field.getAttribute("aria-describedby")).includes("short-response-notice"));
      break;
    }
    default:
      throw Error("Unknown control");
  }
}
async function answer(page, current, response) {
  await fillAnswer(page, current, response);
  const button = page.getByRole("button", { name: "Check answer", exact: true });
  await button.waitFor({ state: "visible" });
  assert.equal(await button.isEnabled(), true);
  const responsePromise = page.waitForResponse(
    (r) => r.url().includes("/submissions") && r.request().method() === "POST",
  );
  await activate(button);
  const res = await responsePromise;
  assert.equal(res.status(), 200);
  return res.json();
}
async function crossDeviceRecovery() {
  const user = map.users.recovery,
    level = map.levels[0],
    src = sourceLevels.get(level.sourceLevelId),
    url = webURL + "/en/learn/" + level.levelId;
  const make = async (mode) => {
    const context = await browser.newContext({
      viewport: viewport[mode],
      reducedMotion: "reduce",
      isMobile: mode === "mobile",
      hasTouch: mode === "mobile",
    });
    await context.route("**/*", (r) =>
      new URL(r.request().url()).origin === webURL ? r.continue() : r.abort(),
    );
    await context.addCookies([
      { name: "skillup_session", value: user.token, url: webURL, httpOnly: true, sameSite: "Lax" },
    ]);
    const page = await context.newPage();
    const started = page.waitForResponse(
      (r) =>
        r.url().includes("/gameplay/levels/" + level.levelId + "/sessions") &&
        r.request().method() === "POST",
    );
    await page.goto(url);
    const sr = await started;
    assert.equal(sr.status(), 201);
    const session = await sr.json();
    await page.locator("#challenge-title").waitFor({ state: "visible" });
    return { context, page, session };
  };
  const desktop = await make("desktop"),
    path = "/v1/gameplay/sessions/" + desktop.session.id;
  const sessionCookie = user.token;
  async function transportFailure(device, current, q, afterCommit) {
    const page = device.page;
    let sent = null,
      intercepted = 0;
    const matcher = "**/gameplay/sessions/*/submissions";
    const routeHandler = async (route) => {
      intercepted++;
      sent = route.request().postDataJSON();
      if (afterCommit) {
        const committed = await route.fetch();
        assert.equal(committed.status(), 200);
      }
      await route.abort("failed");
    };
    await page.route(matcher, routeHandler, { times: 1 });
    await fillAnswer(page, current, responseFor(q, true));
    await activate(page.getByRole("button", { name: "Check answer", exact: true }));
    const retry = page.getByRole("button", { name: "Retry same answer", exact: true });
    await retry.waitFor({ state: "visible" });
    assert.equal(intercepted, 1);
    assert.ok(sent?.idempotencyKey);
    const observed = await request(path, { token: sessionCookie });
    assert.equal(observed.awardedPoints, device.session.awardedPoints + (afterCommit ? 10 : 0));
    let repeated;
    const listener = (r) => {
      if (r.url().includes("/submissions") && r.method() === "POST") repeated = r.postDataJSON();
    };
    page.on("request", listener);
    const received = page.waitForResponse(
      (r) => r.url().includes("/submissions") && r.request().method() === "POST",
    );
    await activate(retry);
    const res = await received;
    assert.equal(res.status(), 200);
    const result = await res.json();
    page.off("request", listener);
    assert.deepEqual(repeated, sent);
    assert.equal(result.result.attemptNumber, 1);
    assert.equal(result.result.status, "correct");
    assert.equal(result.session.awardedPoints, device.session.awardedPoints + 10);
    const feedback = page.locator('div[role="status"][tabindex="-1"]');
    await feedback.waitFor({ state: "visible" });
    await activate(feedback.getByRole("button"));
    await page.locator("#challenge-title").waitFor({ state: "visible" });
    device.session = result.session;
    return result;
  }
  try {
    stage = "network lost response after DB commit";
    await transportFailure(desktop, desktop.session.currentChallenge, src.challenges[0], true);
    stage = "second independent device restore";
    const phone = await make("mobile");
    assert.equal(phone.session.id, desktop.session.id);
    assert.deepEqual(phone.session.currentChallenge, desktop.session.currentChallenge);
    assert.equal(phone.session.awardedPoints, 10);
    try {
      stage = "network drop before API send";
      await transportFailure(phone, phone.session.currentChallenge, src.challenges[1], false);
      stage = "stale desktop submission and automatic progress recovery";
      await fillAnswer(
        desktop.page,
        desktop.session.currentChallenge,
        responseFor(src.challenges[1], true),
      );
      const stale = desktop.page.waitForResponse(
        (r) => r.url().includes("/submissions") && r.request().method() === "POST",
      );
      await activate(desktop.page.getByRole("button", { name: "Check answer", exact: true }));
      assert.equal((await stale).status(), 409);
      await desktop.page
        .getByText("Your saved progress has been refreshed. Continue with the current challenge.", {
          exact: true,
        })
        .waitFor({ state: "visible" });
      await desktop.page.waitForFunction(
        () => document.activeElement === document.getElementById("challenge-title"),
      );
      assert.equal(
        await desktop.page.locator("#challenge-title").textContent(),
        src.challenges[2].prompt,
      );
      const actual = await request(path, { token: sessionCookie });
      assert.equal(actual.awardedPoints, 20);
      assert.equal(actual.currentChallenge.id, src.challenges[2].id);
      assert.equal(actual.attemptsUsed, 0);
      stage = "second device continued";
      const third = await answer(
        desktop.page,
        actual.currentChallenge,
        responseFor(src.challenges[2], true),
      );
      assert.equal(third.result.attemptNumber, 1);
      assert.equal(third.session.awardedPoints, 30);
      console.log(
        JSON.stringify({
          status: "PASS",
          networkRecovery: {
            lostAfterCommit: 1,
            dropBeforeSend: 1,
            identicalIdempotencyKeys: 2,
            independentDeviceRestore: 1,
            staleConflictRefresh: 1,
            advancedWithoutDuplicate: 1,
            verifiedScore: 30,
          },
        }),
      );
      return {
        lostAfterCommit: 1,
        dropBeforeSend: 1,
        identicalIdempotencyKeys: 2,
        independentDeviceRestore: 1,
        staleConflictRefresh: 1,
        advancedWithoutDuplicate: 1,
        verifiedScore: 30,
      };
    } finally {
      await phone.context.close();
    }
  } finally {
    await desktop.context.close();
  }
}
try {
  // Guest negative test uses real frontend auth redirect, no account or OTP service.
  const guest = await browser.newContext({ viewport: viewport.desktop });
  await guest.route("**/*", (r) =>
    new URL(r.request().url()).origin === webURL ? r.continue() : r.abort(),
  );
  const gp = await guest.newPage();
  await gp.goto(webURL + "/en/learn/" + map.levels[0].levelId);
  await gp.waitForURL(/\/en\/sign-in/, { timeout: 30000 });
  await guest.close();
  if (phaseOne && !full) {
    stage = "phase-one path navigation";
    const context = await browser.newContext({ viewport: viewport.mobile });
    const page = await context.newPage();
    let assessmentRequests = 0;
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.pathname.includes("/assessments/expansion")) assessmentRequests++;
      return u.origin === webURL ? route.continue() : route.abort();
    });
    await context.addCookies([
      {
        name: "skillup_session",
        value: map.users.mobile.token,
        url: webURL,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    for (const level of onePerSkill) {
      const res = await page.goto(webURL + "/en/paths/" + level.sourceSkill);
      assert.equal(res.status(), 200);
      await page.locator("#path-title").waitFor({ state: "visible" });
      const wanted = map.levels
        .filter((l) => l.sourceSkill === level.sourceSkill)
        .map((l) => "/en/learn/" + l.levelId);
      const links = await page
        .locator('ol ol a[href*="/learn/"]')
        .evaluateAll((nodes) => nodes.map((el) => el.getAttribute("href")));
      assert.deepEqual(links.sort(), wanted.sort());
      assert.equal(await page.locator("ol > li > strong").count(), 6);
      assert.equal(await page.getByText(/Module assessments|manual review/i).count(), 0);
      await noOverflow(page);
    }
    assert.equal(assessmentRequests, 0);
    await context.close();
    console.log(
      JSON.stringify({
        pathNavigation: "PASS",
        skills: 6,
        modules: 36,
        levelLinks: 138,
        assessmentRequests,
      }),
    );
  }
  for (const test of cases) {
    caseNo++;
    stage = "browser case " + caseNo + " " + test.mode;
    const { level, mode, audit } = test,
      src = sourceLevels.get(level.sourceLevelId);
    const context = await browser.newContext({
      viewport: viewport[mode],
      reducedMotion: "reduce",
      isMobile: mode === "mobile",
      hasTouch: mode !== "desktop",
    });
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url());
      return u.origin === webURL ? route.continue() : route.abort();
    });
    await context.addCookies([
      {
        name: "skillup_session",
        value: map.users[mode].token,
        url: webURL,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await context.newPage();
    const start = page.waitForResponse(
      (r) =>
        r.url().includes("/gameplay/levels/" + level.levelId + "/sessions") &&
        r.request().method() === "POST",
    );
    await page.goto(webURL + "/en/learn/" + level.levelId);
    const sr = await start;
    assert.equal(sr.status(), 201);
    let session = await sr.json();
    assert.equal(session.levelVersionId, level.versionId);
    for (const [i, q] of src.challenges.entries()) {
      stage = "browser " + caseNo + " question " + (i + 1) + " " + q.type;
      let current = session.currentChallenge;
      assert.equal(current.id, q.id);
      assertNoKeys(current);
      await page.locator("#challenge-title").waitFor({ state: "visible" });
      assert.equal(await page.locator("#challenge-title").textContent(), q.prompt);
      if (phaseOne) {
        assert.equal(session.skillSlug, level.sourceSkill);
        assert.equal(session.challengeCount, 10);
        assert.equal(
          await page
            .locator("details summary")
            .filter({ hasText: /^Lesson:/ })
            .count(),
          0,
        );
        assert.ok(
          await page.getByText("Challenge " + (i + 1) + " of 10", { exact: true }).isVisible(),
        );
        assert.ok(await page.getByText(10 * i + " out of 100 points", { exact: true }).isVisible());
        const bar = page.getByRole("progressbar", { name: "Challenges completed in this level" });
        assert.equal(await bar.getAttribute("aria-valuemax"), "10");
        assert.equal(await bar.getAttribute("aria-valuenow"), String(i));
      }
      await noOverflow(page);
      if (audit) await checkAxe(page, full ? "question-" + (i + 1) + "-" + q.type : q.type, mode);
      const checkFeedback = async (expected) => {
        const feedback = page.locator('div[role="status"][tabindex="-1"]');
        await feedback.waitFor({ state: "visible" });
        assert.ok(await feedback.getByText(expected, { exact: true }).isVisible());
        await page.waitForFunction(
          () =>
            document.activeElement === document.querySelector('div[role="status"][tabindex="-1"]'),
        );
        feedbackFocus++;
        if (phaseOne) {
          // Some AI workflow lessons explicitly teach manual review. Check the
          // grading status and award separately from the authored answer text.
          const explanation = feedback.locator("p").nth(1);
          const content = await explanation.textContent();
          assert.ok(content.startsWith("Expected answer: ") && content.endsWith(q.explanation));
          assert.equal(
            await feedback.locator("p").nth(2).textContent(),
            (expected === "Correct" ? "10" : "0") + " of 10 points awarded.",
          );
          const controls = (await feedback.textContent()).replace(content, "");
          assert.ok(
            !/manual review|saved for review|points points|awaiting review/i.test(controls),
          );
          assert.equal(
            await page
              .getByRole("progressbar", { name: "Challenges completed in this level" })
              .getAttribute("aria-valuenow"),
            String(i + Number(expected === "Correct")),
          );
        }
        assert.ok((await feedback.textContent()).length > 30);
        await noOverflow(page);
        if (audit) await checkAxe(page, full ? "feedback-" + expected : "feedback", mode);
        return feedback.getByRole("button");
      };
      if (audit && (!full || i === test.index % 10)) {
        const incorrect = await answer(page, current, responseFor(q, false));
        assert.equal(incorrect.result.status, "incorrect");
        assert.equal(incorrect.result.retryAllowed, true);
        assert.equal(incorrect.result.awardedPoints, 0);
        wrong++;
        const retry = await checkFeedback("Not quite — try again");
        assert.equal(await retry.textContent(), "Try again");
        await activate(retry);
        await page.locator("#challenge-title").waitFor({ state: "visible" });
        await page.waitForFunction(
          () => document.activeElement === document.getElementById("challenge-title"),
        );
        session = incorrect.session;
        current = session.currentChallenge;
      }
      const done = await answer(page, current, responseFor(q, true));
      assert.equal(done.result.status, "correct");
      assert.equal(done.result.awardedPoints, 10);
      correct++;
      questions++;
      formats.add(q.type);
      byViewport[mode].push(q.type);
      session = done.session;
      const next = await checkFeedback("Correct");
      await activate(next);
      if (i < 9) {
        await page.locator("#challenge-title").waitFor({ state: "visible" });
        await page.waitForFunction(
          () => document.activeElement === document.getElementById("challenge-title"),
        );
        if (i === 3) {
          const restore = page.waitForResponse(
            (r) =>
              r.url().includes("/gameplay/sessions/" + session.id) &&
              r.request().method() === "GET",
          );
          await page.reload();
          const rv = await restore;
          assert.equal(rv.status(), 200);
          const restored = await rv.json();
          assert.equal(restored.id, session.id);
          assert.deepEqual(restored.currentChallenge, session.currentChallenge);
          assert.equal(restored.awardedPoints, session.awardedPoints);
          resumes++;
        }
      }
    }
    assert.equal(session.state, "completed");
    assert.equal(session.awardedPoints, 100);
    const finish = page.getByRole("heading", { name: "You finished this practice level." });
    await finish.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => document.activeElement?.textContent === "You finished this practice level.",
    );
    assert.ok(await page.getByText("100 out of 100 points", { exact: true }).isVisible());
    await noOverflow(page);
    if (audit) await checkAxe(page, "completion", mode);
    complete++;
    visitedSkills.add(level.sourceSkill);
    await context.close();
    if (full && complete % 10 === 0)
      console.log(
        JSON.stringify({
          viewport: selectedViewport,
          shard,
          completed: complete,
          expected: cases.length,
        }),
      );
  }
  assert.equal(complete, cases.length);
  assert.equal(questions, 10 * cases.length);
  assert.equal(formats.size, 7);
  assert.equal(visitedSkills.size, skillCount);
  if (full) {
    assert.equal(cases.length, levelCount / shards);
    assert.equal(wrong, cases.length);
    assert.equal(axeChecks, 13 * cases.length);
    assert.equal(resumes, cases.length);
    assert.equal(new Set(byViewport[selectedViewport]).size, 7);
  } else for (const types of Object.values(byViewport)) assert.equal(new Set(types).size, 7);
  const recovery = full ? null : await crossDeviceRecovery();
  const report = {
    status: "PASS",
    digest,
    recovery,
    mode: full ? "complete-shard" : "sample",
    shard: full ? shard : null,
    viewport: full ? selectedViewport : null,
    assignedLevelIndexes: full ? cases.map((c) => c.index) : undefined,
    actualQuestionInteractions: questions,
    correct,
    wrong,
    completedLevels: complete,
    skills: visitedSkills.size,
    formatCoverage: formats.size,
    viewports: Object.fromEntries(Object.entries(byViewport).map(([v, t]) => [v, new Set(t).size])),
    feedbackFocus,
    keyboardControls,
    resumes,
    axeChecks,
    layoutChecks,
    guestRedirect: true,
    limitations: [
      "Automated Chromium keyboard and WCAG rule checks, not manual assistive technology certification.",
      full
        ? "Aggregate all shards before claiming complete viewport coverage."
        : "One level per skill plus two additional viewport checks.",
    ],
  };
  writeFileSync(process.env.QA_BROWSER_REPORT, JSON.stringify(report));
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(
    "Browser rehearsal failed",
    stage,
    error?.name ?? "unknown",
    error?.message?.startsWith("Accessibility") ? error.message : "control or assertion failure",
    error?.stack?.match(/actual-level-practice-browser\.mjs:\d+:\d+/g)?.slice(0, 2),
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}

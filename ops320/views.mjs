// Run from qa/staging-certification. Only these two ephemeral users may play.
import {chromium,request} from "@playwright/test";
import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {loadBank} from "../../tools/level-practice-scope.mjs";
import {stableId} from "../../tools/level-practice-preflight.mjs";
import {setTimeout as delay} from "node:timers/promises";
const webURL="https://skillupshop.codistan.org";
const {WORK,STAGING_WEB_URL,GITHUB_REPOSITORY,GITHUB_RUN_ID,GITHUB_RUN_ATTEMPT}=process.env;
assert.equal(webURL,STAGING_WEB_URL);
assert.equal(GITHUB_REPOSITORY,"SkillStep/skillup-platform");
assert.equal(WORK,"/dev/shm/qa320-"+GITHUB_RUN_ID+"-"+GITHUB_RUN_ATTEMPT);
const fixtures=JSON.parse(readFileSync(WORK+"/qa.json"));
const {levels,digest}=loadBank(WORK+"/bank",false);
assert.equal(digest,"e327786f475d563526b82f06449b38354dd1c77647717ccf87b5bb8b6d3a15cb");
const phaseOne=loadBank(WORK+"/bank",true);
const previous=new Set(phaseOne.levels.map(l=>l.levelId));
const versionOf=l=>stableId(previous.has(l.levelId)?phaseOne.digest:digest,l.levelId,"draft-level");
const viewport={desktop:{width:1440,height:900},mobile:{width:360,height:800}};
const selected=new Map(levels.map(l=>[l.levelId,l]));
const skills=[...new Set(levels.map(l=>l.skill))];
const legacyLevel=levels.find(l=>l.skill==="applied-ai-workflows")??levels[0];
let keyboardControls=0,layoutChecks=0,slot=0;
function status(r,n){if(r.status()!==n)throw Error("HTTP "+r.status());}
function sanitized(e){
 return {category:e.message?.match(/^HTTP [0-9]+|^net::[A-Z_]+|^Timeout|^Horizontal overflow/)?.[0]||e.name||"failed",line:e.stack?.match(/phase-one-views.mjs:(\d+)/)?.[1]};
}
async function setup(f,before){
 assert.match(f.phone,/^\+92399[0-9]{7}$/);
 const api=await request.newContext({baseURL:webURL,extraHTTPHeaders:{origin:webURL},timeout:20000});
 try{
  const login=await api.post("/api/v1/auth/password/login",{data:{phone:f.phone,password:f.password},maxRedirects:0});
  status(login,200);
  assert.ok((await api.storageState()).cookies.some(c=>c.secure&&c.httpOnly&&c.domain==="skillupshop.codistan.org"));
  if(before && f.mode==="desktop"){
   const started=await api.post("/api/v1/gameplay/levels/"+legacyLevel.levelId+"/sessions",{data:{locale:"en"},maxRedirects:0});
   status(started,201);
   const s=await started.json();assert.ok([2,3].includes(s.challengeCount));
   writeFileSync(WORK+"/old-session",s.id);
   console.log("Confirmed saved legacy session on the new build before content cutover");
  }
  await api.storageState({path:WORK+"/"+f.mode+".state"});
  console.log("Dedicated "+f.mode+" staging QA login verified");
 }finally{await api.dispose()}
}
const blocked = new Set([
  "privateEvaluation",
  "private_evaluation",
  "acceptedAnswers",
  "correctOptionKeys",
  "correctOptionKey",
  "correctPairs",
  "correctOrder",
  "alternativeOrders",
  "negativeExamples",
]);
function assertNoKeys(x) {
  if (x && typeof x === "object")
    for (const [key, val] of Object.entries(x)) {
      assert.ok(!blocked.has(key), "Private scoring key exposed");
      assertNoKeys(val);
    }
}
function responseFor(q, correct = true) {
  const e = q.privateEvaluation,
    type = q.type;
  switch (type) {
    case "multiple_choice":
    case "scenario":
      return {
        type,
        selectedOptionKeys: correct
          ? e.correctOptionKeys
          : [q.options.find((o) => !e.correctOptionKeys.includes(o.key)).key],
      };
    case "true_false":
      return {
        type,
        selectedOptionKey: correct
          ? e.correctOptionKey
          : q.options.find((o) => o.key !== e.correctOptionKey).key,
      };
    case "ordering":
      return { type, orderedOptionKeys: correct ? e.correctOrder : [...e.correctOrder].reverse() };
    case "matching":
      return {
        type,
        matches: correct
          ? e.correctPairs
          : e.correctPairs.map((p, i) => ({
              ...p,
              rightKey: e.correctPairs[(i + 1) % e.correctPairs.length].rightKey,
            })),
      };
    case "fill_blank":
    case "short_response":
      return {
        type,
        value: e.numeric
          ? correct
            ? String(e.numeric.value)
            : String(e.numeric.value + 1000000)
          : correct
            ? e.acceptedAnswers[0]
            : q.negativeExamples[0],
      };
  }
  throw Error("Unknown format");
}
async function noOverflow(page) {
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
    "Horizontal overflow",
  );
  layoutChecks++;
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
  // Respect the public API rate limit across the two viewport workers.
  const when=Math.max(slot,Date.now());
  slot=when+560;
  await delay(Math.max(0,when-Date.now()));
  await activate(button);
  const res = await responsePromise;
  status(res,200);
  return res.json();
}
async function open(browser,mode) {
 const context=await browser.newContext({
  baseURL:webURL,storageState:WORK+"/"+mode+".state",reducedMotion:"reduce",
  viewport:viewport[mode],hasTouch:mode==="mobile",isMobile:mode==="mobile",serviceWorkers:"block"
 });
 context.setDefaultTimeout(20000);
 await context.route("**/*",r=>new URL(r.request().url()).origin===webURL?r.continue():r.abort());
 return context;
}
async function paths(ctx,mode){
 const p=await ctx.newPage();
 const links=new Set();
 let modules=0,assessments=0;
 p.on("request",r=>{if(r.url().includes("/assessments/expansion"))assessments++});
 try {
  for(const skill of skills){
   status(await p.goto("/en/paths/"+skill,{waitUntil:"domcontentloaded"}),200);
   await p.locator("#path-title").waitFor({state:"visible"});
   const actual=await p.locator('ol ol a[href*="/learn/"]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute("href")));
   assert.deepEqual(actual.sort(),levels.filter(l=>l.skill===skill).map(l=>"/en/learn/"+l.levelId).sort());
   for(const href of actual)links.add(href);
   const count=await p.locator("ol > li > strong").count();assert.equal(count,6);modules+=count;
   assert.equal(await p.getByText(/Module assessments|manual review/i).count(),0);
   await noOverflow(p);
  }
  assert.equal(assessments,0);assert.equal(links.size,258);
  console.log("PATHS "+JSON.stringify({mode,skills:skills.length,modules,learnerLinks:links.size,assessments}));
 }finally{await p.close()}
}
async function start(p,l,old){
 const url="/en/learn/"+l.levelId;
 const version=versionOf(l);
 if(old){
  await p.addInitScript(({key,id,url})=>{
   if(location.pathname===url&&!sessionStorage.getItem(key))sessionStorage.setItem(key,id);
  },{key:"skillup:level-session:"+l.levelId,id:old,url});
 }
 const pending=p.waitForResponse(r=>r.url().endsWith("/gameplay/levels/"+l.levelId+"/sessions")&&r.request().method()==="POST");
 const [response,res]=await Promise.all([pending,p.goto(url,{waitUntil:"domcontentloaded"})]);
 status(res,200);status(response,201);
 const session=await response.json();
 assert.equal(session.levelId,l.levelId);assert.equal(session.levelVersionId,version);
 assert.equal(session.challengeCount,10);assert.equal(session.maxPoints,100);
 assert.equal(session.skillSlug,l.skill);assert.equal(session.currentChallengeOrdinal,0);
 assert.equal(session.currentChallenge.id,l.challenges[0].id);
 await p.locator("#challenge-title").waitFor({state:"visible"});
 assert.equal(await p.locator("#challenge-title").textContent(),l.challenges[0].prompt);
 assert.equal(await p.locator("details summary").filter({hasText:/^Lesson:/}).count(),0);
 assert.ok(await p.getByText("Challenge 1 of 10",{exact:true}).isVisible());
 assert.ok(await p.getByText("0 out of 100 points",{exact:true}).isVisible());
 await noOverflow(p);assertNoKeys(session.currentChallenge);
 if(old){assert.notEqual(session.id,old);console.log("Returning desktop learner opened the 10-question successor from the saved legacy session");}
 return session;
}
async function play(ctx,l,mode,old){
 const p=await ctx.newPage();
 let index=0,step="start";
 try{
  let session=await start(p,l,old);
  const types=new Set();
  for(const [i,q] of l.challenges.entries()){
   index=i+1;step="question";
   assert.equal(session.levelVersionId,versionOf(l));
   assert.equal(session.currentChallengeOrdinal,i);
   const current=session.currentChallenge;
   assert.equal(current.id,q.id);assert.equal(current.type,q.type);assertNoKeys(current);
   if(["multiple_choice","scenario"].includes(q.type))assert.equal(current.options.length,5);
   types.add(q.type);
   await p.locator("#challenge-title").waitFor({state:"visible"});
   assert.equal(await p.locator("#challenge-title").textContent(),q.prompt);
   assert.ok(await p.getByText("Challenge "+index+" of 10",{exact:true}).isVisible());
   assert.ok(await p.getByText((10*i)+" out of 100 points",{exact:true}).isVisible());
   const bar=p.getByRole("progressbar",{name:"Challenges completed in this level"});
   assert.equal(await bar.getAttribute("aria-valuemax"),"10");assert.equal(await bar.getAttribute("aria-valuenow"),String(i));
   await noOverflow(p);
   step="submit";
   const done=await answer(p,current,responseFor(q));
   assert.equal(done.result.status,"correct");assert.equal(done.result.awardedPoints,10);
   step="feedback";
   const feedback=p.locator('div[role="status"][tabindex="-1"]');
   await feedback.waitFor({state:"visible"});
   assert.ok(await feedback.getByText("Correct",{exact:true}).isVisible());
   const explanation=await feedback.locator("p").nth(1).textContent();
   assert.ok(explanation.startsWith("Expected answer: ")&&explanation.endsWith(q.explanation));
   assert.equal(await feedback.locator("p").nth(2).textContent(),"10 of 10 points awarded.");
   assert.equal(await bar.getAttribute("aria-valuenow"),String(index));
   await noOverflow(p);
   session=done.session;assert.equal(session.awardedPoints,10*index);
   await activate(feedback.getByRole("button"));
   if(i<9){
    await p.locator("#challenge-title").waitFor({state:"visible"});
    if(i===3){
     step="restore";
     const [rv]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/gameplay/sessions/"+session.id)&&r.request().method()==="GET"),p.reload({waitUntil:"domcontentloaded"})]);
     status(rv,200);const restored=await rv.json();assert.equal(restored.id,session.id);
     assert.deepEqual(restored.currentChallenge,session.currentChallenge);assert.equal(restored.awardedPoints,40);
    }
   }
  }
  step="finish";
  assert.equal(types.size,7);assert.equal(session.state,"completed");assert.equal(session.awardedPoints,100);
  await p.getByRole("heading",{name:"You finished this practice level."}).waitFor({state:"visible"});
  assert.ok(await p.getByText("100 out of 100 points",{exact:true}).isVisible());await noOverflow(p);
  console.log("PASS "+mode+" "+l.skill+" level "+(levels.indexOf(l)+1)+" 10/10 verified 100/100");
 } catch(e){
  console.error("FAIL "+JSON.stringify({mode,level:levels.indexOf(l)+1,index,step,...sanitized(e)}));throw e;
 } finally{await p.close()}
}
async function verify(){
 const browser=await chromium.launch({headless:true});
 try{
  const todo=[legacyLevel,...levels.filter(l=>l!==legacyLevel)];
  const action=process.argv[3];
  const list=action==="first"?todo.slice(0,1):todo.slice(1).filter(l=>l.skill===action);
  assert.ok(list.length>0);
  const results=await Promise.allSettled(fixtures.map(async({mode})=>{
   const ctx=await open(browser,mode);
   try{
    if(action==="first")await paths(ctx,mode);
    let old=null;
    if(action==="first"&&mode==="desktop"&&process.argv[4]==="apply")old=readFileSync(WORK+"/old-session","utf8");
    for(const l of list)await play(ctx,l,mode,old);
    console.log("VERIFIED "+JSON.stringify({mode,group:action,levels:list.length,questions:10*list.length,reloads:list.length,perfect:list.length}));
   }finally{await ctx.close()}
  }));
  const failed=results.find(r=>r.status==="rejected");
  if(failed)throw failed.reason;
  console.log("Both views passed "+JSON.stringify({layoutChecks,keyboardControls}));
 }finally{await browser.close()}
}
try{
 if(process.argv[2]==="verify")await verify();
 else if(["apply","check"].includes(process.argv[2]))for(const f of fixtures)await setup(f,process.argv[2]==="apply");
 else throw Error("Mode");
}catch(e){console.error("Staging browser check stopped "+JSON.stringify(sanitized(e)));process.exitCode=1;}

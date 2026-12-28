// Browser UAT of actual content in local real Next.js/Fastify/PostgreSQL fixture.
// Never stores screenshots/traces/answers, never allows external browser network.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { map, sourceLevels, responseFor, assertNoKeys, webURL, digest } from "./actual-level-practice-helpers.mjs";
const viewport={desktop:{width:1440,height:900},mobile:{width:360,height:800},tablet:{width:768,height:1024}};
const browser=await chromium.launch({headless:true});
const onePerSkill=[...new Map(map.levels.map(l=>[l.sourceSkill,l])).values()];
assert.equal(onePerSkill.length,10);
const cases=[{level:onePerSkill[0],mode:"desktop",audit:true},{level:onePerSkill[0],mode:"mobile",audit:true},{level:onePerSkill[0],mode:"tablet",audit:true},...onePerSkill.slice(1).map((level,i)=>({level,mode:["desktop","mobile","tablet"][i%3],audit:false}))];
let caseNo=0,questions=0,correct=0,wrong=0,feedbackFocus=0,resumes=0,keyboardControls=0,axeChecks=0,layoutChecks=0,complete=0;
const byViewport={desktop:[],mobile:[],tablet:[]},formats=new Set(),visitedSkills=new Set(),auditTypes=new Set();
let stage="initial";
async function noOverflow(page){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),"Horizontal overflow");layoutChecks++;}
async function checkAxe(page,kind,mode){
 const key=mode+":"+kind;if(auditTypes.has(key))return;
 await page.addScriptTag({path:process.env.QA_AXE_SCRIPT});
 const v=await page.evaluate(async()=>({violations:(await window.axe.run("main",{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa"]}})).violations.map(x=>({id:x.id,impact:x.impact,count:x.nodes.length}))}));
 if(v.violations.length){console.error("Accessibility rule violations",mode,kind,JSON.stringify(v.violations));throw Error("Accessibility rule violations");}
 auditTypes.add(key);axeChecks++;
}
async function activate(locator){await locator.focus();await locator.press("Enter");keyboardControls++;}
async function answer(page,current,response){
 switch(current.type){
  case "multiple_choice":case "scenario":case "true_false":{
   const value=response.selectedOptionKeys?.[0]??response.selectedOptionKey;
   const control=page.locator('input[name="challenge-answer"][value="'+value+'"]');
   assert.equal(await control.count(),1);await control.focus();await control.press("Space");assert.equal(await control.isChecked(),true);keyboardControls++;break;
  }
  case "ordering":{
   const desired=response.orderedOptionKeys;
   const orderList=page.getByRole("list",{name:"Answer order"});
   // Track UI order using the labeled move buttons, not hidden answer attributes.
   const readOrder=async()=>orderList.locator("li button:first-child").evaluateAll(buttons=>buttons.map(b=>b.getAttribute("aria-label").slice(5,-3)));
   for(let target=0;target<desired.length;target++){
    const label=current.options.find(o=>o.key===desired[target]).label;
    let order=await readOrder(),pos=order.indexOf(label);
    assert.ok(pos>=0);
    while(pos>target){
     const button=page.getByRole("button",{name:"Move "+label+" up",exact:true});await activate(button);
     order=await readOrder();const next=order.indexOf(label);assert.equal(next,pos-1);pos=next;
    }
   }
   assert.deepEqual(await readOrder(),desired.map(k=>current.options.find(o=>o.key===k).label));break;
  }
  case "matching":{
   for(const pair of response.matches){
    const select=page.locator('select[id="match-'+pair.leftKey+'"]');
    assert.equal(await select.count(),1);
    await select.focus();
    // Test actual native keyboard selection; use Home/ArrowDown with disabled options skipped.
    await select.press("Home");
    for(let i=0;i<current.right.length+2&&await select.inputValue()!==pair.rightKey;i++)await select.press("ArrowDown");
    if(await select.inputValue()!==pair.rightKey){
     // Some Chromium native dropdowns require committing via Enter.
     await select.press("Enter");
    }
    assert.equal(await select.inputValue(),pair.rightKey,"Native keyboard match selection failed");
    keyboardControls++;
   }
   break;
  }
  case "fill_blank":case "short_response":{
   const field=page.getByRole("textbox",{name:current.type==="fill_blank"?"Your answer":"Your response"});
   await field.focus();await field.fill(response.value);assert.equal(await field.inputValue(),response.value);keyboardControls++;
   if(current.type==="short_response")assert.ok((await field.getAttribute("aria-describedby")).includes("short-response-notice"));
   break;
  }
  default:throw Error("Unknown control");
 }
 const button=page.getByRole("button",{name:"Check answer",exact:true});assert.equal(await button.isEnabled(),true);
 const responsePromise=page.waitForResponse(r=>r.url().includes("/submissions")&&r.request().method()==="POST");
 await activate(button);
 const res=await responsePromise;assert.equal(res.status(),200);return res.json();
}
try{
 // Guest negative test uses real frontend auth redirect, no account or OTP service.
 const guest=await browser.newContext({viewport:viewport.desktop});
 await guest.route("**/*",r=>new URL(r.request().url()).origin===webURL?r.continue():r.abort());
 const gp=await guest.newPage();await gp.goto(webURL+"/en/learn/"+map.levels[0].levelId);
 await gp.waitForURL(/\/en\/sign-in/,{timeout:30000});await guest.close();
 for(const test of cases) {
  caseNo++;stage="browser case "+caseNo+" "+test.mode;
  const {level,mode,audit}=test, src=sourceLevels.get(level.sourceLevelId);
  const context=await browser.newContext({viewport:viewport[mode],reducedMotion:"reduce",isMobile:mode==="mobile",hasTouch:mode!=="desktop"});
  await context.route("**/*",route=>{
   const u=new URL(route.request().url());
   return u.origin===webURL?route.continue():route.abort();
  });
  await context.addCookies([{name:"skillup_session",value:map.users[mode].token,url:webURL,httpOnly:true,sameSite:"Lax"}]);
  const page=await context.newPage();
  const start=page.waitForResponse(r=>r.url().includes("/gameplay/levels/"+level.levelId+"/sessions")&&r.request().method()==="POST");
  await page.goto(webURL+"/en/learn/"+level.levelId);const sr=await start;assert.equal(sr.status(),201);let session=await sr.json();
  assert.equal(session.levelVersionId,level.versionId);
  for(const [i,q] of src.challenges.entries()){
   stage="browser "+caseNo+" question "+(i+1)+" "+q.type;
   let current=session.currentChallenge;assert.equal(current.id,q.id);assertNoKeys(current);
   await page.locator("#challenge-title").waitFor({state:"visible"});assert.equal(await page.locator("#challenge-title").textContent(),q.prompt);
   await noOverflow(page);
   if(audit)await checkAxe(page,q.type,mode);
   const checkFeedback=async expected=>{
    const feedback=page.locator('div[role="status"][tabindex="-1"]');await feedback.waitFor({state:"visible"});
    assert.ok(await feedback.getByText(expected,{exact:true}).isVisible());assert.equal(await feedback.evaluate(e=>document.activeElement===e),true);feedbackFocus++;
    assert.ok((await feedback.textContent()).length>30);await noOverflow(page);
    if(audit)await checkAxe(page,"feedback",mode);
    return feedback.getByRole("button");
   };
   if(audit){
    const incorrect=await answer(page,current,responseFor(q,false));
    assert.equal(incorrect.result.status,"incorrect");assert.equal(incorrect.result.retryAllowed,true);assert.equal(incorrect.result.awardedPoints,0);wrong++;
    const retry=await checkFeedback("Not quite — try again");assert.equal(await retry.textContent(),"Try again");await activate(retry);
    await page.locator("#challenge-title").waitFor({state:"visible"});assert.equal(await page.locator("#challenge-title").evaluate(e=>document.activeElement===e),true);
    session=incorrect.session;current=session.currentChallenge;
   }
   const done=await answer(page,current,responseFor(q,true));
   assert.equal(done.result.status,"correct");assert.equal(done.result.awardedPoints,10);correct++;questions++;formats.add(q.type);
   byViewport[mode].push(q.type);session=done.session;
   const next=await checkFeedback("Correct");await activate(next);
   if(i<9){
    await page.locator("#challenge-title").waitFor({state:"visible"});assert.equal(await page.locator("#challenge-title").evaluate(e=>document.activeElement===e),true);
    if(i===3){
     const restore=page.waitForResponse(r=>r.url().includes("/gameplay/sessions/"+session.id)&&r.request().method()==="GET");
     await page.reload();const rv=await restore;assert.equal(rv.status(),200);const restored=await rv.json();
     assert.equal(restored.id,session.id);assert.deepEqual(restored.currentChallenge,session.currentChallenge);assert.equal(restored.awardedPoints,session.awardedPoints);resumes++;
    }
   }
  }
  assert.equal(session.state,"completed");assert.equal(session.awardedPoints,100);
  const finish=page.getByRole("heading",{name:"You finished this practice level."});await finish.waitFor({state:"visible"});assert.equal(await finish.evaluate(e=>document.activeElement===e),true);
  assert.ok(await page.getByText("100 out of 100 points",{exact:true}).isVisible());await noOverflow(page);
  if(audit)await checkAxe(page,"completion",mode);
  complete++;visitedSkills.add(level.sourceSkill);await context.close();
 }
 assert.equal(complete,12);assert.equal(questions,120);assert.equal(formats.size,7);assert.equal(visitedSkills.size,10);
 for(const types of Object.values(byViewport))assert.equal(new Set(types).size,7);
 const report={status:"PASS",digest,actualQuestionInteractions:questions,correct,wrong,completedLevels:complete,skills:visitedSkills.size,formatCoverage:formats.size,viewports:Object.fromEntries(Object.entries(byViewport).map(([v,t])=>[v,new Set(t).size])),feedbackFocus,keyboardControls,resumes,axeChecks,layoutChecks,guestRedirect:true,limitations:["Automated Chromium keyboard and WCAG rule checks, not manual assistive technology certification.","Sampled all ten skills, three viewports; complete 258-level coverage is HTTP, not 258 browser journeys."]};
 writeFileSync(process.env.QA_BROWSER_REPORT,JSON.stringify(report));console.log(JSON.stringify(report));
}catch(error){console.error("Browser rehearsal failed",stage,error?.name??"unknown",error?.message?.startsWith("Accessibility")?error.message:"control or assertion failure");process.exitCode=1;}
finally{await browser.close();}

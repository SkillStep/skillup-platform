import {chromium,request} from "@playwright/test";
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";
const web="https://skillupshop.codistan.org",billing="https://payments.staging.codistan.org",sandbox="https://onlinepayments.jazzcash.com.pk";
const action=sandbox+"/payment-orchestrator/WalletLinkingPortal/wallet/LinkWallet";
const {WORK,STAGING_WEB_URL,GITHUB_RUN_ID,GITHUB_RUN_ATTEMPT}=process.env;
assert.equal(WORK,"/dev/shm/skillup-sandbox-"+GITHUB_RUN_ID+"-"+GITHUB_RUN_ATTEMPT);
assert.equal(STAGING_WEB_URL,web);
const fixtures=JSON.parse(readFileSync(WORK+"/qa.json"));
const sample=readFileSync("apps/api/src/cli/local-jazzcash-v11-smoke.ts","utf8");
const msisdn=sample.match(/TEST_MSISDN.*?\?\? "(\d+)"/)?.[1];
assert.ok(/^\d{11,15}$/.test(msisdn)&&readFileSync("resources/SKILLUP_JAZZCASH_API_LOGS_AND_STATUS_INQUIRY.md","utf8").includes(msisdn));
const v1="/api/v1",start="/premium/billing/jazzcash-v11/link/start";
const controls={maxRedirects:0,timeout:25000};
const originOK=url=>[web,billing,sandbox].includes(new URL(url).origin);
const describe=state=>({wallet:state.wallet.status,paid:state.status.current_period_paid,subscription:state.status.subscription_status,payment:state.status.last_payment_status??null});
const log=(k,x)=>console.log(k+" "+JSON.stringify(x));
function validate(mode,link){
 assert.equal(link.checkoutMode,"jazzcash_wallet_link");
 const {fields,actionUrl}=link;
 const target=fields.pp_ReturnURL??fields.pp_ReturnUrl;
 const gate={mode,exactPortal:actionUrl===action,testMerchant:/^MC/i.test(fields.pp_MerchantID??fields.pp_MerchantId),testWallet:fields.pp_MSISDN===msisdn,
 signed:!!fields.pp_SecureHash,stagingCallback:!!target&&[web,billing].includes(new URL(target).origin)};
 log("FORM_CHECK",gate);
 assert.ok(Object.values(gate).every(Boolean));
}
async function portal(browser,api,mode){
 const ctx=await browser.newContext({viewport:mode==="monthly"?{width:360,height:800}:{width:1440,height:900},storageState:await api.storageState(),serviceWorkers:"block"});
 const stats={mode,planMatched:false,formVerified:false,startHTTP:0,providerHTTP:0,returned:false,redirectBlocked:false,mpinEntered:false,otp:false};
 const external=new Set();
 const allowedVocabulary=new Set(("merchant credentials information not sufficient insufficent insufficient incomplete details provided are provided your password incorrect correct response success successful successfully failed failure gateway service error wrong unavailable unexpected technical issue please try again later retry payment jazz cash jazzcash online wallet linking linked link mobile number msisdn request transaction invalid token valid enter provide submit details mpin otp one time confirm continue proceed cancel accept decline authorize authorise activate approve pay now payment test secure account simulator sandbox select yes no ok done send reset redirect back next home shop return unable system process at this time redirecting wait page going to the you will be redirected automatically click here if browser javascript phone digits pin code required sent sms verification hash or expiry expired has been already processing message information blocked contact customer support helpline session cannot be completed information misssing missing access denied timeout timed out press app notification notification sent approve from device log in registered mobile application kindly response status check network server gateway pending ussd popup for push within seconds minutes enter email address enabled accept terms conditions name cnic last your data authenticated authentication enrolled enrolled not activated transaction id provider unique validation error unable identify resolve country forbidden limit reached enabled rejected no record found bank wallet account exist bad format amount reason initiate ready initiate generated at moment operation completed redirect login retry resend validate verify continue").split(" "));
 const words=value=>value.toLowerCase().match(/[a-z]+/g)?.filter(word=>allowedVocabulary.has(word)).slice(0,90)??[];
 const providerResponses=[];
 await ctx.route("**/*",r=>{
   const dest=new URL(r.request().url());
   if(dest.origin===sandbox&&!stats.formVerified)return r.abort();
   if(dest.origin===billing&&!stats.formVerified)return r.abort();
   if(originOK(r.request().url()))return r.continue();
   if(stats.formVerified)external.add(["cdn.jsdelivr.net","ajax.googleapis.com","code.jquery.com","cdnjs.cloudflare.com","stackpath.bootstrapcdn.com","www.google.com","fonts.googleapis.com"].includes(dest.hostname)?dest.hostname:"other-"+r.request().resourceType());
   if(r.request().isNavigationRequest())stats.redirectBlocked=true;
   return r.abort();
 });
 const p=await ctx.newPage();
 p.on("pageerror",()=>{if(stats.formVerified)stats.jsErrors=(stats.jsErrors||0)+1});
 p.on("dialog",async d=>{stats.notice=words(d.message());await d.dismiss()});
 p.on("requestfailed",r=>{
  if(!stats.formVerified||!r.isNavigationRequest())return;
  stats.failedDocument=r.failure()?.errorText?.match(/net::[A-Z_]+/)?.[0]||"blocked";
 });
 p.setDefaultTimeout(15000);
 p.on("response",res=>{
   const url=new URL(res.url());
   if(url.origin===sandbox&&providerResponses.length<24)providerResponses.push([res.request().resourceType(),res.status()]);
   if(res.request().isNavigationRequest()){
    if(url.origin===sandbox){
      stats.providerHTTP=res.status();
      if(res.headers().location){
        const loc=new URL(res.headers().location,url);
        stats.location={secure:loc.protocol==="https:",sandbox:loc.origin===sandbox,billing:loc.origin===billing,web:loc.origin===web,
         sameDomain:loc.hostname===url.hostname,orchestrator:loc.pathname.startsWith("/payment-orchestrator/"),
         errorRoute:/error|fail/i.test(loc.pathname),message:words(Array.from(loc.searchParams.values()).join(" "))};
      }
    }
    if([billing,web].includes(url.origin)&&stats.providerHTTP)stats.returned=true;
   }
 });
 try{
   await p.route(web+v1+start,async r=>{
     try{
       const body=r.request().postDataJSON();
       stats.planMatched=body.planCode==="premium-"+mode;
       if(!stats.planMatched||body.msisdn!==msisdn||!body.consentToAutoPay||stats.startHTTP)return r.abort();
       const res=await r.fetch(controls);
       stats.startHTTP=res.status();
       if(res.status()!==201)return r.abort();
       validate(mode,await res.json());stats.formVerified=true;
       return r.fulfill({response:res});
     }catch{return r.abort()}
   });
   const landing=await p.goto(web+"/mainLanding?utm=qa320&package="+mode+"&parameter=sandbox&payment=jazzcash",{waitUntil:"domcontentloaded"});
   stats.landingHTTP=landing.status();
   assert.equal(landing.status(),200);
   await p.waitForLoadState("load");
   await wait(1600);
   stats.phoneFields=await p.locator("#jazzcash-number").count();
   stats.consentFields=await p.locator("input[name=agree]").count();
   stats.checkoutRoute=new URL(p.url()).pathname==="/mainLanding";
   const phone=p.locator("#jazzcash-number:visible").first();
   await phone.fill(msisdn);
   const form=phone.locator("xpath=ancestor::form");
   const consent=form.locator("input[name=agree]");
   if(!await consent.isChecked()){
     await consent.focus();
     await p.keyboard.press("Space");
   }
   stats.checked=await consent.isChecked();
   assert.ok(stats.checked&&await phone.inputValue()===msisdn);
   const submit=form.locator("button[type=submit]");
   await submit.focus();await p.keyboard.press("Enter");
   for(let j=0;j<25;j++){
     await wait(1100);
     if(stats.redirectBlocked||stats.returned)break;
     if(!p.url().startsWith(sandbox+"/")){
       stats.stillOnStaging=p.url().startsWith(web+"/");
       if(stats.failedDocument||stats.startHTTP&&stats.startHTTP!==201)break;
       continue;
     }
     const body=(await p.locator("body").innerText({timeout:4000})).toLowerCase();
     stats.wordHints=words(body);stats.visibleChars=body.length;
     stats.iframeCount=await p.locator("iframe").count();
     stats.actions=(await p.locator('button:visible,a:visible,input[type=submit]:visible').evaluateAll(els=>els.map(x=>x.textContent||x.getAttribute('aria-label')||x.value||"").slice(0,12))).map(words);
     stats.hints=words(await p.title());
     stats.documentHint=words(await p.locator("body").textContent({timeout:3000}));
     stats.controls=await p.locator("input").count();
     stats.scroll=await p.evaluate(()=>document.documentElement.scrollHeight);
     stats.hasMpin=/m[- ]?pin/.test(body);
     stats.merchantError=/insufficient merchant|invalid merchant|merchant.{1,45}(?:invalid|missing|incorrect|not found)/.test(body);
     stats.authError=/invalid hash|invalid password|authentication fail/.test(body);
     stats.walletError=/invalid mobile|invalid msisdn|invalid wallet|already linked/.test(body);
     stats.denied=/access denied|request rejected|forbidden|blocked|not authorized|captcha/.test(body);
     stats.failure=/error|failed|invalid|insufficient|not available|please try again/.test(body);
     stats.otp=/\botp\b|one.time password/.test(body);
     stats.fields=await p.locator("input:visible").count();
     if(stats.otp||stats.denied||stats.merchantError||stats.authError||stats.walletError)break;
     if(!stats.mpinEntered&&/m[- ]?pin/.test(body)&&stats.fields===1&&p.url().startsWith(sandbox+"/payment-orchestrator/")){
       const pin=p.locator('input[type=password]:visible');
       const button=p.getByRole("button",{name:/^(confirm|link wallet|pay now|submit|continue|link|proceed)$/i});
       if(await pin.count()===1&&await button.count()===1){
         const testValue=sample.match(/TEST_MPIN.*?\?\? "(\d+)"/)?.[1];
         assert.ok(/^\d{4,6}$/.test(testValue));
         assert.ok(await pin.evaluate((el,host)=>new URL(el.form?.action||location.href).origin===host,sandbox));
         await pin.fill(testValue);stats.mpinEntered=true;await button.click();
       }
     }
     if(stats.failure&&!stats.fields&&j>3)break;
   }
   return stats;
 }catch(e){stats.line=e.stack?.match(/sandbox.mjs:(\d+)/)?.[1];stats.transportError=e.message?.match(/net::[A-Z_]+/)?.[0]??e.name;return stats}
 finally{log("SANDBOX_VISIT",stats);log("HOSTED_ASSETS",{mode,blocked:[...external],providerResponses});await ctx.close()}
}
async function test(browser,f){
 const mode=f.mode,planCode="premium-"+mode,minor=mode==="monthly"?99000:499900;
 const api=await request.newContext({baseURL:web,extraHTTPHeaders:{origin:web},timeout:25000});
 let step="auth",created=false;
 const read=async(path)=>{
   let r=await api.get(v1+path,controls);
   if(r.status()===429){await wait(Math.max(65000,1000*(Number(r.headers()["retry-after"])||0)));r=await api.get(v1+path,controls)}
   log("READ",{mode,path,http:r.status()});assert.equal(r.status(),200);return r.json();
 };
 const post=(path,data)=>api.post(v1+path,{...controls,...(data?{data}:{})});
 const status=()=>read("/billing/status");
 try{
   assert.match(f.phone,/^\+92399\d{7}$/);
   const login=await post("/auth/password/login",{phone:f.phone,password:f.password});
   assert.equal(login.status(),200);
   assert.ok((await api.storageState()).cookies.some(c=>c.secure&&c.httpOnly&&c.domain==="skillupshop.codistan.org"));
   step="pricing";
   const c=await read("/commercial/plans");
   const plan=(c.plans??c).find(x=>x.code===planCode);
   assert.ok(plan?.checkoutAvailable&&plan.amountMinor===minor&&(!plan.currency||plan.currency==="PKR"));
   step="empty ledger";
   const before=await status(),wallet=await read("/billing/wallet"),ledger=await read("/billing/payments");
   log("NEW_ACCOUNT",{mode,minor,...describe(before),ledger:ledger.length});
   assert.ok(before.wallet.status==="none"&&wallet.status==="none"&&!before.alreadySubscribed&&!before.subscriptions.length&&!ledger.length&&!before.status.current_period_paid);
   step="invalid requests";
   const body={planCode,msisdn,consentToAutoPay:true};
   for(const [test,patch] of Object.entries({consent:{consentToAutoPay:false},plan:{planCode:"invalid"},number:{msisdn:"bad"}})){
     const r=await post(start,{...body,...patch});
     log("INVALID",{mode,test,http:r.status()});
     assert.ok([400,422].includes(r.status()));
   }
   const baseline=await status();assert.deepEqual(describe(before),describe(baseline));
   step="gateway";
   created=true;
   const visit=await portal(browser,api,mode);
   created=visit.startHTTP===201;
   step="postback";
   let after=await status();
   for(let i=0;i<6&&visit.returned&&after.wallet.status==="pending";i++){await wait(3000);after=await status()}
   let payments=await read("/billing/payments");
   const linked=after.wallet.status==="linked"&&after.status.wallet_linked;
   // The two synthetic accounts start empty. If a verified sandbox return
   // created a trial, test normal cancellation and a paid sandbox resubscribe.
   const trial=after.subscriptions.find(s=>s.status==="trialing"&&s.interval===mode&&s.amount_minor===minor&&s.currency==="PKR");
   if(visit.returned&&visit.formVerified&&visit.planMatched&&visit.providerHTTP===200&&
     !visit.redirectBlocked&&linked&&trial&&after.subscriptions.length===1&&!payments.length&&!after.status.current_period_paid){
     step="cancel test trial";
     const cancel=await post("/billing/subscriptions/"+encodeURIComponent(trial.id)+"/cancel");
     assert.ok(cancel.ok());
     const closed=await status();
     assert.ok(closed.status.wallet_linked&&closed.subscriptions.every(s=>s.status==="canceled"));
     assert.equal((await read("/billing/payments")).length,0);
     step="sandbox resubscribe";
     const sub=await post("/billing/subscriptions",{planCode,skipTrial:true});
     log("TEST_TRIAL_CANCELED",{mode,resubscribe:sub.status()});
     assert.equal(sub.status(),201);
     for(let i=0;i<12;i++){
      await wait(5000);after=await status();payments=await read("/billing/payments");
      if(payments.some(x=>x.status==="completed"||x.status==="failed"))break;
     }
   }
   const subscribed=after.subscriptions.some(s=>s.interval===mode&&s.amount_minor===minor&&s.currency==="PKR"&&["active","trialing","initiated"].includes(s.status));
   const settled=payments.some(x=>x.amount_minor===minor&&x.currency==="PKR"&&x.status==="completed"&&x.response_code==="000"&&!!x.txn_ref_no);
   log("RESULT",{mode,...describe(after),linked,subscribed,settled,records:payments.length,unauthorizedPremium:after.status.current_period_paid&&!settled});
   if(!visit.returned||!linked||!subscribed||!settled||!after.status.current_period_paid)process.exitCode=1;
 }catch(e){
   log("HALT",{mode,step,line:e.stack?.match(/sandbox.mjs:(\d+)/)?.[1],reason:e.message?.match(/net::[A-Z_]+/)?.[0]??"check"});process.exitCode=1;
 }finally{
  try{
   if(created){
    const current=await status();
    for(const s of current.subscriptions.filter(s=>!["canceled","expired"].includes(s.status))){
     assert.ok(s.interval===mode&&s.currency==="PKR"&&s.amount_minor===minor);
     const cancel=await post("/billing/subscriptions/"+encodeURIComponent(s.id)+"/cancel");
     log("CANCEL",{mode,http:cancel.status()});assert.ok(cancel.ok());
    }
    if(current.wallet.status==="linked"){
      const unlink=await post("/billing/wallet/unlink");
      log("UNLINK",{mode,http:unlink.status()});assert.ok(unlink.ok());
    }
    const final=current.status.wallet_linked||current.subscriptions.length?await status():current;
    log("CLOSED",{mode,...describe(final)});
    assert.ok(!final.status.wallet_linked&&final.subscriptions.every(s=>s.canceled_at||["expired","canceled"].includes(s.status)));
   }
  }catch{log("CLEANUP_REVIEW",{mode});process.exitCode=1}
  await api.dispose();
 }
}
const browser=await chromium.launch({headless:true,args:["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE skillupshop.codistan.org, EXCLUDE payments.staging.codistan.org, EXCLUDE onlinepayments.jazzcash.com.pk"]});
try{for(const f of fixtures)await test(browser,f)}finally{await browser.close()}

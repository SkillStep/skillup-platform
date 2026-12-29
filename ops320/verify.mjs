import {chromium,request} from "@playwright/test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const web="https://skillupshop.codistan.org";
const {WORK,STAGING_WEB_URL,GITHUB_RUN_ID,GITHUB_RUN_ATTEMPT}=process.env;
assert.equal(WORK,"/dev/shm/skillup-sandbox-"+GITHUB_RUN_ID+"-"+GITHUB_RUN_ATTEMPT);
assert.equal(STAGING_WEB_URL,web);
const fixtures=JSON.parse(readFileSync(WORK+"/qa.json"));
const v1="/api/v1",root="/commercial/premium/unsubscribe",controls={maxRedirects:0,timeout:25000};
const browser=await chromium.launch({args:["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE skillupshop.codistan.org"]});
const local=f=>"0"+f.phone.slice(3);
async function run(f,i){
 const [view,plan]=f.mode.split("-"),mobile=view==="mobile",form=plan==="yearly";
 const api=await request.newContext({baseURL:web,extraHTTPHeaders:{origin:web},timeout:25000});
 const post=(path,data)=>api.post(v1+path,{...controls,...(data?{data}:{})});
 let step="login",ctx;
 const read=async path=>{const r=await api.get(v1+path,controls);assert.equal(r.status(),200);return r.json()};
 const empty=async()=>{const s=await read("/billing/status");assert.equal(s.wallet.status,"none");assert.equal(s.subscriptions.length,0);assert.equal(s.alreadySubscribed,false)};
 try{
   assert.match(f.phone,/^\+92399\d{7}$/);
   assert.equal((await post("/auth/password/login",{phone:f.phone,password:f.password})).status(),200);
   const storageState=await api.storageState();
   assert.ok(storageState.cookies.some(c=>c.secure&&c.httpOnly&&c.domain==="skillupshop.codistan.org"));
   step="test grant and empty upstream";
   await empty();
   assert.equal((await read("/commercial/account")).entitlement?.planCode,"premium-"+plan);
   if(form){
     step="ownership";
     const other=local(fixtures[i+1]);
     assert.equal((await post(root+"/lookup",{msisdn:other})).status(),404);
     assert.equal((await post(root+"/confirm",{msisdn:other,confirm:true})).status(),409);
     assert.equal((await post(root+"/confirm",{msisdn:local(f),confirm:false})).status(),400);
     assert.equal((await read("/commercial/account")).entitlement?.status,"active");
   }
   step="learner view";
   ctx=await browser.newContext({storageState,baseURL:web,serviceWorkers:"block",viewport:mobile?{width:360,height:800}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
   let direct=0,actions=0;
   await ctx.route("**/*",r=>{
      const u=new URL(r.request().url());
      if(u.origin!==web)return r.abort();
      if(u.pathname.startsWith(v1+"/billing/subscriptions")&&r.request().method()!=="GET"){direct++;return r.abort()}
      if([v1+root,v1+root+"/confirm"].includes(u.pathname))actions++;
      return r.continue();
   });
   const page=await ctx.newPage();page.setDefaultTimeout(18000);
   const confirm=async click=>{
     const [r]=await Promise.all([page.waitForResponse(r=>r.url()===web+v1+root+(form?"/confirm":"")),click()]);
     assert.equal(r.status(),200);
     await page.waitForURL(u=>u.origin===web&&u.pathname==="/en/pricing"&&u.searchParams.get("unsubscribed")==="1");
   };
   if(form){
     await page.goto("/en/unsubscribe");const input=page.getByLabel("JazzCash mobile number");
     await input.waitFor();await page.waitForTimeout(1100);
     assert.equal(await input.inputValue(),"");
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);
     await page.screenshot({path:"public-unsubscribe-"+view+".png",animations:"disabled",fullPage:true});
     const lookup=async()=>{
       await input.fill(local(f));await page.getByRole("button",{name:"Unsubscribe",exact:true}).click();
       await page.getByText(/cancel your Premium Yearly/).waitFor();
     };
     step="keep subscription";await lookup();
     await page.getByRole("button",{name:"Keep my subscription"}).click();await input.waitFor();
     assert.equal(actions,0);
     assert.equal((await read("/commercial/account")).entitlement?.status,"active");
     step="number confirmation";await lookup();
     await confirm(()=>page.getByRole("button",{name:/Yes, cancel/}).click());
   }else{
     await page.goto("/en/account");
     await page.getByText("Premium Status: Active",{exact:true}).waitFor();
     const button=page.getByRole("button",{name:"Unsubscribe",exact:true});
     step="dismiss account confirmation";page.once("dialog",d=>d.dismiss());await button.click();
     assert.equal(actions,0);assert.equal((await read("/commercial/account")).entitlement?.status,"active");
     step="account confirmation";page.once("dialog",d=>d.accept());await confirm(()=>button.click());
   }
   step="verify no reactivation";
   assert.equal(actions,1);assert.equal(direct,0);await empty();
   assert.equal((await read("/commercial/account")).entitlement,null);
   assert.equal((await post(root)).status(),409);
   if(form)assert.equal((await post(root+"/lookup",{msisdn:local(f)})).status(),404);
   await page.goto("/en/account");
   for(let n=0;n<2;n++){
     if(n)await page.reload();
     await page.getByText("Premium Status: Inactive",{exact:true}).waitFor();
     await page.getByRole("heading",{name:"Premium status",exact:true}).waitFor();
     assert.equal(await page.getByRole("button",{name:"Unsubscribe",exact:true}).count(),0);
   }
   await empty();assert.equal((await read("/commercial/account")).entitlement,null);
   console.log("CANCELLATION_PASS "+f.mode+" "+(form?"number":"account")+" kept, cancelled once, retry 409, two reload checks, fresh upstream empty");
   if(!form){
     step="controlled billing-only display and safe failure";
     let count=0;
     await page.route(web+v1+"/billing/status",r=>r.fulfill({json:{
       wallet:{status:"none"},alreadySubscribed:false,
       status:{wallet_linked:false,subscription_status:"payment_failed",current_period_paid:false},
       subscriptions:[{id:"fixture",plan_code:"monthly",status:"payment_failed",currency:"PKR",interval:"monthly",amount_minor:99000}]
     }}));
     await page.route(web+v1+root,r=>{
       count++;
       return r.fulfill({status:[503,409,200][count-1],json:count===3?{cancelled:true}:{}});
     });
     await page.reload();
     await page.getByText("Billing subscription open",{exact:true}).waitFor();
     const button=page.getByRole("button",{name:"Unsubscribe",exact:true});
     for(const message of [/Cancellation could not be confirmed/,/No active Premium subscription was found/]){
       page.once("dialog",d=>d.accept());await button.click();
       await page.getByText(message).waitFor();assert.equal(new URL(page.url()).pathname,"/en/account");
     }
     page.once("dialog",d=>d.accept());await button.click();
     await page.waitForURL(u=>u.origin===web&&u.pathname==="/en/pricing"&&u.searchParams.get("unsubscribed")==="1");
     assert.equal(count,3);assert.equal(direct,0);
     console.log("BILLING_UI_STUB_PASS "+view+" remote-only failure status, 503, 409, explicit success");
   }
 }catch(e){
   console.log("CHECK_FAILED "+f.mode+" "+step+" "+e.name+" "+(e.stack?.match(/verify.mjs:(\d+)/)?.[1]??"unknown")+" "+(typeof e.actual==="number"?e.actual:""));
   process.exitCode=1;
 }finally{if(ctx)await ctx.close();await api.dispose();}
}
try{for(const [i,f] of fixtures.entries())await run(f,i)}finally{await browser.close()}

import {test,expect} from "@playwright/test";
const web="https://skillupshop.codistan.org";
const checkout=web+"/api/v1/premium/billing/jazzcash-v11/link/start";
for(const [plan,notice] of [["monthly",/990\s*\/\s*month/i],["yearly",/4,?999\s*\/\s*year/i]]){
 test("disclosure, opt-in and selected plan for "+plan+" before any live wallet request",async({page})=>{
  const selected=[];
  const exercise=async route=>{
    const req=route.request();
    if(req.url()===checkout&&req.method()==="POST"){
      const body=req.postDataJSON();
      selected.push([body.planCode,body.consentToAutoPay]);
      return route.fulfill({status:400,json:{message:"Sandbox form check complete."}});
    }
    if(new URL(req.url()).origin===web&&req.method()==="GET")return route.continue();
    return route.abort();
  };
  await page.route("**/*",exercise);
  const r=await page.goto(web+"/mainLanding?utm=qa320&package="+plan+"&parameter=sandbox&payment=jazzcash");
  expect(r.status()).toBe(200);
  const card=page.locator("section:has(#jazzcash-number)").last();
  await expect(card).toBeVisible();
  await page.waitForTimeout(750);
  const content=await card.innerText();
  const agree=card.locator("input[name=agree]");
  await expect(agree).not.toBeChecked();
  await expect(agree).toHaveAccessibleName(/recurring JazzCash payments/i);
  expect(content).toMatch(notice);
  expect(content).not.toMatch(plan==="monthly"?/4,?999\s*\/\s*year/i:/990\s*\/\s*month/i);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(2);
  const number=card.locator("#jazzcash-number");
  const submit=card.locator('button[type=submit]');
  await number.fill("03990000000");
  await submit.focus();await page.keyboard.press("Enter");
  expect(await agree.evaluate(x=>x.validity.valueMissing)).toBe(true);
  expect(selected).toHaveLength(0);
  await agree.focus();await page.keyboard.press("Space");
  await expect(agree).toBeChecked();
  await submit.focus();await page.keyboard.press("Enter");
  await expect.poll(()=>selected).toEqual([["premium-"+plan,true]]);
  console.log("NOTICE_OK "+JSON.stringify({plan,preselected:false,attempts:1,sentToGateway:0}));
 });
}

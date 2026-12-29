import {test,expect} from "@playwright/test";
for(const [plan,notice] of [["monthly",/990\s*\/\s*month/i],["yearly",/4,?999\s*\/\s*year/i]]){
 test("disclosure for "+plan+" matches the chosen plan before any payment",async({page})=>{
  const base="https://skillupshop.codistan.org";
  await page.route("**/*",r=>new URL(r.request().url()).origin===base&&r.request().method()==="GET"?r.continue():r.abort());
  const r=await page.goto(base+"/mainLanding?utm=qa320&package="+plan+"&parameter=sandbox&payment=jazzcash");
  expect(r.status()).toBe(200);
  const card=page.locator("section:has(#jazzcash-number)").last();
  await expect(card).toBeVisible();
  const content=await card.innerText();
  console.log("DISCLOSURE "+JSON.stringify({plan,monthly:/990\s*\/\s*month/i.test(content),yearly:/4,?999\s*\/\s*year/i.test(content),preselected:await card.locator("input[name=agree]").isChecked()}));
  expect(content).toMatch(notice);
 });
}

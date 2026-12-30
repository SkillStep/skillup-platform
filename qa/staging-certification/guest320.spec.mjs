import {test,expect} from "@playwright/test";
test("Monthly and yearly price cards fit and show the launch prices",async({page})=>{
 await page.goto("/en/pricing");
 await expect(page.getByText(/(?:PKR|Rs)\s*990/).first()).toBeVisible();
 await expect(page.getByText(/(?:PKR|Rs)\s*4,999/).first()).toBeVisible();
 await expect(page.getByRole("link",{name:"Select Plan"}).first()).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(2);
});
test("Guest account and progress endpoints require authentication",async({request})=>{
 for(const path of ["/api/v1/auth/session","/api/v1/account/capabilities","/api/v1/billing/status","/api/v1/billing/payments"]){
   const r=await request.get(path,{maxRedirects:0});expect(r.status()).toBe(401);
 }
});
test("All ten paths expose six modules each, 258 unique learner links, no secondary assessment",async({page})=>{
 const levels=new Set();
 for(const slug of ["ai-tools-study-work","applied-ai-workflows","cybersecurity-digital-safety","data-analytics-dashboards","digital-marketing-foundations","freelancing-foundations","interview-workplace-communication","practical-english-study-work","prompt-engineering-generative-ai","sales-client-negotiation"]){
   const r=await page.goto("/en/paths/"+slug);expect(r.status()).toBe(200);
   await expect(page.locator("ol > li > strong")).toHaveCount(6);
   await expect(page.getByText(/Module assessments|manual review/i)).toHaveCount(0);
   const hrefs=await page.locator('ol ol a[href*="/learn/"]').evaluateAll(links=>links.map(a=>a.getAttribute("href")));
   expect(hrefs.length).toBeGreaterThanOrEqual(21);
   hrefs.forEach(x=>levels.add(x));
 }
 expect(levels.size).toBe(258);
});
const origin="https://skillupshop.codistan.org";
const route="/api/v1/commercial/premium/unsubscribe";
const fixture="03990000123";
const submit=async page=>{
 await page.goto('/en/unsubscribe');
 await expect(page.getByRole('heading',{name:/Unsubscribe from Premium/i})).toBeVisible();
 await page.getByLabel('JazzCash mobile number').fill(fixture);
 await page.getByRole('button',{name:'Unsubscribe',exact:true}).click();
};
test("Guests cannot query or change a subscription, or leak a number in the return URL",async({page,request})=>{
 for(const target of ["","/lookup","/confirm"]){
   const r=await request.post(route+target,{headers:{origin},data:{msisdn:fixture,confirm:true},maxRedirects:0});
   expect(r.status()).toBe(401);
 }
 await submit(page);
 await page.waitForURL(u=>u.pathname==='/en/sign-in');
 expect(new URL(page.url()).searchParams.get("returnTo")).toBe("/en/unsubscribe");
 expect(page.url()).not.toContain(fixture);
});
test("Invalid number stays on form with accessible feedback and no request",async({page})=>{
 let requests=0;
 page.on('request',r=>{if(r.url().includes(route))requests++});
 await page.goto('/en/unsubscribe');
 await page.getByLabel("JazzCash mobile number").fill("12345");
 await page.getByRole("button",{name:"Unsubscribe",exact:true}).click();
 await expect(page.locator('section[aria-labelledby=unsubscribe-card-title]').getByRole('alert')).toContainText("valid JazzCash");
 expect(requests).toBe(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(2);
});
test("Controlled form responses prevent false success on provider failure or inactive plan",async({page})=>{
 let confirmations=0;
 await page.route('**'+route+'/**',async r=>{
   if(r.request().url().endsWith('/lookup'))return r.fulfill({json:{subscribed:true,planCode:'premium-yearly'}});
   confirmations++;
   const status=[503,200,409][confirmations-1];
   await r.fulfill({status,json:status===409?{cancelled:false}:{}});
 });
 await submit(page);
 await expect(page.getByText(/cancel your Premium Yearly/)).toBeVisible();
 const cancel=page.getByRole('button',{name:/Yes, cancel/});
 await cancel.click();
 await expect(page.locator('section[aria-labelledby=unsubscribe-card-title]').getByRole('alert')).toContainText(/try again/i);
 await cancel.click();
 await expect(page.locator('section[aria-labelledby=unsubscribe-card-title]').getByRole('alert')).toContainText(/could not be completed/i);
 await cancel.click();
 await expect(page.locator('section[aria-labelledby=unsubscribe-card-title]').getByRole('alert')).toContainText(/active subscription/i);
 await expect(page.getByLabel("JazzCash mobile number")).toBeVisible();
 expect(new URL(page.url()).pathname).toEqual('/en/unsubscribe');
 expect(confirmations).toBe(3);
});

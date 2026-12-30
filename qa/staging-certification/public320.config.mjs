import {defineConfig} from "@playwright/test";
export default defineConfig({
 testDir:".",testMatch:["**/tests/public.spec.mjs","**/tests/accessibility-public.spec.mjs","**/guest320.spec.mjs","**/disclosure320.spec.mjs"],
 workers:1,retries:0,reporter:"list",timeout:40000,expect:{timeout:10000},
 use:{baseURL:"https://skillupshop.codistan.org",serviceWorkers:"block",trace:"off",video:"off",screenshot:"off",
   launchOptions:{args:["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE skillupshop.codistan.org"]}},
 projects:[{name:"desktop",use:{viewport:{width:1440,height:900}}},
  {name:"mobile",use:{viewport:{width:360,height:800},isMobile:true,hasTouch:true}}],
});

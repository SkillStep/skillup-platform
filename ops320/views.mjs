// Run from qa/staging-certification. Only these two ephemeral users may play.
import {randomUUID} from "node:crypto";
import {request} from "@playwright/test";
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
async function regression(){
 const clients=await Promise.all(fixtures.map(f=>request.newContext({baseURL:webURL,extraHTTPHeaders:{origin:webURL},storageState:WORK+"/"+f.mode+".state",timeout:25000})));
 const result={skills:0,distinctSessions:0,corrected:0,incorrect:0,written:0,resumed:0,replays:0,choices:0,changedOrder:0,invalid:0};
 let position="preflight";
 const call=async(k,path,data,expected=200)=>{
  const when=Math.max(slot,Date.now());slot=when+760;await delay(Math.max(0,when-Date.now()));
  const url="/api/v1/gameplay/"+path;
  const res=await clients[k].fetch(url,{...(data?{method:"POST",data}:{method:"GET"}),maxRedirects:0});
  status(res,expected);
  if(expected===400)return;
  return res.json();
 };
 try{
  for(const skill of skills){
   const level=levels.find(l=>l.skill===skill);
   const init="levels/"+level.levelId+"/sessions";
   position="start "+skill;
   const first=await call(0,init,{locale:"en"},201),second=await call(1,init,{locale:"en"},201);
   assert.notEqual(first.id,second.id);result.distinctSessions++;
   const learners=[first,second];
   const path=k=>"sessions/"+learners[k].id;
   for(const [i,q] of level.challenges.entries()){
     position=skill+" question "+(i+1);
     for(const s of learners){
       assertNoKeys(s);
       assert.equal(s.levelVersionId,versionOf(level));assert.equal(s.currentChallengeOrdinal,i);
       assert.equal(s.currentChallenge.id,q.id);assert.equal(s.currentChallenge.prompt,q.prompt);
     }
     if(["multiple_choice","scenario"].includes(q.type)){
       const seq=learners.map(s=>s.currentChallenge.options.map(o=>o.key));
       for(const keys of seq){assert.equal(new Set(keys).size,5);assert.deepEqual([...keys].sort(),q.options.map(o=>o.key).sort())}
       result.choices++;
       if(seq[0].join(",")!==seq[1].join(","))result.changedOrder++;
     }
     for(const k of [0,1]){
       const s=learners[k],current=s.currentChallenge;
       const body=response=>({challengeId:current.id,challengeVersionId:current.versionId,idempotencyKey:randomUUID(),response});
       const submit=path(k)+"/submissions";
       if(k===0){
         if(i===0){await call(k,submit,body({type:"invalid"}),400);result.invalid++}
         const wrong=await call(k,submit,body(responseFor(q,false)));
         assert.equal(wrong.result.status,"incorrect");assert.equal(wrong.result.awardedPoints,0);
         assert.equal(wrong.result.attemptNumber,1);assert.equal(wrong.result.retryAllowed,true);
         assert.equal(wrong.session.awardedPoints,i*10);assert.ok(wrong.result.explanation.startsWith("Expected answer: ")&&wrong.result.explanation.endsWith(q.explanation));result.incorrect++;
         if(q.type==="short_response"||q.type==="fill_blank")result.written++;
         const refreshed=await call(k,path(k));
         assert.deepEqual(refreshed.currentChallenge,current);assert.equal(refreshed.attemptsUsed,1);result.resumed++;
       }
       const requestBody=body(responseFor(q,true));
       const right=await call(k,submit,requestBody);
       assert.equal(right.result.status,"correct");assert.equal(right.result.attemptNumber,k?1:2);
       assert.equal(right.result.awardedPoints,10);assert.ok(right.result.explanation.endsWith(q.explanation));
       assert.equal(right.session.awardedPoints,(i+1)*10);
       if(k===0)result.corrected++;
       if(i===9){
         const again=await call(k,submit,requestBody);
         assert.equal(again.session.awardedPoints,100);assert.equal(again.result.attemptNumber,k?1:2);
         assert.equal(again.session.state,"completed");result.replays++;
       }
       learners[k]=right.session;
     }
   }
   result.skills++;console.log("RETRY_OK "+skill);
  }
  assert.ok(result.choices>=40&&result.changedOrder>=30&&result.incorrect===100&&result.corrected===100&&result.resumed===100&&result.replays===20);
  console.log("LIVE_RETRY_RESULT "+JSON.stringify(result));
 }catch(e){console.error("REGRESSION_STOP "+position+" "+JSON.stringify(sanitized(e)));process.exitCode=1}
 finally{await Promise.all(clients.map(c=>c.dispose()))}
}
try{
 if(process.argv[2]==="retries")await regression();
 else if(process.argv[2]==="check")for(const f of fixtures)await setup(f,false);
 else throw Error("mode");
}catch(e){console.error("Staging QA stop "+JSON.stringify(sanitized(e)));process.exitCode=1}

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
export const fixtureURL="http://127.0.0.1:3001";
export const webURL="http://127.0.0.1:3000";
assert.equal(process.env.APP_ENV,"test");
assert.equal(process.env.DATABASE_URL,"postgresql://lp_fixture:fixture_only@127.0.0.1:5432/lp_fixture");
assert.equal(process.env.QA_DISPOSABLE_FIXTURE,"skillup-actual-bank-rollback-only");
assert.equal(process.env.GITHUB_REPOSITORY,"SkillStep/aifs-private-assessment-bank");
const bankRoot=resolve(process.env.LEVEL_PRACTICE_PRIVATE_BANK);
const manifest=JSON.parse(readFileSync(resolve(bankRoot,"bank-manifest.json")));
export const digest="e87aaaa8d846362579d9923b76776688c2eed9a1cbc1fa3c55b7dbdf34a9dee7";
const sha=x=>createHash("sha256").update(x).digest("hex");
assert.equal(manifest.bankSetSha256,digest);
assert.equal(sha(manifest.skillBanks.map(x=>x.sha256).join("\n")),digest);
export const sourceLevels=new Map(manifest.skillBanks.flatMap(x=>{
 const bytes=readFileSync(resolve(bankRoot,x.path));assert.equal(sha(bytes),x.sha256);
 return JSON.parse(bytes).levels.map(l=>[l.levelId,l]);
}));
export const map=JSON.parse(readFileSync(process.env.QA_FIXTURE_MAP));
assert.equal(map.digest,digest);assert.equal(map.levels.length,258);
export const id=()=>randomUUID();
const blocked=new Set(["privateEvaluation","private_evaluation","acceptedAnswers","correctOptionKeys","correctOptionKey","correctPairs","correctOrder","alternativeOrders","negativeExamples"]);
export function assertNoKeys(x){
 if(x&&typeof x==="object")for(const [key,val] of Object.entries(x)){
  assert.ok(!blocked.has(key),"Private scoring key exposed");
  assertNoKeys(val);
 }
}
export function responseFor(q,correct=true) {
 const e=q.privateEvaluation,type=q.type;
 switch(type) {
  case "multiple_choice":case "scenario":return {type,selectedOptionKeys:correct?e.correctOptionKeys:[q.options.find(o=>!e.correctOptionKeys.includes(o.key)).key]};
  case "true_false":return {type,selectedOptionKey:correct?e.correctOptionKey:q.options.find(o=>o.key!==e.correctOptionKey).key};
  case "ordering":return {type,orderedOptionKeys:correct?e.correctOrder:[...e.correctOrder].reverse()};
  case "matching":return {type,matches:correct?e.correctPairs:e.correctPairs.map((p,i)=>({...p,rightKey:e.correctPairs[(i+1)%e.correctPairs.length].rightKey}))};
  case "fill_blank":case "short_response":return {type,value:e.numeric?(correct?String(e.numeric.value):String(e.numeric.value+1000000)):correct?e.acceptedAnswers[0]:q.negativeExamples[0]};
 }
 throw Error("Unknown format");
}
export async function request(path,{token=map.users.api.token,body,expected=200,method=body===undefined?"GET":"POST"}={}){
 const headers={origin:webURL};
 if(token)headers.cookie="skillup_session="+token;
 if(body!==undefined)headers["content-type"]="application/json";
 const r=await fetch(fixtureURL+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"manual"});
 assert.equal(r.status,expected,"Unexpected HTTP response "+r.status+" expected "+expected+" at "+path.split("/").slice(0,5).join("/"));
 const data=await r.json();
 return data;
}

import test from "node:test";
import assert from "node:assert/strict";
import {draftRequirements} from "../src/lib/draftRequirements.mjs";
const now=Date.UTC(2026,11,17),day=86400000;
const info={description:"x".repeat(30),location:"Toronto",pay:"$25 CAD/hour"};
test("Title alone leaves four publication requirements",()=>assert.equal(draftRequirements({info:{title:"Designer"},deadline:null},now).length,4));
for(const days of [-1,0,1,180,181])test("Deadline offset "+days,()=>{
 assert.equal(draftRequirements({info,deadline:new Date(now+days*day).toISOString()},now).length,days>0&&days<=180?0:1);
});
test("Whitespace is incomplete",()=>assert.equal(draftRequirements({info:{...info,pay:"  ",description:" x "},deadline:new Date(now+day).toISOString()},now).length,2));

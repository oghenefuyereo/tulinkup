import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const recruitment=read("src/components/Recruitment.js");
const board=recruitment.split("function Board(")[1].split("export function Jobs(")[0];
test("Discovery cards link to details and retain save without inline applications",()=>{
 assert.match(board,/href=\{jobPath\(x.id\)\}/);
 assert.match(board,/op:"save"/);
 assert.doesNotMatch(board,/x.info.description|<ApplicationPanel|<ShareJob/);
});
test("Details retain access and application controls",()=>{
 const detail=read("src/app/(platform)/jobs/[jobId]/page.js");
 assert.match(detail,/<JobAccess/); assert.match(detail,/Back to jobs/); assert.doesNotMatch(detail,/<Jobs|<RoleSummary/); assert.match(recruitment,/<ShareJob id=\{id\}/);
 assert.match(recruitment.split("function StudentJob(")[1].split("function BrandManager(")[0],/<ApplicationPanel/);
});
test("Careers sidebar excludes tutoring recommendations",()=>{
 const sidebar=read("src/components/feed/FeedRightSidebar.js");
 const section=sidebar.split('else if (isSection("/jobs"))')[1].split('else if')[0];
 assert.match(section,/careerTools/); assert.doesNotMatch(section,/tutors|subjects|classes/);
});

test("Job detail refresh is hidden except on loading failure",()=>{
 assert.match(recruitment,/mode!=="student"\|\|params.op!=="detail"\|\|current\?\.error/);
 assert.match(recruitment,/params.op==="detail"\?"Retry"/);
 assert.match(recruitment,/callback\?\.\(result\)/);
});

import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {canOpen} from "../src/lib/employerDashboard.mjs";
const source=name=>readFileSync(new URL("../src/components/"+name,import.meta.url),"utf8");
test("preapproval employers get only official support, not applicant access",()=>{
 for(const state of ["new","pending","declined"]){assert.equal(canOpen(state,"messages"),true);assert.equal(canOpen(state,"applicants"),false);}
 assert.equal(canOpen("suspended","messages"),false);
 const dashboard=source("EmployerDashboard.js");
 assert.match(dashboard,/\{approved&&<button[^>]*aria-pressed=\{tab==="applicants"\}/);
 assert.match(dashboard,/tab==="support"\|\|!approved\?<SupportThread/);
 assert.doesNotMatch(dashboard,/Review message · \{account.reason\}/);
 assert.match(dashboard,/Number\(summary\[k\]\|\|0\)\+Number\(support\?\.unread\|\|0\)/);
});
test("official conversation uses dedicated support actions and only marks incoming messages",()=>{
 const inbox=source("EmployerSupportInbox.js");
 assert.match(inbox,/m.fromAdmin!==admin&&!m.readAt/);
 assert.match(inbox,/op:"supportRead"/);
 assert.match(inbox,/op:"supportSend"/);
 assert.match(inbox,/requestId:sendKey.current.id/);
 assert.match(inbox,/op:"supportInbox"/);
 assert.match(inbox,/visibilityState==="visible"/);
 const recruitment=source("Recruitment.js");
 assert.match(recruitment,/<AdminEmployerSupport request=\{api\}/);
});

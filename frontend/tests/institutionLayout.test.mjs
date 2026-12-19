import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=f=>readFileSync(new URL("../src/components/"+f,import.meta.url),"utf8");
test("Institution header is isolated and brand is not a link",()=>{const h=read("Header.js");const a=h.indexOf('if (pathname === "/institutions/dashboard"');const b=h.indexOf("// Authentication pages must never");assert.ok(a>=0&&b>a);assert.match(h.slice(a,b),/<Logo staticBrand/);assert.doesNotMatch(h.slice(a,b),/<nav|NotificationBell|UserAvatar/);assert.match(read("Logo.js"),/staticBrand \? "span" :/);assert.match(read("Logo.js"),/staticBrand \? \{\} : \{ href \}/);});
test("Responsive institution navigation preserves permission gates and operations",()=>{const s=read("SchoolPortal.js");for(const t of ['school.campus?','school.primary?','run("load",{},key,0)','run("logout")','aria-expanded={menuOpen}','lg:grid-cols','InstitutionSignIn','<Recruiter mode="school"','<PeerApplications staff'])assert.ok(s.includes(t),t);});

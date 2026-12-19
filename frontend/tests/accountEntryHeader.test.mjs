import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=file=>readFileSync(new URL("../src/"+file,import.meta.url),"utf8");
const {isPlatformRoute,isMeetingRoomRoute,isAccountEntryPath,isMinimalAuthRoute}=await import("data:text/javascript;base64,"+Buffer.from(read("lib/platformRoutes.js")).toString("base64"));
for(const path of ["/login","/register","/reset-password","/forgot-password","/verify-email","/employers","/institutions/dashboard"]){
 test(path+" uses the shared platform header",()=>{
  for(const url of [path,path+"/"]){
   assert.equal(isAccountEntryPath(url),true);assert.equal(isPlatformRoute(url),true);
   assert.equal(isMeetingRoomRoute(url),false);
  }
  assert.equal(isAccountEntryPath(path+"-other"),false);
 });
}
test("Keep focused booking and meeting navigation",()=>{
 assert.equal(isPlatformRoute("/tutors/test/book"),false);
 assert.equal(isMeetingRoomRoute("/meetings/123/room"),true);
 assert.equal(isAccountEntryPath("/"),false);
 assert.equal(isPlatformRoute("/"),true);
});
test("Login and registration rely on the header for branding",()=>{
 assert.doesNotMatch(read("components/AuthForm.jsx"),/<Logo\b/);
});

test("Account entry pages use the minimal layout",()=>{
 for(const path of ["/login","/register","/forgot-password","/reset-password","/verify-email","/employers","/admin-mfa","/accept-admin-invitation","/institutions/partner","/institutions/partner/verify","/institutions/demo","/institutions/onboarding"]){
  assert.equal(isMinimalAuthRoute(path),true);
  assert.equal(isMinimalAuthRoute(path+"/"),true);
 }
 for(const path of [null,"/","/jobs","/dashboard/employer","/institutions/dashboard","/login-other","/login/extra"]){
  assert.equal(isMinimalAuthRoute(path),false);
 }
});
test("Authentication header returns before platform navigation",()=>{
 const header=read("components/Header.js");
 const start=header.indexOf("if (isMinimalAuthRoute(pathname))");
 const end=header.indexOf("// Employer sign-in uses a dedicated session");
 assert.ok(start>=0 && end>start && end<header.indexOf("if (isPlatformRoute(pathname) || isDashboardRoute)"));
 const focused=header.slice(start,end);
 assert.match(focused,/<Logo\s*\/>/);
 assert.doesNotMatch(focused,/<form|<nav|Get started|NotificationBell|UserAvatar/);
 assert.match(read("app/layout.js"),/<AuthFooter\s*\/>/);
});

test("All account entry flows use the shared card",()=>{
 for(const file of ["components/AuthForm.jsx","components/InstitutionSignIn.js",
   "components/AccountEmailForm.js","components/AcceptAdministratorInvitation.js",
   "components/InstitutionSetup.js","components/Recruitment.js","app/admin-mfa/page.js",
   "app/institutions/partner/PartnershipForm.js","app/institutions/partner/verify/page.js"]){
   assert.match(read(file),/<AuthCard\b/,file);
 }
});
test("Employer registration and sign-in have distinct destinations",()=>{
 const links=read("components/InstitutionPartnership.jsx");
 assert.match(links,/href="\/employers\?mode=register">Join as an employer/);
 assert.match(links,/href="\/employers">Employer sign-in/);
 assert.match(read("app/employers/page.js"),/mode === "register"/);
});

test("Login branding stays in place and other signed-out forms skip the learning feed",()=>{
 const header=read("components/Header.js");
 assert.ok(header.includes('const onLogin = pathname === "/login" || pathname === "/login/"'));
 assert.ok(header.includes('onLogin ? <Logo staticBrand /> : user ? <Logo /> : <Logo href="/login" />'));
 const logo=read("components/Logo.js");
 assert.ok(logo.includes('staticBrand ? {} : { href }'));
 assert.ok(logo.includes('href = "/"'));
});

test("Employer portal logo returns to employer overview, never the learner login",()=>{
 const header=read("components/Header.js");
 const employer=header.slice(header.indexOf("// Employer sign-in uses a dedicated session"),header.indexOf("// Keep only the brand in a meeting room"));
 assert.match(employer,/pathname === "\/dashboard\/employer" \|\| pathname === "\/dashboard\/employer\/"/);
 assert.match(employer,/<Logo href="#overview" ariaLabel="TuLinkUp employer overview" \/>/);
 assert.doesNotMatch(employer,/<Logo\s*\/>|href="\/login"/);
 assert.match(read("components/Logo.js"),/href\.startsWith\("#"\) \? "a" : Link/);
 // Existing institution and personal-account branding are not changed.
 assert.match(header,/aria-label="TuLinkUp institution header"[\s\S]*?<Logo staticBrand \/>/);
});

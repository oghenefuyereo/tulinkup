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

test("Only personal authentication pages use the minimal layout",()=>{
 for(const path of ["/login","/register","/forgot-password","/reset-password","/verify-email"]){
  assert.equal(isMinimalAuthRoute(path),true);
  assert.equal(isMinimalAuthRoute(path+"/"),true);
 }
 for(const path of [null,"/","/jobs","/employers","/institutions/dashboard","/login-other","/login/extra"]){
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

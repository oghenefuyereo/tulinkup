import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=file=>readFileSync(new URL("../src/"+file,import.meta.url),"utf8");
const {isPlatformRoute,isMeetingRoomRoute,isAccountEntryPath}=await import("data:text/javascript;base64,"+Buffer.from(read("lib/platformRoutes.js")).toString("base64"));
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

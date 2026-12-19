"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {saveWorkspaceMode}=require("../src/services/personalWorkspaceService");
const user={userId:"9",role:"student",sessionVersion:2,verificationRequired:false};
test("workspace persistence uses verified session identity and permits each personal mode",async()=>{
 for(const role of ["student","tutor"])for(const mode of ["learner","educator","professional"]){
  const db={query:async(sql,params)=>{assert.match(sql,/set_personal_workspace_mode/);assert.deepEqual(params,["9",2,mode]);return {rows:[{mode}]};}};
  assert.equal(await saveWorkspaceMode(db,{...user,role},{mode}),mode);
 }
});
test("workspace endpoint rejects spoofed role, actor ID and invalid modes",async()=>{
 const db={query(){throw Error("unexpected database call");}};
 for(const body of [{mode:"admin"},{mode:"learner",role:"tutor"},{mode:"professional",userId:"8"},{mode:null},{}])
  await assert.rejects(saveWorkspaceMode(db,user,body),{status:400});
 for(const actor of [null,{...user,role:"admin"},{...user,verificationRequired:true},{...user,sessionVersion:null}])
  await assert.rejects(saveWorkspaceMode(db,actor,{mode:"learner"}),{status:403});
});
test("database denial or mismatched confirmation fails closed",async()=>{
 await assert.rejects(saveWorkspaceMode({query(){throw Object.assign(Error(),{code:"42501"});}},user,{mode:"professional"}),{status:403});
 await assert.rejects(saveWorkspaceMode({query:async()=>({rows:[{mode:"learner"}]})},user,{mode:"professional"}),{status:503});
});

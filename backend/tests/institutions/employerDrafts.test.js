const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {validate,createRecruitment}=require("../../src/services/recruitment");
const origin="https://site.example",session="a".repeat(64),id=randomUUID();
const draft={op:"createDraft",session,id,title:" Designer ",type:"Internship",arrangement:"Hybrid",pay:"",description:"",location:"",deadline:null};
test("Incomplete draft forwarded with authenticated session digest",async()=>{
 const db={query:async(sql,args)=>({rows:[{value:{args}}]})};
 const {args}=await createRecruitment({db,origin}).call("employer",draft);
 assert.equal(args[5],"createDraft");assert.notEqual(args[4],session);assert.match(args[4],/^[a-f0-9]{64}$/);
 assert.equal(args[6].info.title,"Designer");assert.equal(args[6].deadline,null);assert.ok(!("session" in args[6]));
});
for(const change of [{title:" "},{type:"Campus event"},{company:id},{session:null},{deadline:"tomorrow"},{op:"editDraft",revision:0},{op:"publish"}])
 test("Invalid draft or incomplete publication "+JSON.stringify(change),()=>assert.throws(()=>validate("employer",{...draft,...change},origin)));
for(const mode of ["student","school","admin"])test(mode+" cannot create employer drafts",()=>assert.throws(()=>validate(mode,draft,origin)));
for(const op of ["deleteDraft","publishDraft"]){
 const input={op,id,revision:2,session};
 test(op+" only accepts a versioned reference",()=>{
 assert.deepEqual(validate("employer",input,origin),{id,revision:2});
 assert.throws(()=>validate("employer",{...input,title:"Override"},origin));
 });
}

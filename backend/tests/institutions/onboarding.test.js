"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {randomUUID,createHash}=require("node:crypto");
const {createOnboarding,logo}=require("../../src/services/institutionOnboarding");
const application=randomUUID(),challenge=randomUUID(),origin="https://test.invalid",token="c".repeat(64);
const admin={role:"admin",userId:"8",sessionVersion:2,sessionDigest:"a".repeat(64),adminAccess:{tier:"super_admin"}};
const base={application,version:1},profile={op:"accept",token,name:"Test College",summary:"A test institution",logo:null,color:"#001133",authorized:true};
function fixture(opts={}){
 const calls=[],messages=[],dns=[];
 const service=createOnboarding({origin,db:{async query(sql,args){
  calls.push(args);assert.match(sql,/^SELECT public.institution_setup/);
  return {rows:[{value:({get:{version:1,challenge,domain:"demo.invalid",status:"review"},preview:{primary:opts.primary??true},invite:{recipient:"admin@demo.invalid",version:2},staff:{recipient:"staff@demo.invalid",version:2}})[args[6]]||{status:"review"}}]};
 }},mail:async m=>{messages.push(m);return {sent:!opts.fail};},lookup:async name=>{
  dns.push(name);if(opts.code)throw Object.assign(new Error(),{code:opts.code});
  return opts.txt||[["tulinkup-verification=",challenge]];
 }});
 return {...service,calls,messages,dns};
}
for(const user of [null,{...admin,role:"student"},{...admin,adminAccess:{tier:"admin"}},{...admin,sessionDigest:null}])
 test("Reject unprivileged session "+JSON.stringify([user?.role,user?.adminAccess.tier,!!user?.sessionDigest]),async()=>{
  const m=fixture();await assert.rejects(m.setup({...base,op:"invite"},user),{code:"42501"});assert.equal(m.calls.length,0);
 });
for(const body of [{op:"invite",email:"other@x.org"},{op:"verify",challenge},{op:"activate",reason:" "},{op:"__proto__"},{op:"revoke",staffId:"bad"},{op:"staff",email:"b@x.org\ncc:x"},{op:"get",version:-1},{op:"get",application:"bad"}])
 test("Reject "+JSON.stringify(body),async()=>{const m=fixture();await assert.rejects(m.setup({...base,...body},admin),{code:"22023"});assert.equal(m.calls.length,0);});
test("Primary invite uses server address and stores digest only",async()=>{
 const m=fixture(),r=await m.setup({...base,op:"invite"},admin);
 assert.deepEqual(r,{sent:true,version:2});const msg=m.messages[0];
 assert.equal(msg.to,"admin@demo.invalid");
 const proof=msg.text.split("#token=")[1];assert.match(proof,/^[a-f0-9]{64}$/);
 assert.equal(m.calls[0][7].digest,createHash("sha256").update(proof).digest("hex"));
 assert(!JSON.stringify(m.calls).includes(proof));assert.deepEqual(m.calls[0].slice(0,4),[origin,"8",2,admin.sessionDigest]);
});
test("Email failure visible",async()=>assert.equal((await fixture({fail:true}).setup({...base,op:"invite"},admin)).sent,false));
test("Staff address normalized",async()=>{const m=fixture();await m.setup({...base,op:"staff",email:"Staff@Demo.invalid"},admin);assert.equal(m.calls[0][7].email,"staff@demo.invalid");});
test("DNS exact match with split TXT strings",async()=>{
 const m=fixture();assert.equal((await m.setup({...base,op:"verify"},admin)).matched,true);
 assert.deepEqual(m.dns,["_tulinkup.demo.invalid."]);assert.deepEqual(m.calls[1][7],{challenge});
});
for(const opts of [{txt:[[challenge]]},{txt:[["tulinkup-verification="+challenge+"x"]]},{code:"ENODATA"},{code:"ENOTFOUND"}])
 test("DNS mismatch "+JSON.stringify(opts),async()=>{const m=fixture(opts);assert.equal((await m.setup({...base,op:"verify"},admin)).matched,false);assert.equal(m.calls.length,1);});
test("Stale DNS attempt denied",async()=>{const m=fixture();await assert.rejects(m.setup({...base,version:0,op:"verify"},admin),{code:"P0409"});assert.equal(m.dns.length,0);});
test("Profile accepted without platform login",async()=>{
 const m=fixture();await m.onboard(profile);assert.deepEqual(m.calls.map(c=>c[6]),["preview","accept"]);
 assert.deepEqual(m.calls[1].slice(1,6),[null,null,null,null,null]);assert.equal(m.calls[1][7].name,profile.name);
});
test("Secondary invite cannot change name",async()=>await assert.rejects(fixture({primary:false}).onboard(profile),{code:"22023"}));
test("Secondary admin accepts only assignment",async()=>{const m=fixture({primary:false});await m.onboard({op:"accept",token,authorized:true});assert(!("name" in m.calls[1][7]));});
for(const mod of [{token:"bad"},{authorized:false},{summary:" "},{name:""},{color:"red"},{logo:"data:image/svg+xml;base64,AAAA"},{admin:true}])
 test("Reject altered profile "+JSON.stringify(mod),async()=>{const m=fixture();await assert.rejects(m.onboard({...profile,...mod}),{code:"22023"});assert(!m.calls.some(c=>c[6]==="accept"));});
test("Large logo rejected",async()=>await assert.rejects(logo("data:image/png;base64,"+"a".repeat(360000)),{code:"22023"}));
test("Decode and strip to WebP with installed Sharp",{skip:!require.resolve.paths("sharp").some(path=>require("node:fs").existsSync(path+"/sharp"))},async()=>{
 const sharp=require("sharp"),png=await sharp({create:{width:350,height:350,channels:3,background:"red"}}).png().toBuffer();
 const result=await logo("data:image/png;base64,"+png.toString("base64"));assert.match(result,/^data:image\/webp;base64,/);
 assert.equal((await sharp(Buffer.from(result.split(",")[1],"base64")).metadata()).width,320);
});

"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto");
const {normalizeLogo}=require("../../src/services/jobLogo");
const {createRecruitment,validate}=require("../../src/services/recruitment");
const session="a".repeat(64),id=randomUUID(),origin="https://jobs.example";
const brand={op:"saveBrand",revision:1,visible:true,session,about:"Our company builds software.",location:"Toronto",industry:"Technology",image:"keep",logo:""};
const mock=(result={})=>{
 const queries=[];
 const service=createRecruitment({origin,db:{query:async(sql,params)=>{queries.push(params);return {rows:[{value:result}]};}}});
 return {queries,service};
};
test("Public job GET has no account credential or personal identity",async()=>{
 const {service,queries}=mock({id});
 assert.deepEqual(await service.publicPage("job",id),{id,origin});
 assert.deepEqual(queries[0],[origin,"web",null,null,null,"job",{id,page:0}]);
});
for(const [op,key,page] of [["resume",id],["brand",id],["job","../staff"],["company",id,"-1"],["company",id,["1"]]]){
 test("Reject malformed public access "+op+" "+String(page),async()=>{
 const {service,queries}=mock();await assert.rejects(service.publicPage(op,key,page),{code:"P0404"});assert.equal(queries.length,0);
 });
}
test("Member detail derives student from session",async()=>{
 const {service,queries}=mock();
 await service.call("student",{op:"detail",id},{role:"student",userId:"12"});
 assert.deepEqual(queries[0],[origin,"student","12",null,null,"detail",{id}]);
 await service.call("student",{op:"detail",id},{role:"tutor",userId:"12"});
 await assert.rejects(service.call("student",{op:"detail",id},{role:"admin",userId:"12"}));
});
for(const [name,change] of Object.entries({ownership:{company:id},missing:{session:null},short:{about:" "},stale:{revision:0},invalid:{visible:"yes"},file:{image:"replace"},unwanted:{logo:"unused"}}))
 test("Invalid brand "+name,()=>assert.throws(()=>validate("employer",{...brand,...change},origin)));
test("Visibility is owner-scoped and strictly boolean",()=>{
 const share={op:"shareJob",session,revision:1,id,visible:true};
 assert.deepEqual(validate("employer",share,origin),{revision:1,id,visible:true});
 for(const mode of ["school","admin","student"])assert.throws(()=>validate(mode,share,origin));
 assert.throws(()=>validate("employer",{...share,visible:1},origin));
});
test("Logo normalization strips metadata and constrains dimensions",async()=>{
 const sharp=require("sharp");
 const raw=await sharp({create:{width:500,height:200,channels:4,background:"blue"}}).withMetadata().png().toBuffer();
 const {queries,service}=mock();
 await service.call("employer",{...brand,image:"replace",logo:raw.toString("base64")});
 assert.deepEqual(queries.map(x=>x[5]),["brand","saveBrand"]);
 const meta=await sharp(Buffer.from(queries[1][6].logo,"base64")).metadata();
 assert.equal(meta.format,"webp");assert.equal(meta.width,320);assert.equal(meta.height,128);assert.equal(meta.exif,undefined);
});
test("Reject SVG, malformed raster and oversize files",async()=>{
 for(const input of [Buffer.from("<svg></svg>"),Buffer.from("ffd8ff","hex"),Buffer.alloc(524289)])await assert.rejects(normalizeLogo(input.toString("base64")),{code:"22023"});
});

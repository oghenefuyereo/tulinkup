import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {savedCompanyLogo,companyInitial} from "../src/lib/employerBrand.mjs";
const source=name=>readFileSync(new URL("../src/components/"+name,import.meta.url),"utf8");
const logo="UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEALmk0mk0iIiIiIgBoSygABc6zbAAA";
test("authenticated WebP logo is displayed without public URL or visibility dependency",()=>{
 assert.equal(savedCompanyLogo(logo),"data:image/webp;base64,"+logo);
 for(const value of [null,undefined,true,"https://evil.example/logo","data:image/svg+xml;base64,AAAA","UklGR",logo+"!","UklGR"+("A".repeat(180001))])assert.equal(savedCompanyLogo(value),"");
 assert.equal(companyInitial("Inovenatic Group"),"I");
 assert.equal(companyInitial(""),"C");
});
test("dashboard shares one approved-only brand panel across sidebar and editor",()=>{
 const dashboard=source("EmployerDashboard.js"), recruitment=source("Recruitment.js");
 assert.match(dashboard,/usePanel\("employer",\{op:"brand"\},account.state==="approved"\)/);
 assert.match(dashboard,/savedCompanyLogo\(brandPanel.lastData\?\.logo\)/);
 assert.match(dashboard,/<EmployerBrandLogo name=\{company\} src=\{logo\}/);
 assert.match(dashboard,/<BrandManager panel=\{brandPanel\}/);
 assert.match(dashboard,/brandPanel\.refresh\(\)/);
 assert.match(recruitment,/function BrandManager\(\{panel\}\)/);
 assert.match(recruitment,/savedCompanyLogo\(company.logo\)/);
 assert.match(recruitment,/run\(\{\.\.\.fields\(e\),op:"saveBrand"/);
 assert.match(recruitment,/if\(!enabled\)return;/);
});
test("private dashboard logo renders unoptimized with accessible name and error fallback",()=>{
 const component=source("EmployerBrandLogo.js");
 assert.match(component,/<Image unoptimized src=\{src\}/);
 assert.match(component,/onError=\{\(\)=>setFailedSrc\(src\)\}/);
 assert.match(component,/companyInitial\(name\)/);
 assert.match(component,/object-contain/);
 assert.doesNotMatch(component,/logoPath\(/);
});

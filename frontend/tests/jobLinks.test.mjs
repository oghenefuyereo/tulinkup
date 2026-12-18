import test from "node:test";
import assert from "node:assert/strict";
import {jobPath,shareLinks,logoPath} from "../src/lib/jobLinks.mjs";
const id="45292213-8938-42ad-a922-f33efc673231";
test("Job and company pages have stable distinct paths",()=>{
 assert.equal(jobPath(id),"/jobs/"+id);
 assert.equal(jobPath(id,true),"/jobs/companies/"+id);
 assert.equal(logoPath({id,revision:4}),"/api/company-logo/"+id+"?v=4");
});
test("Public links encode titles and preserve exact URL",()=>{
 const title="Design & testing #1 ✓";
 const links=shareLinks("https://test.invalid",jobPath(id),title);
 assert.equal(new URL(links.linkedin).searchParams.get("url"),links.href);
 assert.equal(new URL(links.whatsapp).searchParams.get("text"),title+" "+links.href);
});
test("Reject redirects and injected queries",()=>{
 assert.throws(()=>shareLinks("https://test.invalid","//other.invalid",""));
 assert.throws(()=>jobPath(id+"?token=private"));
});

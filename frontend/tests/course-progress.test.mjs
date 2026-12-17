import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {courseProxyTarget} from "../src/lib/coursesProxyRules.mjs";
import {certificatePdf} from "../src/lib/courseCertificate.mjs";
const id=randomUUID();
for(const path of [[id,"progress"],[id,"complete"],["certificates"]]){
 test("Progress proxy "+path.at(-1),()=>{
  assert.equal(courseProxyTarget("POST",path,new URLSearchParams()),"/api/courses/"+path.join("/"));
  assert.equal(courseProxyTarget("POST",path,new URLSearchParams("actor=3")),null);
  assert.equal(courseProxyTarget("GET",path,new URLSearchParams()),null);
  assert.equal(courseProxyTarget("POST",[...path,"other"],new URLSearchParams()),null);
 });
}
test("PDF offsets count binary bytes and verification URL is encoded",async()=>{
 const url="https://example.test/verify-course/"+id;
 const pdf=certificatePdf(new Uint8Array([255,216,1,0,255,217]),url);
 const raw=Buffer.from(await pdf.arrayBuffer()).toString("latin1");
 assert.equal(pdf.type,"application/pdf");assert.ok(raw.includes(Buffer.from(url).toString("hex")));
 const start=Number(raw.match(/startxref\n(\d+)/)[1]);
 const lines=raw.slice(start).split("\n");assert.equal(lines[0],"xref");
 for(let i=1;i<=6;i++)assert.ok(raw.slice(Number(lines[2+i].slice(0,10))).startsWith(i+" 0 obj"));
});

import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../src/components/InstitutionSignIn.js",import.meta.url),"utf8");
test("Institution entry defaults to email and validates explicit enrollment response",()=>{
 assert.match(source,/token\?"link":"email"/);
 assert.match(source,/result\.setup===true/);
 assert.match(source,/result\.setup===false/);
 assert.ok(source.includes("if(!validTicket||!(validSetup||validExisting))"));
 assert.ok(source.includes('change("email")}>Start again'));
});

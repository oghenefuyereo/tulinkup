import test from "node:test";
import assert from "node:assert/strict";
import {meetingProxyTarget as target} from "../src/lib/meetingsProxyRules.mjs";
const id="12345678-1234-4234-8234-123456789abc";
const cases=[
  ["GET",[],"filter=upcoming",true],
  ["POST",[],"",true],
  ["GET",["preferences"],"",true],
  ["PUT",["booking-link"],"",true],
  ["PUT",["availability",id],"",true],
  ["GET",["book","sample-host","slots"],"date=2027-01-01&duration=30",true],
  ["POST",["book","sample-host","appointments"],"",true],
  ["GET",["hosts","123","booking-page"],"",true],
  ["GET",[id,"reschedule-slots"],"duration=30",true],
  ["POST",[id,"room","join"],"",true],
  ["DELETE",[id,"participants","123"],"",true],
  ["POST",["invitation-links","redeem"],"",true],
  ["GET",[id,"invitation-links"],"",true],
  ["POST",[id,"invitation-links"],"",true],
  ["DELETE",[id,"invitation-links",id],"",true],
  ["GET",["invitation-links","redeem"],"",false],
  ["POST",["invitation-links","redeem"],"token=secret",false],
  ["GET",[id,"invitation-links",id],"",false],
  ["DELETE",[id,"invitation-links","bad-id"],"",false],
  ["GET",["..","users"],"",false],
  ["GET",["%2fadmin"],"",false],
  ["GET",["hosts","9223372036854775808","booking-page"],"",false],
  ["GET",[],"actorId=1",false],
  ["GET",[],"limit=1&limit=2",false],
  ["POST",[id,"room","join"],"userId=1",false],
  ["GET",[id,"room","join"],"",false],
  ["GET",["book","sample-host","slots","extra"],"",false],
  ["PATCH",["preferences"],"",false],
  ["GET",["admin"],"",false],
  ["GET",["book","../admin"],"",false],
  ["GET",[id,"participants","123"],"",false]
];
for(const [method,segments,query,valid] of cases) test(method+" "+segments.join("/")+" "+query,()=>{
  const result=target(method,segments,new URLSearchParams(query));
  assert.equal(Boolean(result),valid);
  if(valid) assert.ok(result.startsWith("/api/meetings"));
});

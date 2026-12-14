const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../src/lib/communityPostProxy.js"),
  "utf8"
);

const start = source.indexOf(
  "async function hasUnexpectedBody("
);

const end = source.indexOf(
  "export async function proxyCommunityPosts(",
  start
);

assert.ok(start >= 0 && end > start);

const validate = vm.runInNewContext(
  source.slice(start, end) + "\nhasUnexpectedBody;"
);

function request(body) {
  return new Request("https://example.test/posts/1", {
    method: "DELETE",
    ...(body === undefined ? {} : { body })
  });
}

test("DELETE without body is accepted", async () => {
  assert.equal(await validate(request()), false);
});

test("DELETE with empty body stream is accepted", async () => {
  assert.equal(await validate(request("")), false);
});

test("DELETE with JSON payload is rejected", async () => {
  assert.equal(await validate(request("{}")), true);
});

test("DELETE with identity override is rejected", async () => {
  assert.equal(
    await validate(request('{"authorId":"2"}')),
    true
  );
});

test("DELETE with whitespace payload is rejected", async () => {
  assert.equal(await validate(request(" ")), true);
});

test("DELETE with binary payload is rejected", async () => {
  assert.equal(
    await validate(request(new Uint8Array([0]))),
    true
  );
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeSchoolEmail,
  createCampusDirectoryService
} = require("../src/services/campusDirectoryService");

test("personal email domains are rejected", () => {
  for (const address of [
    "student@gmail.com",
    "student@yahoo.com",
    "student@outlook.com",
    "student@hotmail.com",
    "student@icloud.com",
    "student@proton.me"
  ]) {
    assert.throws(
      () => normalizeSchoolEmail(address),
      /Personal emails are not accepted/
    );
  }
});

test("tagged school addresses are rejected", () => {
  assert.throws(
    () => normalizeSchoolEmail("student+extra@college.example")
  );
});

test("institutional email is normalized", () => {
  assert.deepEqual(
    normalizeSchoolEmail("Student@College.Example"),
    {
      email: "Student@college.example",
      canonicalEmail: "student@college.example",
      domain: "college.example"
    }
  );
});

test("approved institution email passes domain validation", async () => {
  const service = createCampusDirectoryService({
    database: {
      async query(sql, params) {
        assert.deepEqual(
          params,
          ["1", "college.example", "5"]
        );

        assert.match(sql, /d\.domain = \$2/);
        assert.match(sql, /p\.institution_id = i\.id/);

        return {
          rows: [{
            name: "Example College",
            domain: "college.example"
          }]
        };
      }
    }
  });

  const result = await service.validateMembershipCandidate({
    institutionId: "1",
    programId: "5",
    affiliationType: "student",
    schoolEmail: "student@college.example"
  });

  assert.equal(result.institutionId, "1");
  assert.equal(result.domain, "college.example");
});

test("unrecognized school domains are rejected", async () => {
  const service = createCampusDirectoryService({
    database: {
      async query() {
        return { rows: [] };
      }
    }
  });

  await assert.rejects(
    service.validateMembershipCandidate({
      institutionId: "1",
      programId: "5",
      affiliationType: "student",
      schoolEmail: "student@other-school.example"
    }),
    /must belong to the selected institution/
  );
});

test("personal email is rejected before database lookup", async () => {
  const service = createCampusDirectoryService({
    database: {
      async query() {
        assert.fail("Personal email must not reach database.");
      }
    }
  });

  await assert.rejects(
    service.validateMembershipCandidate({
      institutionId: "1",
      programId: "5",
      affiliationType: "student",
      schoolEmail: "student@gmail.com"
    }),
    /Personal emails are not accepted/
  );
});

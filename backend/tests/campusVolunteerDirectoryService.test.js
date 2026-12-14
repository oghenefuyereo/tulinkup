"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCampusVolunteerDirectoryService
} = require("../src/services/campusVolunteerDirectoryService");

function service(rows) {
  return createCampusVolunteerDirectoryService({
    database: {
      async query(sql, values) {
        assert.match(sql, /viewer\.status = 'active'/);
        assert.match(sql, /viewer\.verified_at IS NOT NULL/);
        assert.match(sql, /a\.status = 'approved'/);
        assert.match(sql, /m\.status = 'active'/);
        assert.match(sql, /m\.verified_at IS NOT NULL/);
        assert.match(sql, /a\.free_of_charge = TRUE/);
        assert.match(sql, /u\.account_status = 'active'/);
        assert.equal(String(values[0]), "1");
        assert.equal(String(values[1]), "2");
        assert.equal(values[3], 21);
        return { rows };
      }
    }
  });
}

test("unverified campus access is denied", async () => {
  await assert.rejects(
    service([]).listVolunteers("1", {
      institutionId: "2"
    }),
    error => error.status === 403
  );
});

test("verified campus can have an empty directory", async () => {
  const result = await service([{
    institution_name: "Test College",
    volunteer_id: null
  }]).listVolunteers("1", {
    institutionId: "2"
  });

  assert.deepEqual(result.volunteers, []);
  assert.equal(result.hasMore, false);
});

test("private application details are not returned", async () => {
  const result = await service([{
    institution_name: "Test College",
    volunteer_id: "1",
    full_name: "Example Student",
    email: "private@example.com",
    experience_summary: "Private application",
    topics: [{
      applicationId: "12345678-1234-4123-8123-123456789abc",
      topicName: "Mathematics",
      topicType: "subject",
      courseCode: null,
      experienceSummary: "Private statement"
    }]
  }]).listVolunteers("1", {
    institutionId: "2"
  });

  assert.deepEqual(result.volunteers, [{
    volunteerId: "1",
    fullName: "Example Student",
    isSelf: true,
    topics: [{
      applicationId: "12345678-1234-4123-8123-123456789abc",
      topicName: "Mathematics",
      topicType: "subject",
      courseCode: null
    }],
    freeOfCharge: true
  }]);
});

test("invalid filters and oversized searches are rejected", async () => {
  const directory = service([]);

  for (const input of [
    { institutionId: "2", userId: "10" },
    { institutionId: "invalid" },
    { institutionId: "2", search: "x".repeat(101) },
    { institutionId: "2", page: "0" },
    { institutionId: "2", page: "1001" }
  ]) {
    await assert.rejects(
      directory.listVolunteers("1", input),
      error => error.status === 400
    );
  }
});

test("directory pagination is bounded", async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({
    institution_name: "Test College",
    volunteer_id: String(i + 10),
    full_name: "Volunteer " + i,
    topics: []
  }));

  const result = await service(rows).listVolunteers("1", {
    institutionId: "2"
  });

  assert.equal(result.volunteers.length, 20);
  assert.equal(result.hasMore, true);
});

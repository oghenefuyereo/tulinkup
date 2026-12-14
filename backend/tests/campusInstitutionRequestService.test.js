const test = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeInstitutionRequest,
  createCampusInstitutionRequestService
} = require("../src/services/campusInstitutionRequestService");

function sample(overrides = {}) {
  return {
    institutionName: "Example University",
    institutionType: "university",
    countryCode: "CA",
    officialWebsite: "https://example.edu",
    schoolDomain: "students.example.edu",
    programName: "Graphic Design",
    ...overrides
  };
}

test("valid institution submission is normalized", () => {
  const value = normalizeInstitutionRequest(
    sample({
      schoolDomain: "@STUDENTS.EXAMPLE.EDU"
    })
  );

  assert.equal(value.schoolDomain, "students.example.edu");
  assert.equal(value.countryCode, "CA");
});

for (const domain of [
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "students.gmail.com"
]) {
  test(`reject personal domain ${domain}`, () => {
    assert.throws(() =>
      normalizeInstitutionRequest(
        sample({ schoolDomain: domain })
      )
    );
  });
}

test("reject unsafe or invalid school websites", () => {
  for (const website of [
    "http://example.edu",
    "javascript:alert(1)",
    "https://127.0.0.1",
    "https://user:password@example.edu"
  ]) {
    assert.throws(() =>
      normalizeInstitutionRequest(
        sample({ officialWebsite: website })
      )
    );
  }
});

test("reject invalid institution category", () => {
  assert.throws(() =>
    normalizeInstitutionRequest(
      sample({ institutionType: "personal" })
    )
  );
});

test("reject forged approval fields", () => {
  assert.throws(() =>
    normalizeInstitutionRequest(
      sample({ status: "approved" })
    )
  );
});

test("list requests is limited to authenticated account", async () => {
  const service = createCampusInstitutionRequestService({
    database: {
      async query(sql, parameters) {
        assert.match(sql, /WHERE user_id = \$1/);
        assert.deepEqual(parameters, ["7"]);

        return { rows: [] };
      }
    }
  });

  assert.deepEqual(await service.listRequests(7), []);
});

test("invalid account cannot submit an institution", async () => {
  const service = createCampusInstitutionRequestService({
    database: {
      async connect() {
        throw new Error("Database should not be reached.");
      }
    }
  });

  await assert.rejects(
    service.submitRequest("invalid", sample()),
    error => error.status === 403
  );
});

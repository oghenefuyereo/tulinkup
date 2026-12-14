const test = require("node:test");
const assert = require("node:assert/strict");

const {
  GUIDELINES_VERSION,
  validateVolunteerApplication,
  createCampusVolunteerApplicationService
} = require("../src/services/campusVolunteerApplicationService");

function sample(overrides = {}) {
  return {
    institutionId: "1",
    topicType: "course",
    topicName: "Graphic Design Fundamentals",
    courseCode: "DSGN1000",
    experienceSummary:
      "I completed this course and want to help fellow students.",
    completedCourseConfirmed: true,
    freeOfCharge: true,
    guidelinesAccepted: true,
    guidelinesVersion: GUIDELINES_VERSION,
    ...overrides
  };
}

test("valid volunteer application is accepted", () => {
  const data = validateVolunteerApplication(sample());
  assert.equal(data.topicName, "Graphic Design Fundamentals");
});

test("paid volunteer applications are rejected", () => {
  assert.throws(() =>
    validateVolunteerApplication(
      sample({ freeOfCharge: false })
    )
  );
});

test("academic completion confirmation is required", () => {
  assert.throws(() =>
    validateVolunteerApplication(
      sample({ completedCourseConfirmed: false })
    )
  );
});

test("volunteer guidelines require consent", () => {
  assert.throws(() =>
    validateVolunteerApplication(
      sample({ guidelinesAccepted: false })
    )
  );
});

test("outdated guideline versions are rejected", () => {
  assert.throws(() =>
    validateVolunteerApplication(
      sample({ guidelinesVersion: "old-version" })
    )
  );
});

test("students cannot forge application approval", () => {
  assert.throws(() =>
    validateVolunteerApplication(
      sample({ status: "approved" })
    )
  );
});

test("students cannot specify another applicant", () => {
  assert.throws(() =>
    validateVolunteerApplication(
      sample({ userId: "99" })
    )
  );
});

test("a subject does not require a course code", () => {
  const data = validateVolunteerApplication(
    sample({
      topicType: "subject",
      topicName: "Mathematics",
      courseCode: null
    })
  );

  assert.equal(data.courseCode, null);
});

test("subject applications reject course codes", () => {
  assert.throws(() =>
    validateVolunteerApplication(
      sample({ topicType: "subject" })
    )
  );
});

test("application history is scoped to the student", async () => {
  const service =
    createCampusVolunteerApplicationService({
      database: {
        async query(sql, parameters) {
          assert.match(sql, /WHERE a.user_id = \$1/);
          assert.deepEqual(parameters, ["7"]);
          return { rows: [] };
        }
      }
    });

  assert.deepEqual(
    await service.listApplications(7),
    []
  );
});

test("unverified membership prevents submission", async () => {
  let released = false;
  let rolledBack = false;

  const service =
    createCampusVolunteerApplicationService({
      database: {
        async connect() {
          return {
            async query(sql) {
              if (sql === "BEGIN") return {};
              if (sql === "ROLLBACK") {
                rolledBack = true;
                return {};
              }

              if (sql.includes("FROM public.users")) {
                return { rows: [{ id: "7" }] };
              }

              if (sql.includes("FROM public.campus_memberships")) {
                return { rows: [] };
              }

              throw new Error("Unexpected database operation.");
            },

            release() {
              released = true;
            }
          };
        }
      }
    });

  await assert.rejects(
    service.submitApplication(7, sample()),
    error => error.status === 403
  );

  assert.equal(rolledBack, true);
  assert.equal(released, true);
});

test("withdrawal is scoped to the authenticated student", async () => {
  const id = "12345678-1234-4234-8234-123456789abc";

  const service =
    createCampusVolunteerApplicationService({
      database: {
        async query(sql, parameters) {
          assert.match(
            sql,
            /withdraw_campus_volunteer_application/
          );

          assert.deepEqual(parameters, ["7", id]);

          return { rows: [{ withdrawn: true }] };
        }
      }
    });

  assert.deepEqual(
    await service.withdrawApplication(7, id),
    { withdrawn: true }
  );
});

test("unavailable withdrawal is rejected", async () => {
  const service =
    createCampusVolunteerApplicationService({
      database: {
        async query() {
          return { rows: [{ withdrawn: false }] };
        }
      }
    });

  await assert.rejects(
    service.withdrawApplication(
      7,
      "12345678-1234-4234-8234-123456789abc"
    ),
    error => error.status === 409
  );
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseFilters,
  createStudentCommunityDiscoveryService
} = require("../src/services/studentCommunityDiscoveryService");

const {
  createStudentCommunityDiscoveryController
} = require("../src/controllers/studentCommunityDiscoveryController");

const student = {
  userId: "43",
  displayName: "Test Student",
  privateAccount: true,
  incomingStatus: "none",
  outgoingStatus: "none",
  canFollow: true,
  canAccept: false,
  sameCampus: true,
  sameProgram: true,
  hasAlumniAffiliation: false,
  affiliations: [{
    institutionId: "1",
    institutionName: "Test College",
    programName: "Graphic Design",
    affiliationType: "student"
  }]
};

function databaseResult(students = [student], page = 1) {
  return {
    rows: [{
      discovery: {
        students,
        page,
        hasMore: false
      }
    }]
  };
}

function response() {
  return {
    statusCode: 200,
    headers: {},

    set(key, value) {
      this.headers[key] = value;
      return this;
    },

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    }
  };
}

test("uses safe default discovery filters", () => {
  assert.deepEqual(parseFilters(), {
    filter: "all",
    q: "",
    page: 1
  });
});

test("accepts valid filters and trims searches", () => {
  assert.deepEqual(
    parseFilters({
      filter: "program",
      q: " Graphic Design ",
      page: "2"
    }),
    {
      filter: "program",
      q: "Graphic Design",
      page: 2
    }
  );
});

test("rejects malformed filters and pagination", () => {
  for (const input of [
    { filter: "unknown" },
    { q: "a".repeat(101) },
    { q: ["one", "two"] },
    { page: "0" },
    { page: "-1" },
    { page: "1001" },
    { page: "1.5" },
    { userId: "99" }
  ]) {
    assert.throws(() => parseFilters(input), TypeError);
  }
});

test("uses parameterized SQL with authenticated identity", async () => {
  const service =
    createStudentCommunityDiscoveryService({
      database: {
        async query(sql, params) {
          assert.match(sql, /community_discover_students_limited/);

          assert.deepEqual(params, [
            "42",
            "campus",
            "Niagara",
            1
          ]);

          return databaseResult();
        }
      }
    });

  const result = await service.discover("42", {
    filter: "campus",
    q: "Niagara"
  });

  assert.equal(result.students[0].sameCampus, true);
});

test("does not expose unexpected sensitive database fields", async () => {
  const service =
    createStudentCommunityDiscoveryService({
      database: {
        async query() {
          return databaseResult([{
            ...student,
            email: "private@example.com",
            phone: "private",
            schoolEmailDigest: "private"
          }]);
        }
      }
    });

  const data = await service.discover("42");

  assert.equal("email" in data.students[0], false);
  assert.equal("phone" in data.students[0], false);

  assert.equal(
    "schoolEmailDigest" in data.students[0],
    false
  );
});

test("rejects discovery responses containing the actor", async () => {
  const service =
    createStudentCommunityDiscoveryService({
      database: {
        async query() {
          return databaseResult([{
            ...student,
            userId: "42"
          }]);
        }
      }
    });

  await assert.rejects(() => service.discover("42"));
});

test("rejects oversized result pages", async () => {
  const service =
    createStudentCommunityDiscoveryService({
      database: {
        async query() {
          return databaseResult(
            Array.from({ length: 21 }, () => student)
          );
        }
      }
    });

  await assert.rejects(() => service.discover("42"));
});

test("rejects invalid authenticated identifiers", async () => {
  const service =
    createStudentCommunityDiscoveryService({
      database: {
        async query() {
          assert.fail("Unexpected database query.");
        }
      }
    });

  await assert.rejects(() => service.discover("0"));
  await assert.rejects(() => service.discover(["42"]));
});

test("does not query students when Community is disabled", async () => {
  const controller =
    createStudentCommunityDiscoveryController({
      enabled: () => false,
      discovery: {}
    });

  const res = response();

  await controller.get({
    user: { role: "student", userId: 42 }
  }, res);

  assert.deepEqual(res.body, {
    success: true,
    enabled: false
  });
});

test("blocks non-student accounts", async () => {
  const controller =
    createStudentCommunityDiscoveryController({
      enabled: () => true,
      discovery: {}
    });

  const res = response();

  await controller.get({
    user: { role: "tutor", userId: 42 }
  }, res);

  assert.equal(res.statusCode, 403);
});

test("forwards authenticated identity and prevents caching", async () => {
  const controller =
    createStudentCommunityDiscoveryController({
      enabled: () => true,
      discovery: {
        async discover(id, query) {
          assert.equal(id, 42);
          assert.deepEqual(query, { filter: "all" });

          return {
            students: [student],
            page: 1,
            hasMore: false
          };
        }
      }
    });

  const res = response();

  await controller.get({
    user: { role: "student", userId: 42 },
    query: { filter: "all" }
  }, res);

  assert.equal(res.statusCode, 200);

  assert.equal(
    res.headers["Cache-Control"],
    "private, no-store"
  );
});

test("maps authorization and validation errors safely", async () => {
  for (const [code, expected] of [
    ["P0429", 429],
    ["42501", 403],
    ["22023", 400],
    ["XX000", 503]
  ]) {
    const controller =
      createStudentCommunityDiscoveryController({
        enabled: () => true,
        discovery: {
          async discover() {
            const error = new Error("Private database detail");
            error.code = code;
            throw error;
          }
        }
      });

    const res = response();

    await controller.get({
      user: { role: "student", userId: 42 },
      query: {}
    }, res);

    assert.equal(res.statusCode, expected);

    assert.equal(
      JSON.stringify(res.body).includes(
        "Private database detail"
      ),
      false
    );
  }
});

test("accepts the other learners discovery filter", () => {
  assert.deepEqual(
    parseFilters({ filter: "learners" }),
    {
      filter: "learners",
      q: "",
      page: 1
    }
  );
});

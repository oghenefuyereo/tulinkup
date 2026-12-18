"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
  tutorPresenceService: presence
} = require("../src/services/tutorPresenceService");

const {
  makeSlug
} = require("../src/utils/tutorSlug");

const tutors = [
  {
    id: "1",
    user_id: "101",
    full_name: "Online Tutor",
    display_name: "Online Tutor",
    hourly_rate: "0",
    subject: "Mathematics",
    availability_status: "appointment",
    account_status: "active",
    approval_status: "approved",
    role: "tutor"
  },
  {
    id: "2",
    user_id: "102",
    full_name: "Offline Tutor",
    display_name: "Offline Tutor",
    hourly_rate: "0",
    subject: "English",
    availability_status: "appointment",
    account_status: "active",
    approval_status: "approved",
    role: "tutor"
  },
  {
    id: "3",
    user_id: "103",
    full_name: "Teaching Tutor",
    display_name: "Teaching Tutor",
    hourly_rate: "0",
    subject: "Programming",
    availability_status: "appointment",
    account_status: "active",
    approval_status: "approved",
    role: "tutor"
  },
  {
    id: "4",
    user_id: "104",
    full_name: "Suspended Tutor",
    display_name: "Suspended Tutor",
    hourly_rate: "0",
    account_status: "suspended",
    approval_status: "approved",
    role: "tutor"
  },
  {
    id: "5",
    user_id: "105",
    full_name: "Pending Tutor",
    display_name: "Pending Tutor",
    hourly_rate: "0",
    account_status: "active",
    approval_status: "pending",
    role: "tutor"
  }
].map(tutor => ({
  ...tutor,
  slug: makeSlug(tutor.full_name, tutor.user_id),
  subjects: []
}));

const queries = [];

const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(sql, params = []) {
      queries.push({ sql, params });

      if (/public\.tutor_completed_session_count/.test(sql)) {
        return { rows: [{ count: params[0] === "101" ? "4" : "0" }] };
      }
      if (/FROM public\.tutor_profiles\s+WHERE user_id/.test(sql)) {
        return { rows: tutors.filter(t => t.user_id === params[0]) };
      }
      if (/FROM public\.tutor_availability/.test(sql)) return { rows: [] };
      assert.match(sql, /public\.tutor_profiles/);
      assert.match(sql, /u\.role\s*=\s*'tutor'/);
      assert.match(sql, /u\.account_status\s*=\s*'active'/);
      assert.match(sql, /tp\.approval_status\s*=\s*'approved'/);

      let rows = tutors.filter(tutor =>
        tutor.role === "tutor" &&
        tutor.account_status === "active" &&
        tutor.approval_status === "approved"
      );

      if (/tp\.user_id\s*=\s*\$1/.test(sql)) {
        rows = rows.filter(tutor =>
          tutor.user_id === String(params[0])
        );
      }

      if (/tp\.slug\s*=\s*\$1/.test(sql)) {
        rows = rows.filter(tutor =>
          tutor.slug === params[0]
        );
      }

      return {
        rows: rows.map(tutor => ({ ...tutor }))
      };
    }
  }
};

const pricingPath = require.resolve(
  "../src/utils/pricing"
);

const pricing = {
  CURRENCY: "CAD",
  MIN_PRIVATE_HOURLY_RATE_CENTS: 100,
  MAX_PRIVATE_HOURLY_RATE_CENTS: 2500,
  PLATFORM_COMMISSION_PERCENT: 20,
  FREE_TUTORING_ENABLED: true,
  PAID_TUTORING_ENABLED: false
};

require.cache[pricingPath] = {
  id: pricingPath,
  filename: pricingPath,
  loaded: true,
  exports: {
    PRICING: pricing,
    getAgreementPricing() { return pricing; },
    async getPricingConfig() {
      return pricing;
    },
    validatePrivatePricing(cents) {
      assert.equal(cents, 0);
      return true;
    }
  }
};

const {
  getTutors,
  getMyTutorProfile,
  getTutorBySlug
} = require("../src/controllers/tutorController");

const {
  getTutorProfiles,
  getTutorProfileBySlug
} = require("../src/controllers/tutorProfileController");

const app = express();

app.get("/api/tutors", getTutors);
app.get("/api/tutors/me/profile", (req, res) => {
  req.user = { userId: "101", role: "tutor" };
  return getMyTutorProfile(req, res);
});
app.get("/api/tutors/:slug", getTutorBySlug);

app.get("/api/tutor-profiles", getTutorProfiles);
app.get("/api/tutor-profiles/:slug", getTutorProfileBySlug);

let server;
let baseUrl;

test.before(async () => {
  presence.connectSocket("101", "socket-online");
  presence.connectSocket("103", "socket-teaching");

  presence.joinSession(
    "103",
    "tulinkup-private-test",
    "PA_private_test"
  );

  presence.connectSocket("104", "socket-suspended");
  presence.connectSocket("105", "socket-pending");

  server = await new Promise((resolve, reject) => {
    const listener = app.listen(
      0,
      "127.0.0.1",
      () => resolve(listener)
    );

    listener.on("error", reject);
  });

  baseUrl =
    `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  presence.dispose();

  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
});

async function request(path) {
  const response = await fetch(baseUrl + path);

  return {
    status: response.status,
    cache: response.headers.get("cache-control"),
    data: await response.json()
  };
}

const expected = {
  "101": "online",
  "102": "appointment",
  "103": "in_session"
};

for (const endpoint of [
  "/api/tutors",
  "/api/tutor-profiles"
]) {
  test(`${endpoint} returns correct public statuses`, async () => {
    const result = await request(endpoint);

    assert.equal(result.status, 200);
    assert.equal(result.data.success, true);
    assert.equal(result.data.tutors.length, 3);

    for (const tutor of result.data.tutors) {
      const id = String(tutor.userId ?? tutor.user_id);

      assert.equal(
        tutor.presenceStatus,
        expected[id]
      );
    }
  });

  test(`${endpoint} excludes ineligible tutors`, async () => {
    const result = await request(endpoint);

    assert.equal(result.status, 200);

    const ids = result.data.tutors.map(tutor =>
      String(tutor.userId ?? tutor.user_id)
    );

    assert.ok(!ids.includes("104"));
    assert.ok(!ids.includes("105"));
  });

  test(`${endpoint} preserves pricing and availability`, async () => {
    const result = await request(endpoint);

    assert.equal(result.status, 200);

    for (const tutor of result.data.tutors) {
      assert.equal(tutor.hourlyRate, 0);
      assert.equal(tutor.isFree, true);
      assert.equal(tutor.currency, "CAD");

      assert.equal(
        tutor.availabilityStatus ??
          tutor.availability_status,
        "appointment"
      );
    }
  });

  test(`${endpoint} prevents response caching`, async () => {
    const result = await request(endpoint);

    assert.equal(result.status, 200);
    assert.equal(result.cache, "no-store");
  });

  test(`${endpoint} individual profiles return matching presence`, async () => {
    for (const tutor of tutors.slice(0, 3)) {
      const result = await request(
        `${endpoint}/${tutor.slug}`
      );

      assert.equal(result.status, 200);

      assert.equal(
        result.data.tutor.presenceStatus,
        expected[tutor.user_id]
      );

      assert.equal(result.cache, "no-store");
    }
  });

  test(`${endpoint} rejects ineligible individual profiles`, async () => {
    for (const tutor of tutors.slice(3)) {
      const result = await request(
        `${endpoint}/${tutor.slug}`
      );

      assert.equal(result.status, 404);
    }
  });

  test(`${endpoint} does not expose private presence identifiers`, async () => {
    const result = await request(endpoint);

    assert.equal(result.status, 200);

    const body = JSON.stringify(result.data);

    for (const secret of [
      "socket-online",
      "socket-teaching",
      "tulinkup-private-test",
      "PA_private_test"
    ]) {
      assert.ok(!body.includes(secret));
    }
  });
}

test("both APIs reflect classroom completion", async () => {
  presence.finishRoom("tulinkup-private-test");

  for (const endpoint of [
    "/api/tutors",
    "/api/tutor-profiles"
  ]) {
    const result = await request(
      `${endpoint}/${tutors[2].slug}`
    );

    assert.equal(result.status, 200);
    assert.equal(result.data.tutor.presenceStatus, "online");
  }
});

test("both APIs reflect tutor disconnection", async () => {
  presence.disconnectSocket(
    "101",
    "socket-online",
    { immediate: true }
  );

  for (const endpoint of [
    "/api/tutors",
    "/api/tutor-profiles"
  ]) {
    const result = await request(
      `${endpoint}/${tutors[0].slug}`
    );

    assert.equal(result.status, 200);
    assert.equal(
      result.data.tutor.presenceStatus,
      "appointment"
    );
  }
});

test("both APIs reflect tutor reconnection", async () => {
  presence.connectSocket("101", "socket-reconnected");

  for (const endpoint of [
    "/api/tutors",
    "/api/tutor-profiles"
  ]) {
    const result = await request(
      `${endpoint}/${tutors[0].slug}`
    );

    assert.equal(result.status, 200);
    assert.equal(result.data.tutor.presenceStatus, "online");
  }
});

test("public and owner profile return the same completed session total", async () => {
  const own = await request("/api/tutors/me/profile");
  const pub = await request("/api/tutors/" + tutors[0].slug);
  const empty = await request("/api/tutors/" + tutors[1].slug);
  assert.equal(own.status, 200);
  assert.equal(own.data.profile.completedSessionCount, 4);
  assert.equal(pub.data.tutor.completedSessionCount, 4);
  assert.equal(empty.data.tutor.completedSessionCount, 0);
});

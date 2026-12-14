"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCampusVolunteerBookingService
} = require("../src/services/campusVolunteerBookingService");

const applicationId = "12345678-1234-4123-8123-123456789abc";
const bookingId = "22345678-1234-4123-8123-123456789abc";

const booking = {
  applicationId,
  startsAt: "2027-01-04T14:00:00.000Z",
  durationMinutes: 30
};

function service(query) {
  return createCampusVolunteerBookingService({
    database: { query }
  });
}

test("invalid slot filters cannot access the database", async () => {
  const api = service(() => {
    assert.fail("Unexpected query");
  });

  for (const input of [
    { applicationId, userId: "99" },
    { applicationId, date: "2027-02-30" },
    { applicationId, duration: "90" },
    { applicationId: "invalid" }
  ]) {
    await assert.rejects(
      api.listSlots("1", input),
      error => error.status === 400
    );
  }
});

test("slot access is scoped to the authenticated student", async () => {
  const api = service(async (sql, values) => {
    assert.match(sql, /list_campus_volunteer_booking_slots/);
    assert.equal(String(values[0]), "1");
    assert.equal(values[1], applicationId);
    assert.equal(values[3], 30);

    return {
      rows: [{
        result: {
          applicationId,
          volunteerName: "Example Volunteer",
          institutionName: "Example University",
          topicName: "Mathematics",
          timeZone: "America/Toronto",
          date: "2027-01-04",
          durationMinutes: 30,
          schoolEmail: "private@example.com",
          slots: [{
            startsAt: "2027-01-04T14:00:00+00:00"
          }]
        }
      }]
    };
  });

  const result = await api.listSlots("1", { applicationId });

  assert.equal(
    result.availability.slots[0].startsAt,
    booking.startsAt
  );

  assert.equal(result.availability.freeOfCharge, true);
  assert.equal(result.availability.schoolEmail, undefined);
});

test("forged account, status and price fields are rejected", async () => {
  const api = service(() => {
    assert.fail("Unexpected query");
  });

  for (const field of [
    { studentId: "99" },
    { volunteerId: "99" },
    { status: "accepted" },
    { priceCents: 100 }
  ]) {
    await assert.rejects(
      api.createBooking("1", { ...booking, ...field }),
      error => error.status === 400
    );
  }
});

test("booking creation uses the authenticated actor", async () => {
  const api = service(async (sql, values) => {
    assert.match(sql, /create_campus_volunteer_booking/);
    assert.equal(String(values[1]), "1");
    assert.equal(values[2], applicationId);
    assert.equal(values[3], booking.startsAt);
    assert.equal(values[4], 30);

    return {
      rows: [{ booking_id: values[0] }]
    };
  });

  const result = await api.createBooking("1", booking);

  assert.equal(result.status, "pending");
  assert.equal(typeof result.bookingId, "string");
});

test("database exclusion conflicts become HTTP 409", async () => {
  const api = service(async () => {
    throw Object.assign(new Error("Overlap"), { code: "23P01" });
  });

  await assert.rejects(
    api.createBooking("1", booking),
    error => error.status === 409
  );
});

test("unverified campus access becomes HTTP 403", async () => {
  const api = service(async () => {
    throw Object.assign(new Error("Denied"), { code: "CV001" });
  });

  await assert.rejects(
    api.listSlots("1", { applicationId }),
    error => error.status === 403
  );
});

test("booking rate limits become HTTP 429", async () => {
  const api = service(async () => {
    throw Object.assign(new Error("Limit"), { code: "CV004" });
  });

  await assert.rejects(
    api.createBooking("1", booking),
    error => error.status === 429
  );
});

test("booking lists are scoped to both participant roles", async () => {
  const api = service(async (sql, values) => {
    assert.match(
      sql,
      /WHERE b\.student_id = \$1 OR b\.volunteer_id = \$1/
    );

    assert.equal(String(values[0]), "1");

    return {
      rows: [{
        booking_id: bookingId,
        student_id: "2",
        volunteer_id: "1",
        status: "pending",
        student_name: "Example Student",
        volunteer_name: "Example Volunteer",
        school_email: "private@example.com"
      }]
    };
  });

  const result = await api.listBookings("1");

  assert.equal(result.bookings[0].participantRole, "volunteer");
  assert.equal(result.bookings[0].freeOfCharge, true);
  assert.equal(result.bookings[0].school_email, undefined);
});

test("booking responses use the controlled database function", async () => {
  const api = service(async (sql, values) => {
    assert.match(sql, /respond_campus_volunteer_booking/);
    assert.equal(values[0], bookingId);
    assert.equal(String(values[1]), "1");
    assert.equal(values[2], "accept");

    return { rows: [{ status: "accepted" }] };
  });

  assert.deepEqual(
    await api.respond("1", bookingId, { action: "accept" }),
    { bookingId, status: "accepted" }
  );
});

test("unsupported booking actions are rejected", async () => {
  const api = service(() => {
    assert.fail("Unexpected query");
  });

  await assert.rejects(
    api.respond("1", bookingId, { action: "complete" }),
    error => error.status === 400
  );
});

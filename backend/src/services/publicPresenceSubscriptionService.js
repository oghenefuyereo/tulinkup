"use strict";

const {
  validateTutorId
} = require("./tutorEligibilityService");

const MAX_SUBSCRIBED_TUTORS = 100;
const MAX_REQUESTS_PER_MINUTE = 12;
const RATE_WINDOW_MS = 60000;

function validateSubscription(payload) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    Object.keys(payload).length !== 1 ||
    !Array.isArray(payload.tutorIds) ||
    payload.tutorIds.length > MAX_SUBSCRIBED_TUTORS
  ) {
    throw new TypeError("Invalid presence subscription.");
  }

  return [...new Set(
    payload.tutorIds.map(validateTutorId)
  )];
}

async function getEligibleTutorIds(database, tutorIds) {
  const ids = validateSubscription({ tutorIds });

  if (ids.length === 0) {
    return [];
  }

  const result = await database.query({
    text: `
      SELECT DISTINCT u.id AS user_id
      FROM public.users u
      JOIN public.tutor_profiles tp
        ON tp.user_id = u.id
      WHERE u.id = ANY($1::bigint[])
        AND u.role = 'tutor'
        AND u.account_status = 'active'
        AND tp.approval_status = 'approved'
    `,
    values: [ids],
    query_timeout: 5000
  });

  const requested = new Set(ids);

  return [...new Set(
    result.rows
      .map(row => validateTutorId(row.user_id))
      .filter(id => requested.has(id))
  )];
}

function createSubscriptionRateLimiter({
  now = Date.now,
  limit = MAX_REQUESTS_PER_MINUTE,
  windowMs = RATE_WINDOW_MS
} = {}) {
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    !Number.isSafeInteger(windowMs) ||
    windowMs < 1
  ) {
    throw new TypeError("Invalid rate limiter configuration.");
  }

  let requests = [];

  function allow() {
    const current = now();

    requests = requests.filter(
      timestamp => timestamp > current - windowMs
    );

    if (requests.length >= limit) {
      return false;
    }

    requests.push(current);

    return true;
  }

  return Object.freeze({ allow });
}

module.exports = {
  MAX_SUBSCRIBED_TUTORS,
  MAX_REQUESTS_PER_MINUTE,
  RATE_WINDOW_MS,
  validateSubscription,
  getEligibleTutorIds,
  createSubscriptionRateLimiter
};

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCampusVerificationService
} = require("../src/services/campusVerificationService");

function fixture(options = {}) {
  let challenge = null;
  let membership = null;

  const messages = [];
  const transactions = [];

  const state = {
    expired: false,
    ineligible: false,
    deniedScope: null
  };

  function result(rows = []) {
    return { rows, rowCount: rows.length };
  }

  async function query(sql, params = []) {
    const statement = sql.trim();

    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(statement)) {
      transactions.push(statement);
      return result();
    }

    if (statement.startsWith("SELECT id\n       FROM public.users")) {
      return result([{ id: params[0] }]);
    }

    if (statement.startsWith("SELECT i.name, d.domain")) {
      return params[1] === "college.example"
        ? result([{
            name: "Example College",
            domain: "college.example"
          }])
        : result();
    }

    if (statement.startsWith("SELECT user_id\n         FROM")) {
      return challenge?.user_id === params[0]
        ? result([{ user_id: params[0] }])
        : result();
    }

    if (statement.startsWith(
      "INSERT INTO public.campus_email_rate_limits"
    )) {
      return state.deniedScope === params[0]
        ? result()
        : result([{ attempts: 1 }]);
    }

    if (statement.startsWith(
      "INSERT INTO public.campus_email_challenges"
    )) {
      challenge = {
        user_id: params[0],
        challenge_id: params[1],
        institution_id: params[2],
        program_id: params[3],
        affiliation_type: params[4],
        email_digest: params[5],
        email_domain: params[6],
        code_digest: params[7],
        attempts: 0,
        sent_at: null,
        consumed_at: null,
        invalidated_at: null,
        expires_at: new Date(Date.now() + 600000)
      };

      return result([{
        expires_at: challenge.expires_at
      }]);
    }

    if (statement.startsWith("SELECT challenge_id,")) {
      return (
        challenge &&
        challenge.user_id === params[0] &&
        challenge.challenge_id === params[1] &&
        challenge.sent_at &&
        !challenge.consumed_at &&
        !challenge.invalidated_at &&
        challenge.attempts < 5 &&
        !state.expired
      )
        ? result([challenge])
        : result();
    }

    if (statement.includes("SET sent_at = NOW()")) {
      challenge.sent_at = new Date();

      return result([{
        challenge_id: challenge.challenge_id
      }]);
    }

    if (statement.includes("SET attempts = attempts + 1")) {
      challenge.attempts++;

      if (challenge.attempts >= 5) {
        challenge.invalidated_at = new Date();
      }

      return result();
    }

    if (statement.startsWith(
      "INSERT INTO public.campus_memberships"
    )) {
      if (state.ineligible) return result();

      membership = {
        institution_id: params[1],
        program_id: params[2],
        affiliation_type: params[3],
        verified_at: new Date()
      };

      return result([membership]);
    }

    if (statement.includes("SET consumed_at = NOW()")) {
      challenge.consumed_at = new Date();
      return result();
    }

    if (statement.includes("SET invalidated_at = NOW()")) {
      challenge.invalidated_at = new Date();
      return result();
    }

    assert.fail("Unexpected database query: " + statement);
  }

  const database = {
    query,

    async connect() {
      return {
        query,
        release() {}
      };
    }
  };

  const service = createCampusVerificationService({
    database,
    secret: "a".repeat(64),

    async deliver(message) {
      messages.push(message);

      return {
        sent: !options.failDelivery
      };
    }
  });

  const input = {
    institutionId: "1",
    programId: "5",
    affiliationType: "student",
    schoolEmail: "student@college.example"
  };

  function getCode() {
    return messages.at(-1).text
      .match(/code is: ([0-9]{6})/)[1];
  }

  return {
    service,
    input,
    state,
    messages,
    transactions,
    getCode,
    challenge: () => challenge,
    membership: () => membership
  };
}

test("school code is delivered without exposing it in API response", async () => {
  const f = fixture();

  const issued = await f.service.requestCode("9", f.input);

  assert.equal(f.messages[0].to, "student@college.example");
  assert.match(f.getCode(), /^[0-9]{6}$/);

  assert.equal(Object.hasOwn(issued, "code"), false);
  assert.equal(Object.hasOwn(issued, "email"), false);

  assert.notEqual(
    f.challenge().code_digest,
    f.getCode()
  );

  assert.equal(f.membership(), null);
});

test("valid code creates membership and cannot be reused", async () => {
  const f = fixture();

  const issued = await f.service.requestCode("9", f.input);

  const verification = {
    challengeId: issued.challengeId,
    code: f.getCode()
  };

  const membership = await f.service.verifyCode(
    "9", verification
  );

  assert.equal(membership.institutionId, "1");
  assert.equal(membership.programId, "5");
  assert.ok(f.challenge().consumed_at);

  await assert.rejects(
    f.service.verifyCode("9", verification),
    /invalid or expired/
  );
});

test("five incorrect codes invalidate the challenge", async () => {
  const f = fixture();

  const issued = await f.service.requestCode("9", f.input);

  const wrong = f.getCode() === "000000"
    ? "000001"
    : "000000";

  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(
      f.service.verifyCode("9", {
        challengeId: issued.challengeId,
        code: wrong
      })
    );
  }

  assert.equal(f.challenge().attempts, 5);
  assert.ok(f.challenge().invalidated_at);
  assert.equal(f.membership(), null);

  assert.equal(f.transactions.at(-1), "COMMIT");

  await assert.rejects(
    f.service.verifyCode("9", {
      challengeId: issued.challengeId,
      code: f.getCode()
    })
  );
});

test("expired verification codes are rejected", async () => {
  const f = fixture();

  const issued = await f.service.requestCode("9", f.input);

  f.state.expired = true;

  await assert.rejects(
    f.service.verifyCode("9", {
      challengeId: issued.challengeId,
      code: f.getCode()
    })
  );

  assert.equal(f.membership(), null);
});

test("another account cannot use the verification code", async () => {
  const f = fixture();

  const issued = await f.service.requestCode("9", f.input);

  await assert.rejects(
    f.service.verifyCode("10", {
      challengeId: issued.challengeId,
      code: f.getCode()
    })
  );

  assert.equal(f.membership(), null);
});

test("failed email delivery invalidates the challenge", async () => {
  const f = fixture({ failDelivery: true });

  await assert.rejects(
    f.service.requestCode("9", f.input),
    /Unable to send/
  );

  assert.ok(f.challenge().invalidated_at);
  assert.equal(f.membership(), null);
});

test("resend cooldown prevents additional emails", async () => {
  const f = fixture();

  await f.service.requestCode("9", f.input);

  await assert.rejects(
    f.service.requestCode("9", f.input),
    /Wait 60 seconds/
  );

  assert.equal(f.messages.length, 1);
});

test("personal email requests never send verification messages", async () => {
  const f = fixture();

  await assert.rejects(
    f.service.requestCode("9", {
      ...f.input,
      schoolEmail: "student@gmail.com"
    })
  );

  assert.equal(f.messages.length, 0);
});

test("rate limited requests never send email", async () => {
  const f = fixture();

  f.state.deniedScope = "email";

  await assert.rejects(
    f.service.requestCode("9", f.input),
    /Too many verification requests/
  );

  assert.equal(f.messages.length, 0);
});

test("institution eligibility is checked again before joining", async () => {
  const f = fixture();

  const issued = await f.service.requestCode("9", f.input);

  f.state.ineligible = true;

  await assert.rejects(
    f.service.verifyCode("9", {
      challengeId: issued.challengeId,
      code: f.getCode()
    })
  );

  assert.equal(f.membership(), null);
});

test("missing verification secret fails closed", () => {
  assert.throws(
    () => createCampusVerificationService({
      database: {},
      secret: ""
    }),
    /unavailable/
  );
});

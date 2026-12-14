"use strict";

const crypto = require("node:crypto");

const {
  createCampusDirectoryService,
  validId
} = require("./campusDirectoryService");

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function createCampusVerificationService({
  database,
  deliver,
  secret = process.env.CAMPUS_EMAIL_KEY,
  directory = createCampusDirectoryService({ database })
}) {
  if (!/^[a-f0-9]{64}$/i.test(secret || "")) {
    throw fault("Campus verification is unavailable.", 503);
  }

  const key = Buffer.from(secret, "hex");

  function digest(label, ...values) {
    return crypto.createHmac("sha256", key)
      .update(JSON.stringify([
        "tulinkup-campus-v1",
        label,
        ...values
      ]))
      .digest("hex");
  }

  async function transaction(work) {
    const client = await database.connect();

    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function lockStudent(client, userId) {
    const result = await client.query(
      `SELECT id
       FROM public.users
       WHERE id = $1
         AND role = 'student'
         AND account_status = 'active'
       FOR UPDATE`,
      [userId]
    );

    if (result.rowCount !== 1) {
      throw fault("Student account unavailable.", 403);
    }
  }

  async function consumeRateLimit(
    client,
    scope,
    identity,
    maximum
  ) {
    const result = await client.query(
      `INSERT INTO public.campus_email_rate_limits (
         scope,
         identity_digest,
         window_start,
         expires_at,
         attempts
       )
       VALUES (
         $1,
         $2,
         date_trunc('hour', NOW()),
         date_trunc('hour', NOW()) + INTERVAL '1 hour',
         1
       )
       ON CONFLICT (
         scope, identity_digest, window_start
       )
       DO UPDATE SET
         attempts = campus_email_rate_limits.attempts + 1
       WHERE campus_email_rate_limits.attempts < $3
       RETURNING attempts`,
      [
        scope,
        digest("rate-limit", scope, identity),
        maximum
      ]
    );

    if (result.rowCount !== 1) {
      throw fault(
        "Too many verification requests. Try again later.",
        429
      );
    }
  }

  async function requestCode(userId, input) {
    const id = validId(userId);

    if (!id) {
      throw fault("Invalid student account.", 403);
    }

    const issued = await transaction(async client => {
      await lockStudent(client, id);

      const candidate = await directory
        .validateMembershipCandidate(input, client);

      const cooldown = await client.query(
        `SELECT user_id
         FROM public.campus_email_challenges
         WHERE user_id = $1
           AND created_at > NOW() - INTERVAL '60 seconds'`,
        [id]
      );

      if (cooldown.rowCount > 0) {
        throw fault(
          "Wait 60 seconds before requesting another code.",
          429
        );
      }

      await consumeRateLimit(client, "account", id, 5);

      await consumeRateLimit(
        client,
        "email",
        candidate.canonicalEmail,
        3
      );

      await consumeRateLimit(
        client,
        "global",
        "global",
        60
      );

      const challengeId = crypto.randomUUID();

      const code = crypto.randomInt(0, 1000000)
        .toString()
        .padStart(6, "0");

      const emailDigest = digest(
        "school-email",
        candidate.canonicalEmail
      );

      const codeDigest = digest(
        "verification-code",
        id,
        challengeId,
        emailDigest,
        code
      );

      const result = await client.query(
        `INSERT INTO public.campus_email_challenges (
           user_id,
           challenge_id,
           institution_id,
           program_id,
           affiliation_type,
           email_digest,
           email_domain,
           code_digest,
           created_at,
           expires_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           NOW(),
           NOW() + INTERVAL '10 minutes'
         )
         ON CONFLICT (user_id)
         DO UPDATE SET
           challenge_id = EXCLUDED.challenge_id,
           institution_id = EXCLUDED.institution_id,
           program_id = EXCLUDED.program_id,
           affiliation_type = EXCLUDED.affiliation_type,
           email_digest = EXCLUDED.email_digest,
           email_domain = EXCLUDED.email_domain,
           code_digest = EXCLUDED.code_digest,
           created_at = EXCLUDED.created_at,
           expires_at = EXCLUDED.expires_at,
           attempts = 0,
           sent_at = NULL,
           consumed_at = NULL,
           invalidated_at = NULL
         RETURNING expires_at`,
        [
          id,
          challengeId,
          candidate.institutionId,
          candidate.programId,
          candidate.affiliationType,
          emailDigest,
          candidate.domain,
          codeDigest
        ]
      );

      return {
        challengeId,
        code,
        email: candidate.email,
        expiresAt: result.rows[0].expires_at
      };
    });

    try {
      const result = await deliver({
        to: issued.email,
        subject: "Your TuLinkUp Campus verification code",

        text:
          "Your TuLinkUp Campus verification code is: " +
          issued.code +
          "\n\nThis code expires in 10 minutes." +
          "\nIf you did not request it, ignore this email.",

        html:
          "<h2>Verify your school email</h2>" +
          "<p>Your TuLinkUp Campus verification code is:</p>" +
          "<h1>" + issued.code + "</h1>" +
          "<p>This code expires in 10 minutes.</p>" +
          "<p>If you did not request it, ignore this email.</p>",

        idempotencyKey: "campus-code:" + issued.challengeId
      });

      if (result?.sent !== true) {
        throw new Error("Email unavailable.");
      }

      const confirmed = await database.query(
        `UPDATE public.campus_email_challenges
         SET sent_at = NOW()
         WHERE user_id = $1
           AND challenge_id = $2
           AND invalidated_at IS NULL
           AND expires_at > NOW()
         RETURNING challenge_id`,
        [id, issued.challengeId]
      );

      if (confirmed.rowCount !== 1) {
        throw new Error("Challenge unavailable.");
      }
    } catch {
      await database.query(
        `UPDATE public.campus_email_challenges
         SET invalidated_at = NOW()
         WHERE user_id = $1
           AND challenge_id = $2`,
        [id, issued.challengeId]
      ).catch(() => {});

      throw fault(
        "Unable to send your school verification code. Please try again later.",
        503
      );
    }

    // Never return the code or institutional email.
    return {
      challengeId: issued.challengeId,
      expiresAt: issued.expiresAt,
      resendAfterSeconds: 60
    };
  }

  async function verifyCode(userId, input) {
    const id = validId(userId);

    if (!id) {
      throw fault("Invalid student account.", 403);
    }

    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 2 ||
      typeof input.challengeId !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
        .test(input.challengeId) ||
      typeof input.code !== "string" ||
      !/^[0-9]{6}$/.test(input.code)
    ) {
      throw fault("Enter a valid six-digit verification code.");
    }

    let result;

    try {
      result = await transaction(async client => {
        await lockStudent(client, id);

        const found = await client.query(
          `SELECT challenge_id,
                  institution_id,
                  program_id,
                  affiliation_type,
                  email_digest,
                  email_domain,
                  code_digest,
                  attempts
           FROM public.campus_email_challenges
           WHERE user_id = $1
             AND challenge_id = $2
             AND sent_at IS NOT NULL
             AND consumed_at IS NULL
             AND invalidated_at IS NULL
             AND expires_at > NOW()
             AND attempts < 5
           FOR UPDATE`,
          [id, input.challengeId.toLowerCase()]
        );

        if (found.rowCount !== 1) {
          return { verified: false };
        }

        const challenge = found.rows[0];

        const expected = digest(
          "verification-code",
          id,
          challenge.challenge_id,
          challenge.email_digest,
          input.code
        );

        const valid = crypto.timingSafeEqual(
          Buffer.from(expected, "hex"),
          Buffer.from(challenge.code_digest, "hex")
        );

        if (!valid) {
          await client.query(
            `UPDATE public.campus_email_challenges
             SET attempts = attempts + 1,
                 invalidated_at = CASE
                   WHEN attempts + 1 >= 5 THEN NOW()
                   ELSE invalidated_at
                 END
             WHERE user_id = $1
               AND challenge_id = $2`,
            [id, challenge.challenge_id]
          );

          // Commit the unsuccessful attempt.
          return { verified: false };
        }

        const membership = await client.query(
          `INSERT INTO public.campus_memberships (
             user_id,
             institution_id,
             program_id,
             affiliation_type,
             school_email_digest,
             verified_email_domain,
             verified_at,
             status
           )
           SELECT
             $1, i.id, $3, $4, $5, d.domain,
             NOW(), 'active'

           FROM public.campus_institutions i
           JOIN public.campus_institution_domains d
             ON d.institution_id = i.id

           WHERE i.id = $2
             AND i.enabled = TRUE
             AND d.enabled = TRUE
             AND d.domain = $6
             AND (
               $3::bigint IS NULL
               OR EXISTS (
                 SELECT 1
                 FROM public.campus_programs p
                 WHERE p.id = $3
                   AND p.institution_id = i.id
                   AND p.enabled = TRUE
               )
             )

           ON CONFLICT (user_id, institution_id)
           DO UPDATE SET
             program_id = EXCLUDED.program_id,
             affiliation_type = EXCLUDED.affiliation_type,
             school_email_digest =
               EXCLUDED.school_email_digest,
             verified_email_domain =
               EXCLUDED.verified_email_domain,
             verified_at = NOW(),
             status = 'active',
             left_at = NULL,
             updated_at = NOW()

           RETURNING institution_id,
                     program_id,
                     affiliation_type,
                     verified_at`,
          [
            id,
            challenge.institution_id,
            challenge.program_id,
            challenge.affiliation_type,
            challenge.email_digest,
            challenge.email_domain
          ]
        );

        if (membership.rowCount !== 1) {
          await client.query(
            `UPDATE public.campus_email_challenges
             SET invalidated_at = NOW()
             WHERE user_id = $1
               AND challenge_id = $2`,
            [id, challenge.challenge_id]
          );

          return { verified: false };
        }

        await client.query(
          `UPDATE public.campus_email_challenges
           SET consumed_at = NOW()
           WHERE user_id = $1
             AND challenge_id = $2`,
          [id, challenge.challenge_id]
        );

        const row = membership.rows[0];

        return {
          verified: true,
          membership: {
            institutionId: String(row.institution_id),
            programId: row.program_id === null
              ? null
              : String(row.program_id),
            affiliationType: row.affiliation_type,
            verifiedAt: row.verified_at
          }
        };
      });
    } catch (error) {
      if (error.code === "23505") {
        throw fault(
          "This school email cannot be associated with your account.",
          409
        );
      }

      throw error;
    }

    if (!result.verified) {
      throw fault(
        "Your verification code is invalid or expired."
      );
    }

    return result.membership;
  }

  return Object.freeze({
    requestCode,
    verifyCode
  });
}

module.exports = {
  createCampusVerificationService
};

"use strict";

const {
  validId
} = require("./campusDirectoryService");

async function leaveCampusMembership(database, userId, institutionId) {
  const user = validId(userId);
  const institution = validId(institutionId);

  if (!user || !institution) {
    throw Object.assign(
      new Error("Invalid Campus membership."),
      { status: 400 }
    );
  }

  const connection = await database.connect();

  try {
    await connection.query("BEGIN");

    await connection.query(
      `SELECT id
       FROM public.users
       WHERE id = $1
       FOR UPDATE`,
      [user]
    );

    // Invalidate any outstanding verification for this campus.
    await connection.query(
      `UPDATE public.campus_email_challenges
       SET invalidated_at = NOW()
       WHERE user_id = $1
         AND institution_id = $2
         AND consumed_at IS NULL
         AND invalidated_at IS NULL`,
      [user, institution]
    );

    const result = await connection.query(
      `UPDATE public.campus_memberships
       SET status = 'left',
           left_at = NOW()
       WHERE user_id = $1
         AND institution_id = $2
         AND status = 'active'`,
      [user, institution]
    );

    await connection.query("COMMIT");

    return {
      left: result.rowCount > 0
    };
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  leaveCampusMembership
};

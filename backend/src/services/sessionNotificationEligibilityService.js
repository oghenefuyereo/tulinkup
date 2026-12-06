"use strict";

const { lockEligibleTutor } = require("./tutorEligibilityService");
const {
  hasValidPrivatePayment,
  hasValidGroupPricing,
  hasValidGroupPayment,
} = require("../utils/sessionPaymentEligibility");
const {
  beginBookingTransaction,
  commitBookingTransaction,
  abortBookingTransaction,
  releaseBookingTransaction,
} = require("./bookingTransactionService");

async function withSessionTransaction(database, operation) {
  const client = await beginBookingTransaction(database);
  try {
    const result = await operation(client);
    await commitBookingTransaction(client);
    return result;
  } catch (error) {
    await abortBookingTransaction(client);
    throw error;
  } finally {
    releaseBookingTransaction(client);
  }
}

async function ownsSessionNotifications(client, scope) {
  const { rows } = await client.query(
    "SELECT scope FROM public.session_notification_owner WHERE singleton AND scope = $1",
    [scope]
  );
  return rows.length === 1;
}

// Lock the booking or class before checking payments and attendance.
async function lockClassroom(client, type, id) {
  const sql = type === "one_on_one"
    ? `SELECT *, (booking_date + booking_time) AT TIME ZONE 'America/Toronto' AS scheduled_at
       FROM public.bookings WHERE id = $1 FOR UPDATE`
    : "SELECT * FROM public.group_classes WHERE id = $1 FOR UPDATE";
  const { rows } = await client.query(sql, [id]);
  return rows[0];
}

async function lockEligibleRecipients(client, type, classroom) {
  const isPrivate = type === "one_on_one";
  const validPricing = isPrivate
    ? hasValidPrivatePayment(classroom)
    : hasValidGroupPricing(classroom);
  if (!validPricing) return [];

  try {
    await lockEligibleTutor(classroom.tutor_id, client);
  } catch (error) {
    if (error.statusCode === 409) return [];
    throw error;
  }

  const studentIds = isPrivate ? [classroom.student_id] : [];
  if (!isPrivate) {
    const { rows } = await client.query(
      `SELECT * FROM public.group_class_enrollments
       WHERE class_id = $1 AND enrollment_status = 'confirmed'
       ORDER BY student_id FOR SHARE`,
      [classroom.id]
    );
    for (const enrollment of rows) {
      if (hasValidGroupPayment(enrollment, classroom)) {
        studentIds.push(enrollment.student_id);
      }
    }
  }

  const { rows } = await client.query(
    `SELECT id, role, email FROM public.users
     WHERE account_status = 'active'
       AND ((role = 'tutor' AND id = $1) OR (role = 'student' AND id = ANY($2::bigint[])))
     ORDER BY id FOR SHARE`,
    [classroom.tutor_id, studentIds]
  );
  if (isPrivate && !rows.some(user => user.role === "student")) return [];
  return rows;
}

module.exports = {
  lockClassroom,
  lockEligibleRecipients,
  ownsSessionNotifications,
  withSessionTransaction,
};

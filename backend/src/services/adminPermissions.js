"use strict";

const permissions = Object.freeze({
  "demos.manage": "Manage institutional demo scheduling and requests",
  "demos.host": "Host assigned institutional demonstrations",
  "overview.read": "Dashboard statistics",
  "users.read": "Read user accounts",
  "users.status": "Change student and tutor status",
  "tutors.read": "Read tutor accounts and current approval state",
  "tutors.approve": "Decide tutor approvals",
  "audit.read": "Read administrator audit logs",
  "bookings.read": "Read bookings",
  "classes.read": "Read group classes",
  "settings.read": "Read platform settings",
  "reports.read": "Read message reports",
  "reports.moderate": "Resolve message reports",
  "verification.read": "Read background verification reviews",
  "verification.review": "Decide background verification reviews",
  "reviews.delete": "Remove tutor reviews",
});

function adminAccess(row) {
  if (!row?.email_verified_at || !["admin", "super_admin"].includes(row.admin_tier)) return null;
  return {
    tier: row.admin_tier,
    permissions: row.admin_tier === "super_admin"
      ? Object.keys(permissions)
      : (row.admin_permissions ?? []).filter(value => Object.hasOwn(permissions, value)),
  };
}

function hasAdminPermission(actor, permission) {
  return actor?.role === "admin" && Object.hasOwn(permissions, permission) &&
    actor.adminAccess?.permissions.includes(permission);
}

const securityError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

async function verifyAdminActor(client, actor, permission) {
  if (!actor?.userId || !Number.isInteger(actor.sessionVersion) ||
      typeof actor.sessionDigest !== "string" || !/^[a-f0-9]{64}$/.test(actor.sessionDigest)) {
    throw securityError("Administrator session is no longer authorized.", 403);
  }
  // Lock the account first. Every permission change also updates this row.
  const { rows: [user] } = await client.query(
    `SELECT id, role, account_status, email_verified_at, session_version
     FROM public.users WHERE id = $1 FOR SHARE`, [actor.userId]
  );
  if (!user || user.role !== "admin" || user.account_status !== "active" ||
      user.session_version !== actor.sessionVersion || !user.email_verified_at) {
    throw securityError("Administrator session is no longer authorized.", 403);
  }
  const { rows: [access] } = await client.query(
    `SELECT tier AS admin_tier, public.effective_administrator_permissions(user_id) AS admin_permissions FROM public.admin_access
     WHERE user_id = $1 AND NOT EXISTS (
       SELECT FROM public.revoked_auth_sessions WHERE session_digest = $2
     ) AND EXISTS (
       SELECT FROM public.admin_mfa_sessions s WHERE s.digest = $2 AND s.user_id = $1
         AND s.session_version = $3 AND s.expires_at > clock_timestamp()
         AND s.seen_at > clock_timestamp() - interval '15 minutes'
     )`, [actor.userId, actor.sessionDigest, actor.sessionVersion]
  );
  const effective = { role: user.role, adminAccess: adminAccess({ ...user, ...access }) };
  if (permission === "super_admin" ? effective.adminAccess?.tier !== "super_admin" :
      !hasAdminPermission(effective, permission)) {
    throw securityError("Administrator permission required.", 403);
  }
}

async function recordAdminSecurityEvent(client, action, actorId, targetId = null, invitationId = null, resourceId = null) {
  await client.query(
    `INSERT INTO public.admin_security_events (action, actor_id, target_id, invitation_id, resource_id)
     VALUES ($1, $2, $3, $4, $5)`, [action, actorId, targetId, invitationId, resourceId]
  );
}

module.exports = { permissions, adminAccess, hasAdminPermission, verifyAdminActor, securityError, recordAdminSecurityEvent };

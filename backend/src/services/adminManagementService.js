"use strict";

const { randomBytes, randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const pool = require("../config/db");
const { normalizeEmail } = require("../utils/accountEmailAddress");
const { sendEmail } = require("./emailService");
const { transaction, scope, validPassword, hashToken } = require("./accountEmailService");
const { consumeStepUp } = require("./adminMfaState");
const { validateAdminId } = require("./adminTransactionService");
const { permissions, securityError, verifyAdminActor, recordAdminSecurityEvent } = require("./adminPermissions");

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const invalidInvite = () => securityError("Invalid or expired invitation.");
const administratorLock = "SELECT pg_advisory_xact_lock(210019)";

async function boundedTransaction(callback, serialize = false) {
  return transaction(async client => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '20s'");
    if (serialize) await client.query(administratorLock);
    return callback(client);
  });
}

const lifecycle = callback => boundedTransaction(callback, true);

function permissionList(values) {
  if (!Array.isArray(values) || values.length > Object.keys(permissions).length ||
      values.some(value => typeof value !== "string" || !Object.hasOwn(permissions, value))) {
    throw securityError("Select valid administrator permissions.");
  }
  return [...new Set(values)].sort();
}

function roleIds(values = []) {
  if (!Array.isArray(values) || values.length > 20 ||
      values.some(value => typeof value !== "string" || !uuid.test(value)) ||
      new Set(values).size !== values.length) {
    throw securityError("Select valid administrator roles.");
  }
  return [...values].sort();
}

async function verifyRoleVersions(client, selected, versions) {
  if (!selected.length) return;
  if (!versions || typeof versions !== "object" || Array.isArray(versions) ||
      Object.keys(versions).length !== selected.length || selected.some(id => !Number.isInteger(versions[id]))) {
    throw securityError("Refresh to review the current role permissions.");
  }
  const { rows } = await client.query(`
    SELECT id, version FROM public.administrator_roles WHERE id = ANY($1::uuid[]) AND retired_at IS NULL
  `, [selected]);
  if (rows.length !== selected.length || rows.some(role => role.version !== versions[role.id])) {
    throw securityError("Selected roles changed. Refresh to review the current permissions.", 409);
  }
}

function requireVersion(value) {
  if (!Number.isInteger(value) || value < 0 || value >= 2147483647) {
    throw securityError("Refresh to obtain the current version.");
  }
  return value;
}

async function list(actor) {
  return boundedTransaction(async client => {
    await verifyAdminActor(client, actor, "super_admin");
    const { rows: administrators } = await client.query(`
      SELECT u.id, u.full_name, u.email, u.account_status, u.session_version, a.tier, u.created_at,
        a.permissions AS direct_permissions,
        public.effective_administrator_permissions(u.id) AS permissions,
        EXISTS (SELECT FROM public.admin_mfa_credentials c WHERE c.user_id = u.id) AS mfa_enrolled,
        EXISTS (SELECT FROM public.admin_mfa_approvals m WHERE m.user_id = u.id AND m.purpose = 'enroll'
          AND m.consumed_at IS NULL AND m.expires_at > clock_timestamp() AND m.session_version = u.session_version
          AND NOT EXISTS (SELECT FROM public.administrator_invitee_approvals p WHERE p.user_id = u.id
            AND p.approval_reference = m.approval_reference AND NOT EXISTS (SELECT FROM public.admin_mfa_challenges c
              WHERE c.digest = p.challenge_digest AND c.expires_at > clock_timestamp() AND c.attempts < 5))) AS mfa_approval_pending,
        EXISTS (SELECT FROM public.admin_invitations i WHERE i.accepted_user_id = u.id) AS invited,
        ARRAY(SELECT m.role_id FROM public.administrator_role_memberships m WHERE m.user_id = u.id ORDER BY m.role_id) AS role_ids
      FROM public.admin_access a JOIN public.users u ON u.id = a.user_id
      WHERE u.role = 'admin' ORDER BY u.id
    `);
    const { rows: invitations } = await client.query(`
      SELECT id, recipient_name, email, tier, expires_at, coalesce(first_issued_at, created_at) AS created_at,
        role_ids, permissions, delivery_status,
        CASE WHEN accepted_at IS NOT NULL THEN 'accepted' WHEN revoked_at IS NOT NULL THEN 'revoked'
          WHEN expires_at <= clock_timestamp() THEN 'expired' ELSE 'pending' END AS status
      FROM public.admin_invitations WHERE scope = $1 AND tier = 'admin'
      ORDER BY (accepted_at IS NULL AND revoked_at IS NULL AND expires_at > clock_timestamp()) DESC,
        admin_invitations.created_at DESC LIMIT 100
    `, [scope()]);
    const { rows: roles } = await client.query(`
      SELECT id, name, permissions, predefined, version FROM public.administrator_roles
      WHERE retired_at IS NULL ORDER BY predefined DESC, name
    `);
    return { administrators, invitations, roles, permissions, invitationEnabled: invitationsEnabled() };
  });
}

async function listSecurityEvents(actor) {
  return boundedTransaction(async client => {
    await verifyAdminActor(client, actor, "audit.read");
    const { rows: events } = await client.query(`
      SELECT id, actor_id, target_id, invitation_id, action, created_at, previous_permissions, new_permissions, resource_id, administrator_role_id, prior_role_ids, assigned_role_ids
      FROM public.admin_security_events ORDER BY id DESC LIMIT 100
    `);
    return { events };
  });
}

function invitationsEnabled() {
  if (process.env.ADMIN_INVITATIONS_ENABLED !== "true" ||
      process.env.NODE_ENV !== "test" || process.env.ALLOW_LOCAL_DATABASE_WITHOUT_TLS !== "true" ||
      !process.env.ADMIN_INVITATION_LOCAL_OUTBOX || scope() !== "http://localhost:3000") return false;
  try {
    const database = new URL(process.env.DATABASE_URL);
    return ["postgres:", "postgresql:"].includes(database.protocol) &&
      ["127.0.0.1", "[::1]"].includes(database.hostname);
  } catch {
    return false;
  }
}

function requireInvitationsEnabled() {
  if (!invitationsEnabled()) throw securityError("Administrator invitations are disabled.", 503);
}

async function invite(actor, body, proof, resendId = null) {
  requireInvitationsEnabled();
  const resend = resendId !== null;
  const email = resend ? null : normalizeEmail(body?.email);
  const name = resend ? null : typeof body?.fullName === "string" ? body.fullName.trim() : "";
  const grants = resend ? [] : permissionList(body?.permissions);
  const selected = resend ? [] : roleIds(body?.roleIds);
  if (resend ? !uuid.test(resendId) :
    (!email || !name || name.length > 150 || /[\x00-\x1f\x7f]/.test(name) || body?.tier !== "admin")) {
    throw securityError("Enter a valid invitation.");
  }
  const origin = scope();
  const token = randomBytes(32).toString("hex");
  const digest = hashToken(token);
  const id = resendId ?? randomUUID();

  const recipient = await lifecycle(async client => {
    await verifyAdminActor(client, actor, "super_admin");
    await consumeStepUp(client, actor, proof, resend ? "admin_invite_resend" : "admin_invite", resendId, body);
    await verifyRoleVersions(client, selected, body?.roleVersions);
    const { rows: [result] } = await client.query(
      "SELECT public.manage_administrator_invitation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS recipient",
      [actor.userId, actor.sessionVersion, actor.sessionDigest, id, email, name, origin, digest, grants, selected, resend]
    );
    if (!result?.recipient) throw securityError("The invitation cannot be issued. Check for an existing account, pending invitation or unavailable role.", 409);
    return result.recipient;
  });

  const link = new URL("/accept-admin-invitation", origin);
  link.hash = "token=" + token;
  let confirmed = false;
  try {
    const delivery = await sendEmail({
      to: recipient,
      subject: "Your TuLinkUp administrator invitation",
      text: `Accept your administrator invitation within 24 hours: ${link.href}`,
      html: `<p><a href="${link.href}">Accept your TuLinkUp administrator invitation</a> within 24 hours.</p>`,
      idempotencyKey: `admin-invite:${id}:${randomUUID()}`,
      localInvitation: true,
    });
    confirmed = delivery.sent;
  } catch {
    // A failed transport can have an ambiguous outcome; the next resend rotates the proof.
  }
  await pool.query("SELECT public.record_administrator_invite_delivery($1,$2,$3)", [id, digest, confirmed]);
  if (!confirmed) throw securityError("Delivery could not be confirmed. Resend to replace the link, or revoke it.", 503);
}

async function revokeInvite(actor, id, proof) {
  if (typeof id !== "string" || !uuid.test(id)) throw securityError("Invalid invitation.");
  await lifecycle(async client => {
    await verifyAdminActor(client, actor, "super_admin");
    await consumeStepUp(client, actor, proof, "admin_invite_revoke", id);
    const { rowCount } = await client.query(`
      UPDATE public.admin_invitations SET revoked_at = clock_timestamp()
      WHERE id = $1 AND scope = $2 AND accepted_at IS NULL AND revoked_at IS NULL
    `, [id, scope()]);
    if (!rowCount) throw securityError("Open invitation not found.", 404);
    await recordAdminSecurityEvent(client, "revoke_invite", actor.userId, null, id);
  });
}

async function acceptInvite(body) {
  requireInvitationsEnabled();
  const token = body?.token;
  const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
  const password = body?.password;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) ||
      body?.email !== undefined || body?.tier !== undefined || body?.roleIds !== undefined || body?.permissions !== undefined) {
    throw invalidInvite();
  }
  if (fullName.length > 150 || !validPassword(password)) {
    throw securityError("Enter a password of at least 8 characters and at most 72 UTF-8 bytes.");
  }

  const digest = hashToken(token);
  const { rowCount: available } = await pool.query(`
    SELECT 1 FROM public.admin_invitations WHERE (recipient_name IS NOT NULL OR $3 <> '') AND token_hash = $1 AND scope = $2 AND tier = 'admin'
      AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > clock_timestamp()
  `, [digest, scope(), fullName]);
  if (!available) throw invalidInvite();

  try {
    const hash = await bcrypt.hash(password, 12);
    await lifecycle(async client => {
      const { rows: [result] } = await client.query(
        "SELECT public.enroll_invited_administrator($1, $2, $3, $4) AS enrolled",
        [digest, scope(), fullName, hash]
      );
      if (!result?.enrolled) throw invalidInvite();
    });
  } catch (error) {
    if (error.code === "23505") throw invalidInvite();
    throw error;
  }
}

async function changeAdministrator(actor, targetId, body, proof) {
  const id = validateAdminId(targetId);
  if (id === String(actor.userId)) throw securityError("You cannot change your own administrator access.", 403);
  const changeStatus = body?.status !== undefined;
  const changePermissions = body?.permissions !== undefined;
  if (changeStatus === changePermissions || !Number.isInteger(body?.expectedVersion) ||
      body.expectedVersion < 0 || body.expectedVersion >= 2147483647 || body.tier !== undefined ||
      (changeStatus && !["active", "suspended"].includes(body.status))) {
    throw securityError("Enter a valid administrator change.");
  }
  const grants = changePermissions ? permissionList(body.permissions) : null;

  await lifecycle(async client => {
    await verifyAdminActor(client, actor, "super_admin");
    await consumeStepUp(client, actor, proof, "admin_change", id, body);
    const { rows: [target] } = await client.query(`
      SELECT u.account_status, u.session_version, a.tier, a.permissions
      FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
      WHERE u.id = $1 AND u.role = 'admin' FOR UPDATE OF u
    `, [id]);
    if (!target) throw securityError("Administrator not found.", 404);
    if (target.session_version !== body.expectedVersion || !["active", "suspended"].includes(target.account_status)) {
      throw securityError("Administrator access changed. Refresh and retry.", 409);
    }
    if (changePermissions) {
      if (target.tier !== "admin") throw securityError("Only administrators have assignable permissions.", 403);
      if (JSON.stringify(grants) === JSON.stringify(target.permissions)) return;
      const { rows: [result] } = await client.query(
        "SELECT public.set_administrator_permissions($1, $2, $3, $4, $5, $6) AS changed",
        [actor.userId, actor.sessionVersion, actor.sessionDigest, id, body.expectedVersion, grants]
      );
      if (!result?.changed) throw securityError("Administrator access changed. Refresh and retry.", 409);
      return;
    }
    if (target.account_status === body.status) return;
    if (target.tier === "super_admin" && body.status === "suspended") {
      const { rowCount } = await client.query(`
        SELECT 1 FROM public.admin_access a JOIN public.users u ON u.id = a.user_id
        WHERE a.tier = 'super_admin' AND u.role = 'admin' AND u.account_status = 'active'
          AND u.email_verified_at IS NOT NULL AND u.id <> $1 LIMIT 1
      `, [id]);
      if (!rowCount) throw securityError("The last active Super Admin must retain access.", 409);
    }
    await client.query("UPDATE public.users SET account_status = $2, session_version = session_version + 1 WHERE id = $1",
      [id, body.status]);
    await client.query(`
      UPDATE public.account_email_tokens SET consumed_at = now(), delivery_cipher = NULL,
        delivery_after = NULL, code_hash = NULL WHERE user_id = $1 AND consumed_at IS NULL
    `, [id]);
    await client.query("UPDATE public.admin_email_recovery_grants SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL", [id]);
    if (body.status === "suspended") {
      const { rows: revoked } = await client.query(`
        UPDATE public.admin_invitations SET revoked_at = clock_timestamp()
        WHERE issuer_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id
      `, [id]);
      for (const item of revoked) await recordAdminSecurityEvent(client, "revoke_invite", actor.userId, null, item.id);
    }
    await recordAdminSecurityEvent(client, body.status === "active" ? "reactivated" : "suspended", actor.userId, id);
  });
}

async function manageRole(actor, id, body, proof, operation) {
  if (id !== null && !uuid.test(id)) throw securityError("Invalid role.");
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (operation !== "retire" && (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name))) {
    throw securityError("Enter a role name.");
  }
  const grants = operation === "retire" ? null : permissionList(body?.permissions);
  const version = operation === "create" ? null : requireVersion(body?.expectedVersion);
  try {
    await lifecycle(async client => {
      await verifyAdminActor(client, actor, "super_admin");
      await consumeStepUp(client, actor, proof, "admin_role_" + operation, id, body);
      const { rows: [result] } = await client.query("SELECT public.manage_administrator_role($1,$2,$3,$4,$5,$6,$7,$8) AS changed",
        [actor.userId, actor.sessionVersion, actor.sessionDigest, id ?? randomUUID(), name, grants, version, operation]);
      if (!result?.changed) throw securityError("This role is protected, assigned or has changed. Refresh and retry.", 409);
    });
  } catch (error) {
    if (error.code === "23505") throw securityError("An active role already has that name.", 409);
    if (error.code === "23514") throw securityError("Select a permitted role name and valid permissions.");
    throw error;
  }
}

async function manageStaff(actor, target, body, proof) {
  const id = validateAdminId(target);
  if (id === String(actor.userId)) throw securityError("You cannot change your own administrator access.", 403);
  const operation = body?.operation;
  if (!["assign", "revoke_access", "revoke_sessions", "approve_mfa"].includes(operation)) {
    throw securityError("Invalid administrator operation.");
  }
  const version = requireVersion(body?.expectedVersion);
  const selected = operation === "assign" ? roleIds(body?.roleIds) : [];
  const reference = operation === "approve_mfa" && typeof body?.enrollmentReference === "string"
    ? body.enrollmentReference.trim().toLowerCase() : null;
  if (operation === "approve_mfa" && !/^[a-f0-9]{16}$/.test(reference ?? "")) {
    throw securityError("Enter the enrollment reference from the staff member’s verification screen.");
  }
  await lifecycle(async client => {
    await verifyAdminActor(client, actor, "super_admin");
    await consumeStepUp(client, actor, proof, "admin_staff", id, body);
    await verifyRoleVersions(client, selected, body?.roleVersions);
    const { rows: [result] } = await client.query("SELECT public.manage_administrator_staff($1,$2,$3,$4,$5,$6,$7,$8) AS changed",
      [actor.userId, actor.sessionVersion, actor.sessionDigest, id, version, operation, selected, reference]);
    if (!result?.changed) throw securityError("The account or selected roles are unavailable for this operation. Refresh and retry.", 409);
  });
}

module.exports = { invitationsEnabled, list, listSecurityEvents, invite, revokeInvite, acceptInvite, changeAdministrator, manageRole, manageStaff };

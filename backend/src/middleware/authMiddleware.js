"use strict";

const { verifySession, sessionDigest } = require("../services/authSessionService");
const pool = require("../config/db");
const { adminAccess } = require("../services/adminPermissions");

function emailVerificationRequired(user) {
  return process.env.EMAIL_VERIFICATION_REQUIRED === "true" && !user.email_verified_at;
}

// Authenticate users and verify their current database permissions.
async function authenticate(req, res, next) {
  res.set("Cache-Control", "no-store");

  const authorization = req.headers.authorization;

  if (
    typeof authorization !== "string" ||
    !authorization.startsWith("Bearer ")
  ) {
    return res.status(401).json({
      success: false,
      message: "Authentication required."
    });
  }

  const token = authorization.slice(7);

  if (!token || !process.env.JWT_SECRET) {
    return res.status(401).json({
      success: false,
      message: "Invalid authentication."
    });
  }

  let decoded;

  try {
    decoded = verifySession(token);

    if (
      !decoded ||
      typeof decoded !== "object" ||
      !["string", "number"].includes(typeof decoded.userId) ||
      !/^[1-9][0-9]{0,18}$/.test(String(decoded.userId)) ||
      BigInt(decoded.userId) > 9223372036854775807n ||
      (
        typeof decoded.userId === "number" &&
        !Number.isSafeInteger(decoded.userId)
      ) ||
      !["student", "tutor", "admin"].includes(decoded.role)
    ) {
      throw new Error("Invalid token identity.");
    }
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token."
    });
  }

  try {
    const digest = sessionDigest(decoded);
    const result = await pool.query(
      `SELECT id, role, account_status, session_version, email_verified_at,
         (SELECT tier FROM public.admin_access WHERE user_id = u.id AND u.role = 'admin') AS admin_tier,
         CASE WHEN u.role = 'admin' THEN public.effective_administrator_permissions(u.id) END AS admin_permissions,
         CASE WHEN u.role='student' THEN public.personal_educator_application_status(u.id) END AS educator_application_status,
         CASE WHEN u.role='student' THEN public.personal_educator_course_access(u.id) ELSE false END AS educator_approved,
         EXISTS (SELECT FROM public.revoked_auth_sessions WHERE session_digest = $2) AS session_revoked
       FROM public.users u
       WHERE u.id = $1`,
      [String(decoded.userId), digest]
    );

    const user = result.rows[0];

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Account not found."
      });
    }

    if (user.account_status !== "active") {
      return res.status(403).json({
        success: false,
        message: "This account is not active."
      });
    }

    if (
      !["student", "tutor", "admin"].includes(user.role) ||
      decoded.role !== user.role
    ) {
      return res.status(403).json({
        success: false,
        message: "Account permissions changed. Please sign in again."
      });
    }

    // Legacy tokens remain valid only until the session version changes.
    if (user.session_revoked || !Number.isInteger(decoded.sessionVersion ?? 0) ||
        (decoded.sessionVersion ?? 0) !== user.session_version) {
      return res.status(401).json({
        success: false, message: "Session expired. Please sign in again."
      });
    }

    const access = user.role === "admin" ? adminAccess(user) : null;
    if (user.role === "admin" && !access) {
      return res.status(403).json({ success: false, message: "Administrator access unavailable." });
    }

    if (access) {
      // Governance changes advance the user version. Recheck it while touching
      // the MFA session so a permission snapshot taken before revocation cannot
      // authorize a request that reaches this check after the change commits.
      const session = await pool.query(`
        UPDATE public.admin_mfa_sessions AS s SET seen_at = clock_timestamp()
        FROM (
          SELECT id FROM public.users
          WHERE id = $2 AND session_version = $3 AND role = 'admin'
            AND account_status = 'active' AND email_verified_at IS NOT NULL
          FOR SHARE
        ) AS current_admin
        WHERE s.digest = $1 AND s.user_id = current_admin.id AND s.session_version = $3
          AND s.expires_at > clock_timestamp() AND s.seen_at > clock_timestamp() - interval '15 minutes'
          AND NOT EXISTS (SELECT FROM public.revoked_auth_sessions WHERE session_digest = $1)
      `, [digest, user.id, user.session_version]);
      if (!session.rowCount) {
        return res.status(401).json({ success: false, message: "Administrator verification required." });
      }
    }

    req.user = {
      userId: user.id,
      role: user.role,
      educatorApplicationStatus: user.educator_application_status ?? null,
      educatorApproved: user.educator_approved === true,
      sessionVersion: user.session_version,
      sessionDigest: digest,
      sessionExpires: decoded.exp,
      ...(access ? { adminAccess: access } : {}),
      verificationRequired: emailVerificationRequired(user)
    };
  } catch {
    console.error("Authentication database verification failed.");

    return res.status(503).json({
      success: false,
      message: "Authentication temporarily unavailable."
    });
  }

  return next();
}

function protect(req, res, next) {
  return authenticate(req, res, () => {
    if (req.user.verificationRequired) {
      return res.status(403).json({
        success: false,
        code: "EMAIL_VERIFICATION_REQUIRED",
        message: "Verify your email address to continue."
      });
    }
    return next();
  });
}

module.exports = { protect, authenticate, emailVerificationRequired };

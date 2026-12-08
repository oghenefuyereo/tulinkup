

const bcrypt = require("bcryptjs");


const pool = require("../config/db");
const { normalizeEmail, validateSignupEmail } = require("../utils/accountEmailAddress");
const { PENDING_PASSWORD_HASH, genericMessage, admitRegistration, queueEmail } = require("../services/accountEmailService");
const { emailVerificationRequired } = require("../middleware/authMiddleware");
const dummyPasswordHash = '$2b$12$tyYurLJT2UkwWGYNE5rl/.3E9hbB6fiC9.q.mskwMtNjfPl8Rvz5e';

const {
  validateLegalAcceptance,
  recordLegalAcceptance
} = require("../services/legalAcceptanceService");

// Register a new student or tutor account.
const register = async (req, res) => {
  let client;

  try {

    const {
      full_name,
      email,
      role,
      termsAccepted,
      termsVersion,
      privacyVersion
    } = req.body;

    validateLegalAcceptance({
      termsAccepted,
      termsVersion,
      privacyVersion
    });

    // Check required registration fields.
    if (!full_name || !email || !role) {
      return res.status(400).json({
        success: false,
        message: "All fields are required"
      });
    }

    // Only students and tutors can register.
    if (!["student", "tutor"].includes(role)) {
      return res.status(400).json({
        success: false,
        message: "Role must be student or tutor"
      });
    }

    if (typeof full_name !== "string" || full_name.trim().length < 2 || full_name.trim().length > 150) {
      return res.status(400).json({ success: false, message: "Enter a valid name and email." });
    }

    const address = normalizeEmail(email);
    if (!address) return res.status(400).json({ success: false, message: "Enter a valid email address." });
    if (!await admitRegistration(req.ip, address)) {
      return res.status(202).json({ success: true, message: genericMessage });
    }
    const normalizedEmail = await validateSignupEmail(address);

    // Save the account and legal acceptance in one transaction.
    client = await pool.connect();

    await client.query("BEGIN");

    const result = await client.query(
      `INSERT INTO public.users
       (full_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [full_name.trim(), normalizedEmail, PENDING_PASSWORD_HASH, role]
    );

    if (result.rowCount) {
      await recordLegalAcceptance(client, {
        userId: result.rows[0].id,
        registrationMethod: "email",
        termsAccepted,
        termsVersion,
        privacyVersion
      });
    }

    if (result.rowCount) {
      await queueEmail(client, normalizedEmail, "verify");
    }
    await client.query("COMMIT");
    return res.status(202).json({ success: true, message: genericMessage });

  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    if (error.constraint === "administrator_mailbox_reserved") {
      return res.status(202).json({ success: true, message: genericMessage });
    }

    if ([400, 429, 503].includes(error.status)) {
      return res.status(error.status).json({
        success: false,
        message: error.message
      });
    }


    console.error("Account registration failed.");

    // Return a generic error to the client.
    return res.status(500).json({
      success: false,
      message: "Registration failed"
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};


// Session issuance and login security.
const { issueSession } = require("../services/authSessionService");
const { admitLogin } = require("../services/authAttemptService");
const { adminAccess } = require("../services/adminPermissions");
const { beginAdministratorLogin } = require("../services/adminMfaService");

// Authenticate an existing account.
const login = async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {

    const { email, password } = req.body;

    // Validate login credentials.
    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required"
      });
    }

    // Normalize the email before lookup.
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail || Buffer.byteLength(password, "utf8") > 72) {
      return res.status(401).json({ success: false, message: "Invalid email or password" });
    }

    if (!await admitLogin(req.ip, normalizedEmail)) {
      res.set("Retry-After", "60");
      return res.status(429).json({ success: false, message: "Too many sign-in attempts. Try again later." });
    }

    // Find the account by email.
    const result = await pool.query(
      `SELECT id, full_name, email, password_hash, role, account_status, session_version, email_verified_at,
         (SELECT tier FROM public.admin_access WHERE user_id = u.id AND u.role = 'admin') AS admin_tier
       FROM public.users u
       WHERE public.account_email_key(u.email) = $1`,
      [normalizedEmail]
    );


    const user = result.rows[0];

    // Check account access and password eligibility.
    const access = user?.role === "admin" ? adminAccess(user) : null;
    const passwordHash = user?.role === "admin" && !access ? null : user?.password_hash;
    const hasPassword = Boolean(passwordHash) && passwordHash !== PENDING_PASSWORD_HASH;
    const isPasswordValid = await bcrypt.compare(
      password,
      hasPassword ? passwordHash : dummyPasswordHash
    );

    // Reject invalid credentials.
    if (!hasPassword || !isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password"
      });
    }

    // Only active accounts can authenticate.
    if (user.account_status !== "active") {
      return res.status(403).json({
        success: false,
        message: user.account_status === "suspended"
          ? "Your TuLinkUp account has been suspended. You cannot create another account using this email. Contact TuLinkUp Support for assistance."
          : user.account_status === "removed"
          ? "Your TuLinkUp account has been removed. You cannot register again using this email. Contact TuLinkUp Support for assistance."
          : "This account is not active."
      });
    }

    if (!["student", "tutor", "admin"].includes(user.role)) {
      return res.status(403).json({
        success: false,
        message: "Invalid account role."
      });
    }

    if (access) {
      const pending = await beginAdministratorLogin(user);
      if (pending.failure) return res.status(401).json({ success: false, message: "Sign in again." });
      return res.status(202).json({ success: true, mfaRequired: true, ...pending });
    }

    const token = issueSession(user);


    return res.json({
      success: true,
      message: "Login successful",
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        email_verified_at: user.email_verified_at,
        verificationRequired: emailVerificationRequired(user)
      }
    });

  } catch (error) {

    console.error("Password authentication failed.");

    // Return a generic authentication error.
    return res.status(500).json({
      success: false,
      message: "Login failed"
    });
  }
};


// Load the authenticated user's account.
const getMe = async (req, res) => {
  try {
    // Use the authenticated ID for the lookup.
    const result = await pool.query(
      `SELECT
         u.id,
         u.full_name,
         u.email,
         u.email_verified_at,
         u.phone,
         u.role,
         tp.profile_image_url,
         (
           u.role = 'student'
           AND sp.profile_image_path IS NOT NULL
         ) AS has_profile_image
       FROM public.users u
       LEFT JOIN public.tutor_profiles tp
         ON tp.user_id = u.id
         AND u.role = 'tutor'
       LEFT JOIN public.student_profiles sp
         ON sp.user_id = u.id
         AND u.role = 'student'
       WHERE u.id = $1`,
      [req.user.userId]
    );


    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }


    return res.json({
      success: true,
      user: {
        ...result.rows[0],
        ...(req.user.adminAccess ? { adminAccess: req.user.adminAccess } : {}),
        verificationRequired: emailVerificationRequired(result.rows[0])
      },
    });
  } catch (error) {

    console.error("Get current user error:", error.message);


    return res.status(500).json({
      success: false,
      message: "Unable to retrieve user",
    });
  }
};


module.exports = { register, login, getMe };

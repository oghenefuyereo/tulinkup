"use strict";

const { transaction } = require("../services/accountEmailService");
const { recordAdminSecurityEvent } = require("../services/adminPermissions");

async function logout(req, res) {
  try {
    const { userId, role, sessionDigest, sessionExpires } = req.user;
    await transaction(async client => {
      await client.query("SET LOCAL lock_timeout = '5s'");
      // Order this against privileged operations holding the actor row for share.
      await client.query("SELECT id FROM public.users WHERE id = $1 FOR UPDATE", [userId]);
      const result = await client.query(`
        INSERT INTO public.revoked_auth_sessions (session_digest, expires_at)
        SELECT $1, to_timestamp($2::double precision)
        WHERE to_timestamp($2::double precision) > statement_timestamp()
        ON CONFLICT DO NOTHING
      `, [sessionDigest, sessionExpires]);
      if (role === "admin") {
        await client.query("DELETE FROM public.admin_mfa_sessions WHERE digest = $1", [sessionDigest]);
        if (result.rowCount) await recordAdminSecurityEvent(client, "logout", userId);
      }
    });
    try {
      require("../realtime/socketServer")
        .disconnectAuthSession(userId, sessionDigest);
    } catch {
      console.error("Real-time session disconnection failed.");
    }

    return res.status(204).end();
  } catch {
    console.error("Session revocation failed.");
    return res.status(503).json({ success: false, message: "Unable to revoke the session. Try signing out again." });
  }
}

module.exports = { logout };

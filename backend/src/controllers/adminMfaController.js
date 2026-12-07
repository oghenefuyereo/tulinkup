"use strict";

const service = require("../services/adminMfaService");
const { admitMfa } = require("../services/authAttemptService");
const pool = require("../config/db");

function endpoint(operation, throttled = true) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      if (throttled && !await admitMfa(req.ip)) {
        return res.status(429).json({ message: "Too many requests. Try again later." });
      }
      const result = await operation(req);
      return result.failure
        ? res.status(403).json({ message: "Administrator verification could not be completed." })
        : res.json({ success: true, ...result });
    } catch (error) {
      if (error.code === "ADMIN_STEP_UP_REQUIRED") return res.status(403).json({ code: error.code, message: error.message });
      console.error("Administrator authentication operation unavailable.");
      return res.status(503).json({ message: "Administrator authentication is temporarily unavailable." });
    }
  };
}

module.exports = {
  options: endpoint(req => service.options(req.body?.challenge, null)),
  finish: endpoint(req => service.finish(req.body?.challenge, null, req.body?.response)),
  recover: endpoint(req => service.beginRecovery(req.body?.challenge, req.body?.code)),
  stepStart: endpoint(async req => {
    const started = await service.beginStepUp(req.user, req.body);
    if (started.failure) return started;
    return { ...started, ...await service.options(started.challenge, req.user) };
  }),
  stepFinish: endpoint(req => service.finish(req.body?.challenge, req.user, req.body?.response)),
  regenerate: endpoint(req => service.regenerate(req.user, req.get("X-Admin-Step-Up"))),
  status: endpoint(async req => {
    const { rows: [state] } = await pool.query(`
      SELECT (SELECT count(*)::int FROM public.admin_mfa_credentials WHERE user_id = $1) AS authenticators,
             (SELECT count(*)::int FROM public.admin_mfa_codes WHERE user_id = $1) AS remaining_codes,
             issued_at, expires_at
      FROM public.admin_mfa_sessions WHERE user_id = $1 AND digest = $2
    `, [req.user.userId, req.user.sessionDigest]);
    if (!state) return { failure: true };
    const { rows: activity } = await pool.query(`
      SELECT action, created_at FROM public.admin_security_events WHERE actor_id = $1
        AND action IN ('login', 'logout', 'mfa_enrolled', 'mfa_recovered', 'mfa_codes_regenerated', 'password_reset')
      ORDER BY id DESC LIMIT 5
    `, [req.user.userId]);
    return { ...state, activity };
  }, false),
};

"use strict";

const { createHmac } = require("node:crypto");
const pool = require("../config/db");

async function takeBudget(kind, identity, seconds, maximum) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("Authentication unavailable.");
  const digest = createHmac("sha256", secret).update(JSON.stringify([kind, identity])).digest("hex");
  const result = await pool.query(`
    INSERT INTO public.account_email_limits (bucket, window_start, attempts)
    VALUES ($1, to_timestamp(floor(extract(epoch FROM statement_timestamp()) / $2::integer) * $2::integer), 1)
    ON CONFLICT (bucket, window_start) DO UPDATE SET attempts = account_email_limits.attempts + 1
    WHERE account_email_limits.attempts < $3
  `, ["auth:" + digest, seconds, maximum]);
  return result.rowCount === 1;
}

async function admitLogin(source, normalizedEmail) {
  return await takeBudget("login-global", "", 60, 360) &&
    await takeBudget("login-source", source || "", 60, 120) &&
    await takeBudget("login-account", normalizedEmail, 900, 20);
}

async function admitInvitation(source) {
  return await takeBudget("invite-global", "", 60, 120) &&
    await takeBudget("invite-source", source || "", 60, 30);
}

async function admitMfa(source) {
  return await takeBudget("mfa-global", "", 60, 240) && await takeBudget("mfa-source", source || "", 60, 60);
}

module.exports = { admitLogin, admitInvitation, admitMfa };

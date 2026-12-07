"use strict";

const { createHash, createHmac, randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");

function signingKey(role) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("Authentication unavailable.");
  return role === "admin" ? createHmac("sha256", secret).update("tulinkup:admin-mfa-session:v2").digest() : secret;
}

function issueSession(user) {
  return jwt.sign({ userId: user.id, role: user.role, sessionVersion: user.session_version },
    signingKey(user.role), { algorithm: "HS256", expiresIn: "1h", jwtid: randomUUID() });
}

function verifySession(token) {
  const administrator = jwt.decode(token)?.role === "admin";
  const claims = jwt.verify(token, signingKey(administrator ? "admin" : null), { algorithms: ["HS256"] });
  if (!Number.isInteger(claims?.exp) || !Number.isInteger(claims.iat) ||
      claims.exp <= claims.iat || claims.exp - claims.iat > 3600 ||
      (administrator && (typeof claims.jti !== "string" || !Number.isInteger(claims.sessionVersion)))) {
    throw new Error("Invalid session claims.");
  }
  return claims;
}

function sessionDigest(claims) {
  return createHash("sha256").update(JSON.stringify([
    String(claims.userId), claims.role, claims.sessionVersion ?? 0, claims.exp, claims.jti ?? claims.iat,
  ])).digest("hex");
}

module.exports = { issueSession, verifySession, sessionDigest };

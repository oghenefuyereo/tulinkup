"use client";

import { startAuthentication } from "@simplewebauthn/browser";

export async function mfaRequest(operation, body, proof) {
  const response = await fetch("/api/auth/admin-mfa/" + operation, {
    method: operation === "status" ? "GET" : "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(proof ? { "X-Admin-Step-Up": proof } : {}) },
    ...(operation === "status" ? {} : { body: JSON.stringify(body ?? {}) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "Administrator verification could not be completed.");
  return data;
}

export async function confirmAdministratorAction(action, target = null, payload = null) {
  const { options, challenge } = await mfaRequest("step-start", { action, target, payload });
  const response = await startAuthentication({ optionsJSON: options });
  const result = await mfaRequest("step-finish", { challenge, response });
  if (typeof result.proof !== "string") throw new Error("The action could not be confirmed.");
  return result.proof;
}

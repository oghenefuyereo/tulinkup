import { NextResponse } from "next/server";
import { fetchSessionUser } from "@/lib/session";
import { isJsonAuthRequest } from "@/lib/authMutationSecurity";

const actions = new Set(["resend-verification", "verify-email", "forgot-password", "reset-password", "reset-password/requirements", "administrator-invitations/accept"]);

export async function forwardAccountEmail(request, action) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  function reply(body, status) { return NextResponse.json(body, { status, headers }); }
  if (!actions.has(action) || request.headers.get("origin") !== request.nextUrl.origin) {
    return reply({ error: "Request not allowed." }, 403);
  }
  if (action === "administrator-invitations/accept" && !isJsonAuthRequest(request)) {
    return reply({ error: "JSON request required." }, 415);
  }
  try {
    const body = await request.json();
    let email = body.email;
    if (!email && (action === "resend-verification" || (action === "verify-email" && !body.token))) {
      const cookie = request.cookies.get("tulinkup_token")?.value;
      if (cookie) {
        const response = await fetchSessionUser(cookie);
        if (response.ok) email = (await response.json()).user?.email;
      }
    }

    const checkingReset = action === "reset-password/requirements";
    const acceptingInvitation = action === "administrator-invitations/accept";
    const payload = acceptingInvitation
      ? { token: body.token, fullName: body.fullName, password: body.password }
      : checkingReset
      ? { token: body.token }
      : action === "verify-email"
      ? { token: body.token, code: body.code, email, password: body.password }
      : action === "reset-password"
        ? { token: body.token, password: body.password, recoveryProof: body.recoveryProof }
        : { email };
    const result = await fetch(
      (process.env.API_URL || "http://localhost:5001") + "/api/auth/" + action,
      { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(15000) }
    );
    const data = await result.json();
    if (checkingReset && result.ok) {
      if (data.success !== true || typeof data.requiresRecoveryProof !== "boolean") {
        return reply({ error: "Service temporarily unavailable." }, 502);
      }
      return reply({ success: true, requiresRecoveryProof: data.requiresRecoveryProof }, result.status);
    }
    const response = reply(result.ok
      ? { success: true, message: data.message }
      : {
        error: data.message || "Unable to complete the request.",
        ...(data.code === "PASSWORD_REQUIRED" ? { code: data.code } : {}),
      }, result.status);
    if (result.ok && ["reset-password", "verify-email", "administrator-invitations/accept"].includes(action)) {
      response.cookies.delete("tulinkup_token");
    }
    return response;
  } catch {
    return reply({ error: "Service temporarily unavailable." }, 503);
  }
}

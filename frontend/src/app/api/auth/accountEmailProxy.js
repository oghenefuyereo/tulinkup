import { NextResponse } from "next/server";
const actions = new Set(["resend-verification", "verify-email", "forgot-password", "reset-password"]);
export async function forwardAccountEmail(request, action) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  function reply(body, status) { return NextResponse.json(body, { status, headers }); }
  if (!actions.has(action) || request.headers.get("origin") !== request.nextUrl.origin) {
    return reply({ error: "Request not allowed." }, 403);
  }
  try {
    const body = await request.json();
    const payload = action === "verify-email" || action === "reset-password"
      ? { token: body.token, ...(action === "reset-password" ? { password: body.password } : {}) }
      : { email: body.email };
    const result = await fetch(
      (process.env.API_URL || "http://localhost:5001") + "/api/auth/" + action,
      { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(15000) }
    );
    const data = await result.json();
    const response = reply(result.ok
      ? { success: true, message: data.message }
      : { error: data.message || "Unable to complete the request." }, result.status);
    if (result.ok && action === "reset-password") response.cookies.delete("tulinkup_token");
    return response;
  } catch {
    return reply({ error: "Service temporarily unavailable." }, 503);
  }
}

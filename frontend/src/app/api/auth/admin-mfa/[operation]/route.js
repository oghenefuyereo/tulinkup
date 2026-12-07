import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isJsonAuthRequest, isSameOriginAuthRequest } from "@/lib/authMutationSecurity";

const pending = new Set(["options", "finish", "recover"]);
const authenticated = new Set(["status", "step-start", "step-finish", "regenerate"]);
const pendingCookie = "tulinkup_admin_pending";
const pendingSettings = {
  httpOnly: true, secure: process.env.NODE_ENV === "production",
  sameSite: "strict", path: "/api/auth/admin-mfa", maxAge: 300,
};

function reply(data, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function forward(request, context) {
  const { operation } = await context.params;
  const isPending = pending.has(operation);
  if (!isPending && !authenticated.has(operation)) return reply({ message: "Endpoint unavailable." }, 404);
  if (request.method !== (operation === "status" ? "GET" : "POST")) return reply({ message: "Method not allowed." }, 405);
  if (request.method === "POST" && (!isSameOriginAuthRequest(request) || !isJsonAuthRequest(request))) {
    return reply({ message: "Request not allowed." }, 403);
  }
  try {
    const cookieStore = await cookies();
    const bearer = cookieStore.get(isPending ? pendingCookie : "tulinkup_token")?.value;
    if (!bearer) return reply({ message: "Sign in again to continue." }, 401);
    const requestBody = request.method === "POST" ? await request.json() : null;
    const body = isPending ? { ...requestBody, challenge: bearer } : requestBody;
    const api = (process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");
    const upstream = await fetch(api + "/api/auth/admin-mfa/" + operation, {
      method: request.method,
      headers: {
        "Content-Type": "application/json",
        ...(!isPending ? { Authorization: "Bearer " + bearer } : {}),
        ...(operation === "regenerate" ? { "X-Admin-Step-Up": request.headers.get("X-Admin-Step-Up") ?? "" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000),
    });
    const { token, pendingToken, ...data } = await upstream.json();
    const response = reply(data, upstream.status);
    if (!upstream.ok) return response;
    if (operation === "recover" && typeof pendingToken === "string") {
      response.cookies.set(pendingCookie, pendingToken, pendingSettings);
    }
    if ((operation === "finish" || operation === "regenerate") && typeof token === "string") {
      response.cookies.set(pendingCookie, "", { ...pendingSettings, maxAge: 0 });
      response.cookies.set("tulinkup_token", token, {
        httpOnly: true, secure: process.env.NODE_ENV === "production",
        sameSite: "lax", path: "/", maxAge: 3600,
      });
    }
    return response;
  } catch {
    return reply({ message: "Administrator authentication is temporarily unavailable." }, 503);
  }
}

export { forward as GET, forward as POST };

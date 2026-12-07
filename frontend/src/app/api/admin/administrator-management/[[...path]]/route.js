import { cookies } from "next/headers";
import { isTrustedAdminOrigin } from "@/lib/adminMutationSecurity";

export const dynamic = "force-dynamic";

function reply(data, status) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function endpoint(method, parts) {
  const [section, id, action, extra] = parts;
  if (extra) return null;
  const numeric = /^[1-9][0-9]{0,18}$/.test(id ?? "");
  const uuid = /^[a-f0-9-]{36}$/.test(id ?? "");
  if (section === "administrators") {
    if (method === "GET" && !id) return "/administrators";
    if (method === "POST" && numeric && action === "access") return "/administrators/" + id + "/access";
    if (method === "PATCH" && numeric && !action) return "/administrators/" + id;
  }
  if (section === "security-events" && method === "GET" && !id) return "/security-events";
  if (section === "invitations") {
    if (method === "POST" && !id) return "/administrator-invitations";
    if (method === "POST" && uuid && action === "resend") return "/administrator-invitations/" + id + "/resend";
    if (method === "DELETE" && uuid && !action) return "/administrator-invitations/" + id;
  }
  if (section === "roles") {
    if (method === "POST" && !id) return "/administrator-roles";
    if (method === "PATCH" && uuid && !action) return "/administrator-roles/" + id;
    if (method === "POST" && uuid && action === "retire") return "/administrator-roles/" + id + "/retire";
  }
  return null;
}

async function forward(request, context) {
  const { path = [] } = await context.params;
  const destination = endpoint(request.method, path);
  if (!destination || new URL(request.url).search) return reply({ message: "Endpoint unavailable." }, 404);
  if (request.method !== "GET" && !isTrustedAdminOrigin(request)) {
    return reply({ message: "Invalid request origin." }, 403);
  }
  const token = (await cookies()).get("tulinkup_token")?.value;
  if (!token) return reply({ message: "Sign in to continue." }, 401);
  try {
    const body = ["PATCH", "POST"].includes(request.method) ? JSON.stringify(await request.json()) : undefined;
    const api = (process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");
    const response = await fetch(api + "/api/admin" + destination, {
      method: request.method, body,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json",
        "X-Admin-Step-Up": request.headers.get("X-Admin-Step-Up") ?? "" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(45000),
    });
    return reply(await response.json(), response.status);
  } catch {
    return reply({ message: "Administrator management is temporarily unavailable." }, 503);
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as DELETE };

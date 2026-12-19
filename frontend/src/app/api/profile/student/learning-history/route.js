import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { fetchSessionUser } from "@/lib/session";
import { tutoringHistory, groupHistory } from "@/lib/learningHistory.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function reply(data, status = 200) {
  return NextResponse.json(data, { status, headers: {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  }});
}
const error = (status, message) => reply({success:false,message},status);

export async function GET(request) {
  const query = new URL(request.url).searchParams;
  const kind = query.get("kind");
  // Only fixed own-account destinations; no student ID or arbitrary path accepted.
  if (query.size !== 1 || !["tutoring","group"].includes(kind)) return error(400,"Invalid history request.");
  const token = (await cookies()).get("tulinkup_token")?.value;
  if (!token) return error(401,"Please sign in.");
  try {
    const auth = await fetchSessionUser(token);
    if (!auth.ok) return error([401,403].includes(auth.status)?auth.status:503,"Unable to verify your account.");
    const {user} = await auth.json();
    const studentId = String(user?.id ?? user?.userId ?? "");
    if (user?.role !== "student" || !/^[1-9]\d{0,18}$/.test(studentId)) return error(403,"Student account required.");
    const base = (process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");
    const path = kind === "tutoring" ? "/api/bookings" : "/api/group-classes/my-enrollments";
    const upstream = await fetch(base+path, {
      headers:{Authorization:"Bearer "+token,Accept:"application/json"},
      cache:"no-store", redirect:"error", signal:AbortSignal.timeout(15000),
    });
    if (!upstream.ok) return error([401,403].includes(upstream.status)?upstream.status:503,"Unable to load learning history.");
    const data = await upstream.json();
    if (data?.success !== true) throw Error("Invalid history response");
    const items = kind === "tutoring" ? tutoringHistory(data.bookings,studentId) : groupHistory(data.enrollments);
    return reply({success:true,items});
  } catch {
    return error(503,"Unable to load learning history. Please try again.");
  }
}

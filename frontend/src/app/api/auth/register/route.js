import { NextResponse } from "next/server";

function reply(payload, status) {
  return NextResponse.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request) {
  try {
    const body = await request.json();
    const response = await fetch(
      `${process.env.API_URL || "http://localhost:5001"}/api/auth/register`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: body.fullName,
          email: body.email,
          role: body.role,
          termsAccepted: body.termsAccepted,
          termsVersion: body.termsVersion,
          privacyVersion: body.privacyVersion,
        }),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      }
    );
    const result = await response.json();
    if (!response.ok) {
      return reply({ error: result.message || "We could not start registration." }, response.status);
    }
    return reply({ message: result.message }, 202);
  } catch {
    return reply({ error: "Registration is temporarily unavailable." }, 503);
  }
}

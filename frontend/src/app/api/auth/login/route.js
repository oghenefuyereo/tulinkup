
// Import NextResponse to send responses from the Next.js API.
import { NextResponse } from "next/server";
import { isJsonAuthRequest, isSameOriginAuthRequest } from "@/lib/authMutationSecurity";

function reply(data, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

// Handle login requests sent from the frontend.
export async function POST(request) {
  if (!isSameOriginAuthRequest(request)) return reply({ error: "Request not allowed." }, 403);
  if (!isJsonAuthRequest(request)) return reply({ error: "JSON request required." }, 415);
  try {
    // Read the login information submitted by the user.
    const body = await request.json();

    // The authentication backend applies the account address policy.
    const email =
      typeof body.email === "string"
        ? body.email
        : "";

    // Get the password if it was provided as a string.
    const password =
      typeof body.password === "string"
        ? body.password
        : "";

    // Validate login details
    // Make sure the user provides a valid email and password.
    if (!email.trim() || !password) {
      return reply(
        { error: "Enter a valid email and password." },
        400
      );
    }

    // Connect to TuLinkUp Express backend
    // Send the login details to the backend for authentication.
    const response = await fetch(
      `${process.env.API_URL || "http://localhost:5001"}/api/auth/login`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ email, password }),
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000)
      }
    );

    // Read the response returned by the backend.
    const data = await response.json();

    // Handle unsuccessful login
    // Show an appropriate error if the login attempt fails.
    if (!response.ok) {
      return reply(
        {
          error:
            response.status === 401
              ? "Email or password is incorrect."
              : data.message || "Unable to sign in."
        },
        response.status
      );
    }

    if (data.mfaRequired === true && typeof data.pendingToken === "string") {
      const pending = reply({ mfaRequired: true }, 202);
      pending.cookies.delete("tulinkup_token");
      pending.cookies.set("tulinkup_admin_pending", data.pendingToken, {
        httpOnly: true, secure: process.env.NODE_ENV === "production",
        sameSite: "strict", path: "/api/auth/admin-mfa", maxAge: 300,
      });
      return pending;
    }

    // Make sure the backend returned a token and user information.
    if (!data.token || !data.user || data.user.role === "admin") {
      throw new Error("Invalid backend login response");
    }

    // Preserve Figma Make frontend response format
    // Return the user's name and role in the expected format.
    const result = reply({
      user: {
        fullName: data.user.full_name,
        role: data.user.role,
        verificationRequired: data.user.verificationRequired === true
      }
    });

    // Store JWT in an HTTP-only cookie
    // Keep the login token in a cookie that client-side JavaScript cannot read.
    result.cookies.set("tulinkup_token", data.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60
    });

    result.cookies.set("tulinkup_admin_pending", "", {
      httpOnly: true, secure: process.env.NODE_ENV === "production",
      sameSite: "strict", path: "/api/auth/admin-mfa", maxAge: 0,
    });

    // Send the successful login response to the frontend.
    return result;

  } catch {
    // Log unexpected errors that happen during the login process.
    console.error("TuLinkUp login failed.");

    // Return an error if the login service cannot complete the request.
    return reply(
      { error: "Login service is temporarily unavailable." },
      500
    );
  }
}

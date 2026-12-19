
// Import NextResponse to send responses from the Next.js API.
import { NextResponse } from "next/server";
import { fetchSessionUser } from "@/lib/session";

function authJson(body, options = {}) {
  return NextResponse.json(body, {
    ...options,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Import cookies to access the user's stored authentication token.
import { cookies } from "next/headers";

// Check whether the current user is logged in and return their account details.
export async function GET() {
  try {
    // Read the cookies stored with the incoming request.
    const cookieStore = await cookies();

    // Get the user's authentication token from the cookie.
    const token = cookieStore.get("tulinkup_token")?.value;

    // Return a null user if no authentication token is found.
    if (!token) {
      return authJson({ user: null });
    }

    // Send the token to the Express backend to verify the user's login.
    const response = await fetchSessionUser(token);

    // Return an error if the backend cannot verify the user.
    if (!response.ok) {
      return authJson(
        { user: null },
        { status: response.status === 401 ? 401 : 502 }
      );
    }

    // Read the user information returned by the backend.
    const data = await response.json();
    const user = data.user;

    // Return a null user if the backend does not provide user details.
    if (!user) {
      return authJson({ user: null });
    }

    const [local, domain] = typeof user.email === "string" ? user.email.split("@") : [];
    // Send the verified user's ID, name, and role to the frontend.
    return authJson({
      user: {
        id: user.id,
        fullName: user.full_name,
        emailVerified: Boolean(user.email_verified_at),
        verificationRequired: user.verificationRequired === true,
        maskedEmail: local && domain ? `${local[0]}•••@${domain}` : null,
        role: user.role,
        educatorApplicationStatus: user.educator_application_status ?? null,
        educatorApproved: user.educator_approved === true,
        accountMode: ["student","tutor"].includes(user.role) && ["learner","educator","professional"].includes(user.preferred_account_mode) ? user.preferred_account_mode : null,
        ...(user.role === "admin" && user.adminAccess ? { adminAccess: user.adminAccess } : {}),
        hasProfileImage:
          user.role === "student" &&
          user.has_profile_image === true,
        profileImageUrl:
          user.role === "tutor"
            ? user.profile_image_url ?? null
            : null,
      },
    });
  } catch (error) {
    // Log any unexpected errors during authentication.
    console.error("TuLinkUp authentication error:", error);

    // Return an error if the authentication check cannot be completed.
    return authJson(
      { error: "Unable to verify authentication." },
      { status: 500 }
    );
  }
}

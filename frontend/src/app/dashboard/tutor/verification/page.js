import Link from "next/link";
import { cookies } from "next/headers";

import { DashboardShell } from "@/components/DashboardShell";
import { SignedOutState } from "@/components/SignedOutState";
import { TutorVerificationPanel } from "@/components/verification/TutorVerificationPanel";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Tutor Verification | TuLinkUp",
  description: "Manage your tutor verification status.",
  robots: {
    index: false,
    follow: false,
  },
};

const API_URL = (
  process.env.API_URL || "http://localhost:5001"
).replace(new RegExp("/+$"), "");

// Verify the current tutor account before displaying the page.
async function getAuthenticatedTutor(token) {
  const response = await fetch(
    `${API_URL}/api/auth/me`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    }
  );

  if (!response.ok) return null;

  const data = await response.json();

  return data.user?.role === "tutor"
    ? data.user
    : null;
}

// Display the protected tutor verification dashboard.
export default async function TutorVerificationPage() {
  const cookieStore = await cookies();

  const token = cookieStore.get(
    "tulinkup_token"
  )?.value;

  if (!token) {
    return (
      <SignedOutState title="Log in with a tutor account" />
    );
  }

  let user;

  try {
    user = await getAuthenticatedTutor(token);
  } catch {
    return (
      <SignedOutState title="Unable to verify your tutor account" />
    );
  }

  if (!user) {
    return (
      <SignedOutState title="Log in with a tutor account" />
    );
  }

  const fullName =
    user.fullName || user.full_name || "Tutor";

  return (
    <DashboardShell role="tutor" name={fullName}>
      <div className="space-y-6">
        <Link
          href="/dashboard/tutor"
          className="text-sm font-bold text-[#26469b]"
        >
          Back to dashboard
        </Link>

        <section className="rounded-[22px] bg-[#173472] p-6 text-white sm:p-8">
          <p className="text-sm font-bold uppercase tracking-wider text-[#f5c518]">
            Trust and safety
          </p>

          <h1 className="mt-3 text-3xl font-extrabold tracking-tight">
            Tutor Verification
          </h1>

          <p className="mt-3 max-w-xl text-white/80">
            Build trust and confidence with your students
            by completing your tutor verification.
          </p>
        </section>

        <TutorVerificationPanel />

        <p className="text-xs text-[#71809a]">
          Sandbox verification results do not grant
          public verified badges.
        </p>
      </div>
    </DashboardShell>
  );
}

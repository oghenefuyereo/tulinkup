import { cookies } from "next/headers";
import { DashboardShell } from "@/components/DashboardShell";
import { SignedOutState } from "@/components/SignedOutState";

const API_URL = process.env.API_URL || "http://localhost:5001";

export default async function StudentCampusDashboardShell({ children }) {
  const token = (await cookies()).get("tulinkup_token")?.value;

  if (!token) {
    return <SignedOutState title="Log in with a student account" />;
  }

  let user;

  try {
    const response = await fetch(`${API_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(15000)
    });

    if (response.ok) {
      const data = await response.json();
      user = data.user;
    }
  } catch {
    return (
      <SignedOutState
        title="Unable to verify your student account"
      />
    );
  }

  if (!user || user.role !== "student") {
    return <SignedOutState title="Log in with a student account" />;
  }

  return (
    <DashboardShell
      role="student"
      name={user.fullName || user.full_name || "Student"}
    >
      {children}
    </DashboardShell>
  );
}

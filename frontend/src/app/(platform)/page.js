import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getPlatformData } from "@/lib/platformData";
import { LearningFeed } from "@/components/feed/LearningFeed";

// Display the central TuLinkUp learning feed.
export const dynamic = "force-dynamic";

const API_URL = (
  process.env.API_URL || "http://localhost:5001"
).replace(/\/+$/, "");

export default async function HomePage() {
  const cookieStore = await cookies();
  const token = cookieStore.get("tulinkup_token")?.value;

  // Visitors must sign in before accessing the Learning Feed.
  if (!token) {
    redirect("/login");
  }

  // Verify the session with the existing authentication backend.
  const response = await fetch(`${API_URL}/api/auth/me`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });

  if ([401, 403].includes(response.status)) {
    redirect("/login");
  }

  if (!response.ok) {
    throw new Error("Unable to verify your session.");
  }

  const data = await response.json();
  const user = data.user;

  if (!user) {
    redirect("/login");
  }

  if (user.role === "admin") {
    redirect("/dashboard/admin");
  }

  if (!["student", "tutor"].includes(user.role)) {
    redirect("/login");
  }

  const feedProps = await getPlatformData();

  return (
    <main className="min-w-0 space-y-5">
      <LearningFeed {...feedProps} />

    </main>
  );
}

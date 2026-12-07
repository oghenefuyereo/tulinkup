import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { fetchSessionUser } from "@/lib/session";
import { AdminDashboardShell } from "@/components/AdminDashboardShell";
import AdminMfaPanel from "@/components/AdminMfaPanel";

export const dynamic = "force-dynamic";

export default async function AccountSecurityPage() {
  const token = (await cookies()).get("tulinkup_token")?.value;
  if (!token) redirect("/login");
  const response = await fetchSessionUser(token).catch(() => null);
  if (!response?.ok) redirect("/login");
  const { user } = await response.json();
  if (user?.role !== "admin" || !user.adminAccess) redirect("/");
  return <AdminDashboardShell name={user.full_name} access={user.adminAccess} activePage="security">
    <AdminMfaPanel security />
  </AdminDashboardShell>;
}

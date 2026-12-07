import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { fetchSessionUser } from "@/lib/session";
import { AdminDashboardShell } from "@/components/AdminDashboardShell";
import AdministratorManagement from "@/components/AdministratorManagement";

export const dynamic = "force-dynamic";
export const metadata = { title: "Administrators | TuLinkUp", robots: { index: false, follow: false } };

export default async function AdministratorsPage() {
  const token = (await cookies()).get("tulinkup_token")?.value;
  if (!token) redirect("/login");
  const user = await fetchSessionUser(token)
    .then(async response => response.ok ? (await response.json()).user : null)
    .catch(() => null);
  if (!user) redirect("/login");
  if (user.role !== "admin" || user.adminAccess?.tier !== "super_admin") redirect("/dashboard");
  return (
    <AdminDashboardShell name={user.full_name} access={user.adminAccess} activePage="administrators">
      <AdministratorManagement currentUserId={String(user.id)} />
    </AdminDashboardShell>
  );
}

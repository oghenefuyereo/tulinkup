import { canUseAdminPermission, canVisitAdminPage } from "@/lib/adminNavigation";

import AdminOverviewRefresh from "@/components/AdminOverviewRefresh";
import Link from "next/link";
import { AdminDashboardShell } from "@/components/AdminDashboardShell";

// Import the tools needed to read cookies and redirect users.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

// Always load fresh dashboard data instead of using cached data.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Administrator Dashboard | TuLinkUp",
  robots: {
    index: false,
    follow: false,
  },
};

// Get the backend URL from the environment variables.
const API_URL = (
  process.env.API_URL || "http://localhost:5001"
).replace(/\/+$/, "");

// Send a request to the backend using the user's login token.
async function getProtectedData(endpoint, token) {
  return fetch(API_URL + endpoint, {
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/json",
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
}

// Show an error message when administrator access cannot be verified.
function VerificationError() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-20">
      <div className="panel p-8">
        <h1 className="text-2xl font-extrabold">
          Unable to verify administrator access
        </h1>
        <p className="mt-3 text-[#71809a]">
          Please try again later.
        </p>
      </div>
    </main>
  );
}

// Check who is signed in and load the administrator dashboard.
export default async function AdminDashboard() {
  const cookieStore = await cookies();

  const token = cookieStore.get(
    "tulinkup_token"
  )?.value;

  // Send the user to the login page if there is no token.
  if (!token) {
    redirect("/login");
  }

  let userResponse;
  let user;

  // Get the details of the currently signed-in user.
  try {
    userResponse = await getProtectedData(
      "/api/auth/me",
      token
    );

    if (userResponse.ok) {
      const data = await userResponse.json();
      user = data.user;
    }
  } catch {
    return <VerificationError />;
  }

  // Ask the user to log in again if the token is no longer valid.
  if (userResponse.status === 401) {
    redirect("/login");
  }

  if (!userResponse.ok || !user) {
    return <VerificationError />;
  }

  // Students should only have access to their own dashboard.
  if (user.role === "student") {
    redirect("/dashboard/student");
  }

  // Tutors should only have access to their own dashboard.
  if (user.role === "tutor") {
    redirect("/dashboard/tutor");
  }

  // Only administrators can continue to this dashboard.
  if (user.role !== "admin") {
    redirect("/login");
  }

  if (!canUseAdminPermission(user.adminAccess, "overview.read")) {
    return (
      <AdminDashboardShell name={user.full_name} access={user.adminAccess}>
        <h1 className="text-2xl font-extrabold">Administration</h1>
        <p>Choose a module from the navigation. Contact a Super Admin if you need additional access.</p>
      </AdminDashboardShell>
    );
  }

  let adminResponse;

  // Get the dashboard data and confirm administrator access.
  // Use try and catch to handle errors from the backend request.
  try {
    adminResponse = await getProtectedData(
      "/api/admin/dashboard",
      token
    );
  } catch {
    return <VerificationError />;
  }

  if (adminResponse.status === 401) {
    redirect("/login");
  }

  if (!adminResponse.ok) {
    return <VerificationError />;
  }

  let dashboard;

  // Convert the backend response into a JavaScript object.
  try {
    dashboard = await adminResponse.json();
  } catch {
    return <VerificationError />;
  }

  const statistics = dashboard?.statistics;

  // Check that a count is a safe whole number and is not negative.
  function validCount(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  // Group related statistics so they can be displayed together.
  const statisticGroups = [
    {
      title: "Platform users",
      href: "/dashboard/admin/users",
      items: [
        ["Total users", statistics?.users?.total],
        ["Students", statistics?.users?.students],
        ["Tutors", statistics?.users?.tutors],
        ["Administrators", statistics?.users?.administrators],
      ],
    },
    {
      title: "Account status",
      href: "/dashboard/admin/users",
      items: [
        ["Active accounts", statistics?.users?.active],
        ["Suspended accounts", statistics?.users?.suspended],
        ["Removed accounts", statistics?.users?.removed],
      ],
    },
    {
      title: "Tutor approvals",
      href: "/dashboard/admin/tutor-approvals",
      items: [
        ["Pending", statistics?.tutorApprovals?.pending],
        ["Approved", statistics?.tutorApprovals?.approved],
        ["Rejected", statistics?.tutorApprovals?.rejected],
      ],
    },
    {
      title: "Learning activity",
      href: "/dashboard/admin/bookings",
      items: [
        ["Private bookings", statistics?.bookings?.total],
        ["Group classes", statistics?.groupClasses?.total],
        ["Group enrollments", statistics?.groupClasses?.enrollments],
        ["Classroom sessions", statistics?.liveSessions?.total],
      ],
    },
  ].map(group => ({ ...group, items: group.items.filter(([, value]) => value !== undefined) }))
    .filter(group => group.items.length > 0);

  // Use every() to check all the counts before displaying them.
  // Also check that the response was successful and has a valid date.
  if (
    dashboard?.success !== true ||
    !statisticGroups.every(group =>
      group.items.every(([, value]) => validCount(value))
    ) ||
    typeof dashboard.generatedAt !== "string" ||
    !Number.isFinite(Date.parse(dashboard.generatedAt))
  ) {
    return <VerificationError />;
  }

  const users = statistics?.users;

  // Make sure the account counts match the total number of users.
  if (
    users && (users.students + users.tutors + users.administrators !== users.total ||
    users.active + users.suspended + users.removed !== users.total)
  ) {
    return <VerificationError />;
  }

  // Use Administrator as the default name if no name is available.
  const fullName =
    user.full_name ||
    user.fullName ||
    "Administrator";

  // Store the administration pages and their descriptions in an array.
  const modules = [
    {
      title: "User management",
      description: "Manage student and tutor accounts.",
      href: "/dashboard/admin/users",
    },
    {
      title: "Student management",
      description: "Review student accounts and learning activity.",
      href: "/dashboard/admin/students",
    },
    {
      title: "Tutor management",
      description: "Review tutor profiles and teaching activity.",
      href: "/dashboard/admin/tutors",
    },
    {
      title: "Tutor approvals",
      description: "Review and manage tutor approval decisions.",
      href: "/dashboard/admin/tutor-approvals",
    },
    {
      title: "Booking monitoring",
      description: "Monitor private tutoring bookings.",
      href: "/dashboard/admin/bookings",
    },
    {
      title: "Group class monitoring",
      description: "Monitor classes, capacity and enrollments.",
      href: "/dashboard/admin/group-classes",
    },
    {
      title: "Message reports",
      description: "Review reported messages and manage moderation decisions.",
      href: "/dashboard/admin/message-reports",
    },
  ];

  // Format numbers to make large counts easier to read.
  const numberFormat = new Intl.NumberFormat("en-CA");

  // Display the last updated date and time in Toronto time.
  const updatedAt = new Intl.DateTimeFormat("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Toronto",
  }).format(new Date(dashboard.generatedAt));

  // Display the dashboard information in the browser.
  return (
    <AdminDashboardShell name={fullName} access={user.adminAccess} activePage="overview">
      <div className="min-w-0">
        <p className="eyebrow">TuLinkUp Administration</p>

        <h1 className="mt-2 text-3xl font-extrabold text-[#173472]">
          Administrator Dashboard
        </h1>

        {/* Display the name of the signed-in administrator. */}
        <p className="mt-3 text-[#71809a]">
          Welcome, {fullName}. Monitor and manage your platform.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-500">
            Last updated: {updatedAt} (Toronto time)
          </p>

          <AdminOverviewRefresh />
        </div>

        <section
          aria-labelledby="platform-statistics"
          className="mt-6"
        >
          <h2
            id="platform-statistics"
            className="text-xl font-extrabold text-[#173472]"
          >
            Platform statistics
          </h2>

          <div className="mt-4 grid gap-5 xl:grid-cols-2">
            {/* Use map() to create a card for each group of statistics. */}
            {statisticGroups.map(group => (
              <article key={group.title} className="panel p-5">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-extrabold text-[#173472]">
                    {group.title}
                  </h3>

                  {canVisitAdminPage(user.adminAccess, group.href) && <Link
                    href={group.href}
                    className="text-sm font-bold text-[#26469b]"
                  >
                    View records
                  </Link>}
                </div>

                <dl className="mt-5 grid grid-cols-2 gap-3">
                  {/* Use another map() to display each label and its value. */}
                  {group.items.map(([label, value]) => (
                    <div
                      key={label}
                      className="rounded-xl bg-slate-50 p-4"
                    >
                      <dt className="text-sm text-slate-600">
                        {label}
                      </dt>

                      <dd className="mt-2 text-2xl font-extrabold text-[#173472]">
                        {numberFormat.format(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </article>
            ))}
          </div>

          <p className="mt-3 text-xs text-slate-500">
            Statistics include historical records and are updated when
            the overview is loaded.
          </p>
        </section>

        <section
          aria-labelledby="administration-modules"
          className="mt-8"
        >
          <h2
            id="administration-modules"
            className="text-xl font-extrabold text-[#173472]"
          >
            Administration modules
          </h2>

          <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {/* Create a navigation card for each module in the array. */}
            {modules.filter(module => canVisitAdminPage(user.adminAccess, module.href)).map(module => (
              <Link
                key={module.href}
                href={module.href}
                className="panel block p-5 transition hover:border-[#173472]"
              >
                <h3 className="font-extrabold text-[#173472]">
                  {module.title}
                </h3>

                <p className="mt-2 text-sm text-slate-600">
                  {module.description}
                </p>

                <span className="mt-4 block text-sm font-bold text-[#26469b]">
                  Open module
                </span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </AdminDashboardShell>
  );
}

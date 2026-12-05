import Link from "next/link";

import {
  adminNavigation,
  flattenNavigation,
} from "@/lib/adminNavigation";

// Process the nested menu using recursion.
const navigationItems = flattenNavigation(adminNavigation);


// Keep administrator navigation separate from student and tutor dashboards.
export function AdminDashboardShell({ name, children, activePage = "overview" }) {
  return (
    <div className="min-h-screen bg-[#f7f9fd]">
      <div className="page-wrap grid gap-6 py-8 lg:grid-cols-[240px_minmax(0,1fr)]">

        <aside>
          <div className="rounded-2xl bg-[#173472] p-5 text-white lg:sticky lg:top-24">

            <p className="text-xs font-bold uppercase tracking-wider text-white/60">
              Administration
            </p>

            <p className="mt-2 break-words font-extrabold">
              {name}
            </p>

            <nav
              aria-label="Administrator navigation"
              className="mt-6 space-y-2"
            >
              {navigationItems.map(item => {
                // Display category headings.
                if (!item.href) {
                  return (
                    <p
                      key={item.id}
                      className="px-4 pt-4 text-xs font-bold uppercase tracking-wider text-white/60"
                      style={{
                        paddingLeft: 16 + item.depth * 12,
                      }}
                    >
                      {item.label}
                    </p>
                  );
                }

                // Display navigation links.
                const isActive = activePage === item.id;

                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={
                      "block rounded-xl px-4 py-3 font-bold text-white " +
                      (isActive ? "bg-[#26469b]" : "")
                    }
                    style={{
                      paddingLeft: 16 + item.depth * 12,
                    }}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <Link href="/dashboard/admin/background-verifications"
                aria-current={activePage === "background-verifications" ? "page" : undefined}
                className={"block rounded-xl px-4 py-3 font-bold text-white " +
                  (activePage === "background-verifications" ? "bg-[#26469b]" : "")}>
                Background verification
              </Link>
            </nav>

          </div>
        </aside>

        <main className="min-w-0">
          {children}
        </main>

      </div>
    </div>
  );
}

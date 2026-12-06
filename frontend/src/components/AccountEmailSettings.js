import Link from "next/link";

export default function AccountEmailSettings({ email, verified }) {
  return (
    <section aria-labelledby="account-email-heading" className="panel min-w-0 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="account-email-heading" className="text-lg font-extrabold">
          Email address
        </h2>
        <span className="rounded-full bg-[#edf1fa] px-3 py-1 text-xs font-semibold text-[#52617b]">
          Read-only
        </span>
      </div>

      <div className="mt-4 rounded-xl border border-[#dce3ee] bg-[#f7f9fd] p-4">
        <p className="text-xs font-semibold text-[#68758c]">Current email address</p>
        <p className="mt-1 break-all text-sm font-semibold">
          {email || "Email address unavailable."}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {verified ? (
          <span className="rounded-full bg-green-50 px-3 py-1 text-xs font-bold text-green-800">
            Email verified
          </span>
        ) : (
          <>
            <span className="text-sm font-semibold text-[#52617b]">Email unverified</span>
            <Link href="/verify-email" className="btn-secondary">
              Verify Email
            </Link>
          </>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[#68758c]">Email address changes</p>
        <span className="rounded-full bg-[#fff7dc] px-3 py-1 text-xs font-bold text-[#9f7500]">
          Coming Soon
        </span>
      </div>
    </section>
  );
}

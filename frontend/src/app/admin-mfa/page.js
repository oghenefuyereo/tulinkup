import AdminMfaPanel from "@/components/AdminMfaPanel";

export const metadata = {
  title: "Administrator verification | TuLinkUp",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function AdministratorVerificationPage() {
  return <main className="page-wrap max-w-2xl py-12"><AdminMfaPanel /></main>;
}

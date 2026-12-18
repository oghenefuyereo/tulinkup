import AuthCard from "@/components/AuthCard";
import AdminMfaPanel from "@/components/AdminMfaPanel";

export const metadata = {
  title: "Administrator verification | TuLinkUp",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function AdministratorVerificationPage() {
  return <AuthCard title="Administrator verification"><AdminMfaPanel /></AuthCard>;
}

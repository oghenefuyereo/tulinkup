import AccountEmailForm from "@/components/AccountEmailForm";
export const metadata = { title: "Forgot password | TuLinkUp", referrer: "no-referrer" };
export default function Page() {
  return <AccountEmailForm mode="forgot-password" />;
}

import AccountEmailForm from "@/components/AccountEmailForm";
export const metadata = { title: "Verify email | TuLinkUp", referrer: "no-referrer" };
export default function Page() {
  return <AccountEmailForm mode="verify-email" />;
}

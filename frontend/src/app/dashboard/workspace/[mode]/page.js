import { notFound } from "next/navigation";
import { isAccountMode, ACCOUNT_MODES } from "@/lib/accountModes.mjs";
import AccountWorkspace from "@/components/AccountWorkspace";

export async function generateMetadata({ params }) {
  const { mode } = await params;
  const entry = ACCOUNT_MODES.find(item => item.id === mode);
  return { title: entry ? entry.label + " workspace" : "Workspace", robots: { index: false, follow: false } };
}

export default async function Page({ params }) {
  const { mode } = await params;
  if (!isAccountMode(mode)) notFound();
  return <AccountWorkspace mode={mode}/>;
}

import CommunityContent from "@/components/community/CommunityContent";

export const metadata = {
  title: "Community | TuLinkUp",
  description:
    "Discover students, alumni, schoolmates and academic program mates."
};

export default async function CommunityPage({ searchParams }) {
  const params = await searchParams;

  const initialView = params?.view === "network"
    ? "network"
    : "discover";

  const initialKind = [
    "requests",
    "sent",
    "followers",
    "following"
  ].includes(params?.kind)
    ? params.kind
    : "requests";

  return (
    <CommunityContent
      initialView={initialView}
      initialKind={initialKind}
    />
  );
}

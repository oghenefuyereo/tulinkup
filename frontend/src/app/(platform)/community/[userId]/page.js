import CommunityProfileContent from "@/components/community/CommunityProfileContent";

export const metadata = {
  title: "Community profile | TuLinkUp"
};

export default async function CommunityProfilePage({ params }) {
  const { userId } = await params;

  return <CommunityProfileContent userId={userId} />;
}

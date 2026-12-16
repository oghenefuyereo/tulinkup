import SavedPostsContent from "@/components/feed/SavedPostsContent";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Saved posts | TuLinkUp",
  description: "Access your privately saved learning content.",
  robots: {
    index: false,
    follow: false
  }
};

export default function SavedPostsPage() {
  return <SavedPostsContent />;
}

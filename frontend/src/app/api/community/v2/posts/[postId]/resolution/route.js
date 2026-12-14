import {
  proxyCommunityEducational
} from "@/lib/communityEducationalProxy";

export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  const { postId } = await params;

  return proxyCommunityEducational(
    request, "PATCH", postId, true
  );
}

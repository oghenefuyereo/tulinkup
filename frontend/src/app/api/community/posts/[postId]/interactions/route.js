import {
  proxyCommunityInteraction
} from "@/lib/communityInteractionProxy";

export const dynamic = "force-dynamic";

export async function GET(request, context) {
  const { postId } = await context.params;

  return proxyCommunityInteraction(
    request, "GET", "interactions", postId
  );
}

import {
  proxyCommunityInteraction
} from "@/lib/communityInteractionProxy";

export const dynamic = "force-dynamic";

export async function PATCH(request, context) {
  const { postId, commentId } = await context.params;

  return proxyCommunityInteraction(
    request, "PATCH", "comments", postId, commentId
  );
}

export async function DELETE(request, context) {
  const { postId, commentId } = await context.params;

  return proxyCommunityInteraction(
    request, "DELETE", "comments", postId, commentId
  );
}

import {
  proxyCommunityInteraction
} from "@/lib/communityInteractionProxy";

export const dynamic = "force-dynamic";

export async function PUT(request, context) {
  const { postId } = await context.params;

  return proxyCommunityInteraction(
    request, "PUT", "reaction", postId
  );
}

export async function DELETE(request, context) {
  const { postId } = await context.params;

  return proxyCommunityInteraction(
    request, "DELETE", "reaction", postId
  );
}

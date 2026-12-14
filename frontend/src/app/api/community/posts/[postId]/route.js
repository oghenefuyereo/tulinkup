import {
  proxyCommunityPosts
} from "@/lib/communityPostProxy";

export const dynamic = "force-dynamic";

export async function PATCH(request, { params }) {
  const { postId } = await params;

  return proxyCommunityPosts(
    request, "PATCH", postId
  );
}

export async function DELETE(request, { params }) {
  const { postId } = await params;

  return proxyCommunityPosts(
    request, "DELETE", postId
  );
}

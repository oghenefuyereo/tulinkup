import {
  proxyCommunitySavedPosts
} from "@/lib/communitySavedPostProxy";

export const dynamic = "force-dynamic";

export async function PUT(request, context) {
  const { postId } = await context.params;

  return proxyCommunitySavedPosts(
    request,
    "set",
    postId
  );
}

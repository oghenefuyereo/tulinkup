import {
  proxyCommunitySavedPosts
} from "@/lib/communitySavedPostProxy";

export const dynamic = "force-dynamic";

export async function GET(request, context) {
  const { postId } = await context.params;

  return proxyCommunitySavedPosts(
    request,
    "status",
    postId
  );
}

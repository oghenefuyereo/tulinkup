import {
  proxyCommunitySavedPosts
} from "@/lib/communitySavedPostProxy";

export const dynamic = "force-dynamic";

export async function GET(request) {
  return proxyCommunitySavedPosts(
    request,
    "list"
  );
}

import {
  proxyCommunitySavedPosts
} from "@/lib/communitySavedPostProxy";

export const dynamic = "force-dynamic";

export async function POST(request) {
  return proxyCommunitySavedPosts(
    request,
    "batch"
  );
}

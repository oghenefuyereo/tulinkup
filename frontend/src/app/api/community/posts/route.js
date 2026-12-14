import {
  proxyCommunityPosts
} from "@/lib/communityPostProxy";

export const dynamic = "force-dynamic";

export async function GET(request) {
  return proxyCommunityPosts(request, "GET");
}

export async function POST(request) {
  return proxyCommunityPosts(request, "POST");
}

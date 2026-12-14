import {
  proxyCommunityEducational
} from "@/lib/communityEducationalProxy";

export const dynamic = "force-dynamic";

export async function GET(request) {
  return proxyCommunityEducational(request, "GET");
}

export async function POST(request) {
  return proxyCommunityEducational(request, "POST");
}

import {
  proxyCommunityVideo
} from "@/lib/communityVideoProxy";

export async function GET(request, { params }) {
  const { path } = await params;

  return proxyCommunityVideo(
    request,
    "GET",
    path
  );
}

export async function POST(request, { params }) {
  const { path } = await params;

  return proxyCommunityVideo(
    request,
    "POST",
    path
  );
}

export async function PATCH(request, { params }) {
  const { path } = await params;

  return proxyCommunityVideo(
    request,
    "PATCH",
    path
  );
}

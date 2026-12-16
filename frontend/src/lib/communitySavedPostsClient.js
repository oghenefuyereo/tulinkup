const BASE = "/api/community/saved-posts";

export const SAVED_POSTS_ENABLED =
  process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_COMMUNITY_SAVED_POSTS_ENABLED === "true";

export const SAVED_POSTS_CHANGED =
  "tulinkup:saved-posts-changed";

const POST_TYPES = new Set([
  "text",
  "question",
  "resource",
  "video"
]);

export function validSavedPostId(value) {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

async function request(path = "", options = {}) {
  if (!SAVED_POSTS_ENABLED) {
    throw new Error("Saved posts unavailable.");
  }

  const response = await fetch(`${BASE}${path}`, {
    ...options,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: {
      Accept: "application/json",
      ...(options.body !== undefined
        ? { "Content-Type": "application/json" }
        : {})
    }
  });

  const data = await response.json().catch(() => null);

  if (
    !response.ok ||
    data?.success !== true ||
    data?.enabled !== true
  ) {
    const error = new Error(
      response.status === 429
        ? "Too many requests. Please try again shortly."
        : response.status === 404
          ? "This post is unavailable."
          : "Unable to access saved posts."
    );

    error.status = response.status;

    throw error;
  }

  return data;
}

export async function getSavedPostStatuses(
  postIds,
  { signal } = {}
) {
  if (
    !Array.isArray(postIds) ||
    !postIds.every(validSavedPostId)
  ) {
    throw new TypeError("Invalid post identifiers.");
  }

  const ids = [...new Set(postIds)];

  if (ids.length === 0) return {};

  if (ids.length > 50) {
    throw new TypeError(
      "A bookmark status batch cannot exceed 50 posts."
    );
  }

  const data = await request("/batch-status", {
    method: "POST",
    signal,
    body: JSON.stringify({ postIds: ids })
  });

  if (
    !data.statuses ||
    typeof data.statuses !== "object" ||
    Array.isArray(data.statuses)
  ) {
    throw new Error("Invalid bookmark status response.");
  }

  const requested = new Set(ids);
  const statuses = {};

  for (const [id, saved] of Object.entries(
    data.statuses
  )) {
    if (
      !requested.has(id) ||
      typeof saved !== "boolean"
    ) {
      throw new Error("Invalid bookmark status response.");
    }

    statuses[id] = saved;
  }

  return statuses;
}

export async function setSavedPost(
  postId,
  saved,
  { signal } = {}
) {
  if (
    !validSavedPostId(postId) ||
    typeof saved !== "boolean"
  ) {
    throw new TypeError("Invalid bookmark request.");
  }

  const data = await request(`/${postId}`, {
    method: "PUT",
    signal,
    body: JSON.stringify({ saved })
  });

  if (
    data.postId !== postId ||
    data.saved !== saved
  ) {
    throw new Error("Invalid bookmark response.");
  }

  return {
    postId,
    saved: data.saved
  };
}

export async function listSavedPosts({
  postType = null,
  cursor = null,
  limit = 20,
  signal
} = {}) {
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 20 ||
    (postType !== null && !POST_TYPES.has(postType))
  ) {
    throw new TypeError("Invalid saved posts filter.");
  }

  const params = new URLSearchParams({
    limit: String(limit)
  });

  if (postType !== null) {
    params.set("postType", postType);
  }

  if (cursor !== null) {
    if (
      !validSavedPostId(cursor?.postId) ||
      typeof cursor.savedAt !== "string" ||
      !Number.isFinite(Date.parse(cursor.savedAt))
    ) {
      throw new TypeError("Invalid saved posts cursor.");
    }

    params.set("beforeId", cursor.postId);
    params.set("beforeSavedAt", cursor.savedAt);
  }

  const data = await request(`?${params}`, {
    method: "GET",
    signal
  });

  if (
    !Array.isArray(data.posts) ||
    typeof data.hasMore !== "boolean"
  ) {
    throw new Error("Invalid saved posts collection.");
  }

  return {
    posts: data.posts,
    hasMore: data.hasMore,
    nextCursor: data.nextCursor
  };
}

export function notifySavedPostChanged(
  viewerId,
  postId,
  saved
) {
  if (
    !validSavedPostId(viewerId) ||
    !validSavedPostId(postId) ||
    typeof saved !== "boolean"
  ) {
    return;
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(SAVED_POSTS_CHANGED, {
        detail: {
          viewerId,
          postId,
          saved
        }
      })
    );
  }
}

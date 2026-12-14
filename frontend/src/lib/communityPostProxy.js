import { cookies } from "next/headers";
import { NextResponse } from "next/server";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const VISIBILITIES = new Set([
  "community",
  "followers",
  "only_me"
]);

const QUERY_KEYS = new Set([
  "limit",
  "beforeCreatedAt",
  "beforeId",
  "authorId"
]);

const MAX_BODY = 32768;

function validId(value) {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

function validTimestamp(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function respond(body, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(status === 429
        ? { "Retry-After": "60" }
        : {})
    }
  });
}

function failure(status, message) {
  return respond({
    success: false,
    message
  }, status);
}

async function readBody(request) {
  if (!request.body) {
    throw new TypeError("Missing body.");
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", {
    fatal: true
  });

  let length = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      length += value.byteLength;

      if (length > MAX_BODY) {
        await reader.cancel();
        throw new TypeError("Request too large.");
      }

      text += decoder.decode(value, {
        stream: true
      });
    }

    text += decoder.decode();

    return JSON.parse(text);
  } finally {
    reader.releaseLock();
  }
}

function validatePost(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(
      key => !["content", "visibility"].includes(key)
    ) ||
    typeof body.content !== "string" ||
    !body.content.trim() ||
    Array.from(body.content).length > 5000 ||
    body.content.includes("\u0000") ||
    !VISIBILITIES.has(body.visibility)
  ) {
    throw new TypeError("Invalid post.");
  }

  return {
    content: body.content.trim(),
    visibility: body.visibility
  };
}

function validateQuery(params) {
  const seen = new Set();

  for (const [key] of params) {
    if (!QUERY_KEYS.has(key) || seen.has(key)) {
      throw new TypeError("Invalid parameters.");
    }

    seen.add(key);
  }

  if (
    params.has("limit") &&
    !/^(?:[1-9]|1[0-9]|20)$/.test(
      params.get("limit")
    )
  ) {
    throw new TypeError("Invalid page size.");
  }

  for (const key of ["beforeId", "authorId"]) {
    if (
      params.has(key) &&
      !validId(params.get(key))
    ) {
      throw new TypeError("Invalid identifier.");
    }
  }

  if (
    params.has("beforeCreatedAt") !==
    params.has("beforeId")
  ) {
    throw new TypeError("Incomplete cursor.");
  }

  if (
    params.has("beforeCreatedAt") &&
    !validTimestamp(params.get("beforeCreatedAt"))
  ) {
    throw new TypeError("Invalid cursor.");
  }

  return params.toString();
}

function mapPost(post) {
  if (
    !post ||
    !validId(post.postId) ||
    !validId(post.authorId) ||
    typeof post.authorName !== "string" ||
    post.postType !== "text" ||
    typeof post.content !== "string" ||
    Array.from(post.content).length > 5000 ||
    !VISIBILITIES.has(post.visibility) ||
    !validTimestamp(post.createdAt) ||
    (
      post.editedAt !== null &&
      !validTimestamp(post.editedAt)
    ) ||
    typeof post.isOwner !== "boolean"
  ) {
    throw new Error("Invalid post response.");
  }

  return {
    postId: post.postId,
    authorId: post.authorId,
    authorName: post.authorName,
    postType: "text",
    content: post.content,
    visibility: post.visibility,
    createdAt: post.createdAt,
    editedAt: post.editedAt,
    isOwner: post.isOwner
  };
}

function mapResponse(data, method, postId) {
  if (data?.success !== true) {
    throw new Error("Invalid API response.");
  }

  if (method === "GET") {
    if (
      !Array.isArray(data.posts) ||
      data.posts.length > 20 ||
      typeof data.hasMore !== "boolean"
    ) {
      throw new Error("Invalid feed.");
    }

    const posts = data.posts.map(mapPost);

    if (
      new Set(posts.map(post => post.postId)).size
        !== posts.length
    ) {
      throw new Error("Duplicate posts.");
    }

    let nextCursor = null;

    if (data.hasMore) {
      const last = posts[posts.length - 1];

      if (
        !last ||
        data.nextCursor?.postId !== last.postId ||
        data.nextCursor?.createdAt !== last.createdAt
      ) {
        throw new Error("Invalid cursor.");
      }

      nextCursor = {
        postId: last.postId,
        createdAt: last.createdAt
      };
    }

    return {
      success: true,
      posts,
      hasMore: data.hasMore,
      nextCursor
    };
  }

  if (
    !validId(data.postId) ||
    (postId && data.postId !== postId)
  ) {
    throw new Error("Invalid post identifier.");
  }

  if (method === "DELETE") {
    if (data.deleted !== true) {
      throw new Error("Invalid deletion response.");
    }

    return {
      success: true,
      postId: data.postId,
      deleted: true
    };
  }

  const dateKey =
    method === "POST" ? "createdAt" : "editedAt";

  if (
    !VISIBILITIES.has(data.visibility) ||
    !validTimestamp(data[dateKey])
  ) {
    throw new Error("Invalid mutation response.");
  }

  return {
    success: true,
    postId: data.postId,
    visibility: data.visibility,
    [dateKey]: data[dateKey]
  };
}

async function hasUnexpectedBody(request) {
  if (request.body === null) {
    return false;
  }

  const reader = request.body.getReader();

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) return false;

      if (value && value.byteLength > 0) {
        await reader.cancel();
        return true;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function proxyCommunityPosts(
  request,
  method,
  postId = null
) {
  if (
    process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED
      !== "true"
  ) {
    return failure(404, "Community posts unavailable.");
  }

  const cookieStore = await cookies();
  const token = cookieStore.get("tulinkup_token")?.value;

  if (!token) {
    return failure(401, "Authentication required.");
  }

  const url = new URL(request.url);

  if (
    ["PATCH", "DELETE"].includes(method) &&
    !validId(postId)
  ) {
    return failure(400, "Invalid post identifier.");
  }

  let query = "";
  let body;

  try {
    if (method === "GET") {
      query = validateQuery(url.searchParams);
    } else {
      if (
        request.headers.get("origin") !== url.origin ||
        url.searchParams.size > 0
      ) {
        return failure(403, "Request not permitted.");
      }

      if (method === "POST" || method === "PATCH") {
        const contentType =
          request.headers.get("content-type") || "";

        if (
          contentType.split(";")[0].trim().toLowerCase()
            !== "application/json"
        ) {
          return failure(415, "JSON body required.");
        }

        body = JSON.stringify(
          validatePost(await readBody(request))
        );
      } else if (await hasUnexpectedBody(request)) {
        return failure(400, "Unexpected request body.");
      }
    }
  } catch {
    return failure(400, "Invalid post request.");
  }

  try {
    const endpoint =
      `${API_URL.replace(/\/+$/, "")}/api/community/posts` +
      (postId ? `/${postId}` : "") +
      (query ? `?${query}` : "");

    const upstream = await fetch(endpoint, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body
          ? { "Content-Type": "application/json" }
          : {})
      },
      ...(body ? { body } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000)
    });

    if (!upstream.ok) {
      const allowed = [400, 401, 403, 404, 429, 503];

      const status = allowed.includes(upstream.status)
        ? upstream.status
        : 503;

      const messages = {
        400: "Invalid post request.",
        401: "Please sign in again.",
        403: "Community access denied.",
        404: "Community post unavailable.",
        429: "Too many requests. Try again shortly.",
        503: "Community posts temporarily unavailable."
      };

      return failure(status, messages[status]);
    }

    const data = await upstream.json();

    return respond(
      mapResponse(data, method, postId),
      method === "POST" ? 201 : 200
    );
  } catch {
    return failure(
      503,
      "Community posts temporarily unavailable."
    );
  }
}

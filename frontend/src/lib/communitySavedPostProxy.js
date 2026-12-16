import { NextResponse } from "next/server";
import { cookies } from "next/headers";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const POST_TYPES = new Set([
  "text",
  "question",
  "resource",
  "video"
]);

const MAX_BODY = 16384;
const MAX_RESPONSE = 1048576;

export function savedPostsEnabled() {
  return (
    process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED === "true" &&
    process.env.NEXT_PUBLIC_COMMUNITY_SAVED_POSTS_ENABLED === "true"
  );
}

function reply(body, status = 200) {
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

function fail(status, message) {
  return reply({
    success: false,
    message
  }, status);
}

function requireValid(condition) {
  if (!condition) {
    throw new TypeError("Invalid saved posts request.");
  }
}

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

function validObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

async function readBody(
  request,
  maximum = MAX_BODY,
  timeoutMs = 10000
) {
  if (!request.body) return "";

  const reader = request.body.getReader();

  const decoder = new TextDecoder("utf-8", {
    fatal: true
  });

  let length = 0;
  let content = "";
  let timer;

  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Body read timed out."));
    }, timeoutMs);
  });

  try {
    while (true) {
      const { done, value } = await Promise.race([
        reader.read(),
        timeout
      ]);

      if (done) break;

      length += value.byteLength;

      requireValid(length <= maximum);

      content += decoder.decode(value, {
        stream: true
      });
    }

    return content + decoder.decode();
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export function validateSavedQuery(params, operation) {
  if (operation !== "list") {
    requireValid(params.size === 0);
    return "";
  }

  const allowed = [
    "limit",
    "beforeSavedAt",
    "beforeId",
    "postType"
  ];

  for (const key of params.keys()) {
    requireValid(
      allowed.includes(key) &&
      params.getAll(key).length === 1
    );
  }

  const limit = params.get("limit");
  const type = params.get("postType");
  const beforeDate = params.get("beforeSavedAt");
  const beforeId = params.get("beforeId");

  requireValid(
    limit === null ||
    /^(?:[1-9]|1[0-9]|20)$/.test(limit)
  );

  requireValid(
    type === null || POST_TYPES.has(type)
  );

  requireValid(
    (beforeDate === null) === (beforeId === null)
  );

  if (beforeId !== null) {
    requireValid(
      validId(beforeId) &&
      validTimestamp(beforeDate)
    );
  }

  const query = params.toString();

  return query ? `?${query}` : "";
}

export function validateSavedBody(body, operation) {
  requireValid(validObject(body));

  if (operation === "set") {
    requireValid(
      Object.keys(body).length === 1 &&
      typeof body.saved === "boolean"
    );

    return {
      saved: body.saved
    };
  }

  requireValid(operation === "batch");

  requireValid(
    Object.keys(body).length === 1 &&
    Array.isArray(body.postIds) &&
    body.postIds.length >= 1 &&
    body.postIds.length <= 50 &&
    body.postIds.every(validId)
  );

  return {
    postIds: [...new Set(body.postIds)]
  };
}


function requireResponse(condition) {
  if (!condition) {
    throw new Error("Invalid saved posts response.");
  }
}

function responseId(value) {
  requireResponse(validId(value));
  return value;
}

function responseDate(value, nullable = false) {
  if (nullable && value === null) return null;

  requireResponse(validTimestamp(value));
  return value;
}

function responseText(value, nullable = false) {
  if (nullable && value === null) return null;

  requireResponse(typeof value === "string");
  return value;
}

function mapSavedPost(post) {
  requireResponse(
    validObject(post) &&
    POST_TYPES.has(post.postType) &&
    ["community", "followers", "only_me"]
      .includes(post.visibility) &&
    post.saved === true &&
    typeof post.isOwner === "boolean"
  );

  const result = {
    postId: responseId(post.postId),
    authorId: responseId(post.authorId),
    authorName: responseText(post.authorName),
    postType: post.postType,
    content: responseText(post.content),
    visibility: post.visibility,
    createdAt: responseDate(post.createdAt),
    editedAt: responseDate(post.editedAt, true),
    savedAt: responseDate(post.savedAt),
    saved: true,
    isOwner: post.isOwner
  };

  if (["question", "resource"].includes(post.postType)) {
    result.title = responseText(post.title, true);
    result.subject = responseText(post.subject, true);
  }

  if (post.postType === "question") {
    requireResponse(
      ["open", "resolved"].includes(post.questionStatus)
    );

    result.questionStatus = post.questionStatus;

    result.resolvedAt = responseDate(
      post.resolvedAt, true
    );

    result.acceptedAnswerId =
      post.acceptedAnswerId === null
        ? null
        : responseId(post.acceptedAnswerId);
  }

  if (post.postType === "resource") {
    const resourceUrl = responseText(
      post.resourceUrl, true
    );

    if (resourceUrl !== null) {
      const url = new URL(resourceUrl);

      requireResponse(
        ["http:", "https:"].includes(url.protocol) &&
        !url.username &&
        !url.password
      );
    }

    result.resourceUrl = resourceUrl;
  }

  if (post.postType === "video") {
    const video = post.video;

    requireResponse(
      validObject(video) &&
      typeof video.videoId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(video.videoId) &&
      typeof video.durationSeconds === "number" &&
      Number.isFinite(video.durationSeconds) &&
      video.durationSeconds > 0 &&
      video.durationSeconds <= 180 &&
      Number.isSafeInteger(video.width) &&
      video.width > 0 &&
      Number.isSafeInteger(video.height) &&
      video.height > 0
    );

    result.video = {
      videoId: video.videoId,
      durationSeconds: video.durationSeconds,
      width: video.width,
      height: video.height
    };
  }

  return result;
}

export function mapSavedResponse(
  data,
  operation,
  {
    postId = null,
    params = new URLSearchParams(),
    input = null
  } = {}
) {
  requireResponse(
    validObject(data) &&
    data.success === true &&
    data.enabled === true
  );

  const base = {
    success: true,
    enabled: true
  };

  if (operation === "set" || operation === "status") {
    requireResponse(
      validId(postId) &&
      data.postId === postId &&
      typeof data.saved === "boolean"
    );

    if (operation === "set") {
      requireResponse(data.saved === input?.saved);
    }

    return {
      ...base,
      postId,
      saved: data.saved
    };
  }

  if (operation === "batch") {
    requireResponse(
      validObject(data.statuses) &&
      Array.isArray(input?.postIds)
    );

    const requested = new Set(input.postIds);
    const statuses = {};

    for (const [id, saved] of Object.entries(
      data.statuses
    )) {
      requireResponse(
        validId(id) &&
        requested.has(id) &&
        typeof saved === "boolean"
      );

      statuses[id] = saved;
    }

    return {
      ...base,
      statuses
    };
  }

  requireResponse(operation === "list");

  const limit = Number(params.get("limit") || "20");
  const type = params.get("postType");

  requireResponse(
    Array.isArray(data.posts) &&
    data.posts.length <= limit &&
    typeof data.hasMore === "boolean"
  );

  const posts = data.posts.map(mapSavedPost);
  const seen = new Set();

  for (const post of posts) {
    requireResponse(
      !seen.has(post.postId) &&
      (type === null || post.postType === type)
    );

    seen.add(post.postId);
  }

  let nextCursor = null;

  if (data.hasMore) {
    const last = posts[posts.length - 1];

    requireResponse(
      posts.length === limit &&
      last &&
      validObject(data.nextCursor) &&
      data.nextCursor.postId === last.postId &&
      data.nextCursor.savedAt === last.savedAt
    );

    nextCursor = {
      postId: last.postId,
      savedAt: last.savedAt
    };
  } else {
    requireResponse(data.nextCursor === null);
  }

  return {
    ...base,
    posts,
    hasMore: data.hasMore,
    nextCursor
  };
}


export async function proxyCommunitySavedPosts(
  request,
  operation,
  postId = null
) {
  if (!savedPostsEnabled()) {
    return fail(404, "Saved posts unavailable.");
  }

  const cookieStore = await cookies();
  const token = cookieStore.get("tulinkup_token")?.value;

  if (!token) {
    return fail(401, "Authentication required.");
  }

  let input = null;
  let endpoint;
  let method;
  let params;

  try {
    const url = new URL(request.url);
    params = url.searchParams;

    const operations = {
      list: "GET",
      status: "GET",
      set: "PUT",
      batch: "POST"
    };

    requireValid(
      Object.hasOwn(operations, operation)
    );

    method = operations[operation];

    requireValid(request.method === method);

    if (["status", "set"].includes(operation)) {
      requireValid(validId(postId));
    } else {
      requireValid(postId === null);
    }

    const query = validateSavedQuery(
      params,
      operation
    );

    endpoint = "/api/community/saved-posts";

    if (operation === "status") {
      endpoint += `/${postId}/status`;
    } else if (operation === "set") {
      endpoint += `/${postId}`;
    } else if (operation === "batch") {
      endpoint += "/batch-status";
    }

    endpoint += query;

    if (method !== "GET") {
      requireValid(
        request.headers.get("origin") === url.origin
      );

      const contentType =
        request.headers.get("content-type") || "";

      requireValid(
        contentType.split(";")[0].trim().toLowerCase()
          === "application/json"
      );

      input = validateSavedBody(
        JSON.parse(await readBody(request)),
        operation
      );
    } else {
      requireValid(
        (await readBody(request)).length === 0
      );
    }
  } catch {
    return fail(400, "Invalid saved posts request.");
  }

  try {
    const upstream = await fetch(
      `${API_URL.replace(/\/+$/, "")}${endpoint}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(input !== null
            ? { "Content-Type": "application/json" }
            : {})
        },
        ...(input !== null
          ? { body: JSON.stringify(input) }
          : {}),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!upstream.ok) {
      const messages = {
        400: "Invalid saved posts request.",
        401: "Please sign in again.",
        403: "Community access denied.",
        404: "Post unavailable.",
        415: "JSON content required.",
        429: "Too many requests. Try again shortly.",
        503: "Saved posts temporarily unavailable."
      };

      const status = Object.hasOwn(
        messages,
        upstream.status
      ) ? upstream.status : 503;

      if (upstream.body) {
        void upstream.body.cancel().catch(() => {});
      }

      return fail(status, messages[status]);
    }

    requireResponse(upstream.status === 200);

    const contentType =
      upstream.headers.get("content-type") || "";

    requireResponse(
      contentType.split(";")[0].trim().toLowerCase()
        === "application/json"
    );

    const data = JSON.parse(
      await readBody(upstream, MAX_RESPONSE)
    );

    const result = mapSavedResponse(
      data,
      operation,
      {
        postId,
        params,
        input
      }
    );

    return reply(result);
  } catch {
    return fail(
      503,
      "Saved posts temporarily unavailable."
    );
  }
}

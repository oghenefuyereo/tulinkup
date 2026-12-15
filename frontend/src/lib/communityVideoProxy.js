import { cookies } from "next/headers";
import { NextResponse } from "next/server";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const VISIBILITIES = new Set([
  "community",
  "followers",
  "only_me"
]);

const STATUSES = new Set([
  "reserved",
  "uploading",
  "processing",
  "ready",
  "failed",
  "expired",
  "deleted"
]);

function requireValid(condition) {
  if (!condition) {
    throw new Error("Invalid video request.");
  }
}

function validId(value) {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

function validVideoId(value) {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(value)
  );
}

function validTimestamp(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
      .test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function respond(body, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function failure(status, message) {
  return respond({
    success: false,
    message
  }, status);
}

async function readBody(
  request,
  maximum = 32768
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
    timer = setTimeout(
      () => reject(new Error("Body read timed out.")),
      10000
    );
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

function matchRoute(method, path) {
  if (!Array.isArray(path)) return null;

  if (
    method === "POST" &&
    path.length === 1 &&
    path[0] === "uploads"
  ) {
    return { kind: "upload", path: "/uploads" };
  }

  if (
    method === "GET" &&
    path.length === 1 &&
    path[0] === "posts"
  ) {
    return { kind: "feed", path: "/posts" };
  }

  if (
    path.length === 2 &&
    validVideoId(path[0])
  ) {
    if (method === "GET" && path[1] === "status") {
      return {
        kind: "status",
        videoId: path[0],
        path: `/${path[0]}/status`
      };
    }

    if (method === "POST" && path[1] === "publish") {
      return {
        kind: "publish",
        videoId: path[0],
        path: `/${path[0]}/publish`
      };
    }
  }

  if (
    path[0] === "posts" &&
    validId(path[1])
  ) {
    if (method === "PATCH" && path.length === 2) {
      return {
        kind: "update",
        postId: path[1],
        path: `/posts/${path[1]}`
      };
    }

    if (
      method === "GET" &&
      path.length === 3 &&
      path[2] === "playback"
    ) {
      return {
        kind: "playback",
        postId: path[1],
        path: `/posts/${path[1]}/playback`
      };
    }
  }

  return null;
}

function validateQuery(params) {
  const allowed = new Set([
    "limit",
    "beforeCreatedAt",
    "beforeId",
    "authorId"
  ]);

  for (const key of params.keys()) {
    requireValid(
      allowed.has(key) &&
      params.getAll(key).length === 1
    );
  }

  if (params.has("limit")) {
    requireValid(
      /^(?:[1-9]|1[0-9]|20)$/.test(
        params.get("limit")
      )
    );
  }

  requireValid(
    params.has("beforeCreatedAt") ===
    params.has("beforeId")
  );

  if (params.has("beforeId")) {
    requireValid(
      validId(params.get("beforeId")) &&
      validTimestamp(params.get("beforeCreatedAt"))
    );
  }

  if (params.has("authorId")) {
    requireValid(validId(params.get("authorId")));
  }

  return params.toString();
}

function validateInput(input, kind) {
  requireValid(
    input &&
    typeof input === "object" &&
    !Array.isArray(input)
  );

  if (kind === "upload") {
    requireValid(
      Object.keys(input).length === 1 &&
      Number.isSafeInteger(input.originalSizeBytes) &&
      input.originalSizeBytes >= 1 &&
      input.originalSizeBytes <= 104857600
    );

    return {
      originalSizeBytes: input.originalSizeBytes
    };
  }

  requireValid(
    Object.keys(input).length === 2 &&
    typeof input.content === "string" &&
    Boolean(input.content.trim()) &&
    Array.from(input.content.trim()).length <= 5000 &&
    !input.content.includes("\u0000") &&
    VISIBILITIES.has(input.visibility)
  );

  return {
    content: input.content.trim(),
    visibility: input.visibility
  };
}

function safeProviderUrl(value, kind) {
  requireValid(typeof value === "string");

  const url = new URL(value);

  requireValid(
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    !url.hash
  );

  if (kind === "upload") {
    requireValid(
      url.hostname.endsWith(".mux.com") ||
      url.hostname === "storage.googleapis.com" ||
      url.hostname.endsWith(".storage.googleapis.com")
    );
  } else {
    requireValid(
      url.hostname === (
        kind === "playback"
          ? "stream.mux.com"
          : "image.mux.com"
      ) &&
      url.searchParams.size === 1 &&
      Boolean(url.searchParams.get("token"))
    );
  }

  return value;
}

function mapVideo(video) {
  requireValid(
    video &&
    validVideoId(video.videoId) &&
    Number.isFinite(video.durationSeconds) &&
    video.durationSeconds > 0 &&
    video.durationSeconds <= 180 &&
    Number.isInteger(video.width) &&
    Number.isInteger(video.height) &&
    Math.min(video.width, video.height) > 0 &&
    Math.min(video.width, video.height) <= 720 &&
    Math.max(video.width, video.height) <= 1280
  );

  return {
    videoId: video.videoId,
    durationSeconds: video.durationSeconds,
    width: video.width,
    height: video.height
  };
}

function mapPost(post) {
  requireValid(
    post &&
    validId(post.postId) &&
    validId(post.authorId) &&
    typeof post.authorName === "string" &&
    post.postType === "video" &&
    typeof post.content === "string" &&
    Array.from(post.content).length <= 5000 &&
    VISIBILITIES.has(post.visibility) &&
    validTimestamp(post.createdAt) &&
    (
      post.editedAt === null ||
      validTimestamp(post.editedAt)
    ) &&
    typeof post.isOwner === "boolean"
  );

  return {
    postId: post.postId,
    authorId: post.authorId,
    authorName: post.authorName,
    postType: "video",
    content: post.content,
    visibility: post.visibility,
    createdAt: post.createdAt,
    editedAt: post.editedAt,
    isOwner: post.isOwner,
    video: mapVideo(post.video)
  };
}

function mapResponse(data, route) {
  requireValid(data?.success === true);

  switch (route.kind) {
    case "upload":

      requireValid(
        validVideoId(data.videoId) &&
        data.status === "uploading" &&
        validTimestamp(data.expiresAt) &&
        Number.isInteger(data.remainingUploads) &&
        data.remainingUploads >= 0 &&
        data.remainingUploads <= 2
      );

      return {
        success: true,
        videoId: data.videoId,
        status: data.status,
        uploadUrl: safeProviderUrl(
          data.uploadUrl, "upload"
        ),
        expiresAt: data.expiresAt,
        remainingUploads: data.remainingUploads
      };

    case "status":

      requireValid(
        data.videoId === route.videoId &&
        STATUSES.has(data.status) &&
        (
          data.postId === null ||
          validId(data.postId)
        ) &&
        (
          data.durationSeconds === null ||
          Number.isFinite(data.durationSeconds)
        ) &&
        (
          data.width === null ||
          Number.isInteger(data.width)
        ) &&
        (
          data.height === null ||
          Number.isInteger(data.height)
        ) &&
        (
          data.failureCode === null ||
          (
            typeof data.failureCode === "string" &&
            /^[a-z0-9_]{1,100}$/.test(data.failureCode)
          )
        ) &&
        validTimestamp(data.createdAt) &&
        validTimestamp(data.expiresAt) &&
        (
          data.readyAt === null ||
          validTimestamp(data.readyAt)
        )
      );

      if (data.status === "ready") {
        mapVideo(data);
      }

      return {
        success: true,
        videoId: data.videoId,
        status: data.status,
        postId: data.postId,
        durationSeconds: data.durationSeconds,
        width: data.width,
        height: data.height,
        failureCode: data.failureCode,
        createdAt: data.createdAt,
        expiresAt: data.expiresAt,
        readyAt: data.readyAt
      };

    case "publish":

      requireValid(
        validId(data.postId) &&
        data.videoId === route.videoId &&
        data.postType === "video" &&
        VISIBILITIES.has(data.visibility) &&
        validTimestamp(data.createdAt)
      );

      return {
        success: true,
        postId: data.postId,
        videoId: data.videoId,
        postType: "video",
        visibility: data.visibility,
        createdAt: data.createdAt
      };

    case "update":

      requireValid(
        data.postId === route.postId &&
        validTimestamp(data.editedAt) &&
        VISIBILITIES.has(data.visibility)
      );

      return {
        success: true,
        postId: data.postId,
        editedAt: data.editedAt,
        visibility: data.visibility
      };

    case "playback":

      requireValid(
        data.postId === route.postId &&
        validVideoId(data.videoId) &&
        validTimestamp(data.expiresAt)
      );

      return {
        success: true,
        postId: data.postId,
        videoId: data.videoId,

        playbackUrl: safeProviderUrl(
          data.playbackUrl, "playback"
        ),

        thumbnailUrl: safeProviderUrl(
          data.thumbnailUrl, "thumbnail"
        ),

        expiresAt: data.expiresAt
      };

    case "feed": {
      requireValid(
        Array.isArray(data.posts) &&
        data.posts.length <= 20 &&
        typeof data.hasMore === "boolean"
      );

      const posts = data.posts.map(mapPost);

      requireValid(
        new Set(posts.map(post => post.postId)).size
          === posts.length
      );

      let nextCursor = null;

      if (data.hasMore) {
        const last = posts[posts.length - 1];

        requireValid(
          last &&
          data.nextCursor?.postId === last.postId &&
          data.nextCursor?.createdAt === last.createdAt
        );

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

    default:
      throw new Error("Invalid response type.");
  }
}

export async function proxyCommunityVideo(
  request,
  method,
  path
) {
  if (
    process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED !== "true" ||
    process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED !== "true" ||
    process.env.NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED !== "true" ||
    process.env.NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED !== "true"
  ) {
    return failure(404, "Videos unavailable.");
  }

  const route = matchRoute(method, path);

  if (!route) {
    return failure(404, "Video endpoint unavailable.");
  }

  const cookieStore = await cookies();

  const token =
    cookieStore.get("tulinkup_token")?.value;

  if (!token) {
    return failure(401, "Authentication required.");
  }

  const url = new URL(request.url);

  let input;
  let query = "";

  try {
    if (route.kind === "feed") {
      query = validateQuery(url.searchParams);

    } else {
      requireValid(url.searchParams.size === 0);
    }

    if (method !== "GET") {
      requireValid(
        request.headers.get("origin") === url.origin
      );

      requireValid(
        (request.headers.get("content-type") || "")
          .split(";")[0].trim().toLowerCase()
          === "application/json"
      );

      input = validateInput(
        JSON.parse(await readBody(request)),
        route.kind
      );
    }

  } catch {
    return failure(400, "Invalid video request.");
  }

  try {
    const endpoint =
      `${API_URL.replace(/\/+$/, "")}` +
      `/api/community/videos${route.path}` +
      (query ? `?${query}` : "");

    const upstream = await fetch(endpoint, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(input
          ? { "Content-Type": "application/json" }
          : {})
      },
      ...(input
        ? { body: JSON.stringify(input) }
        : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(25000)
    });

    if (!upstream.ok) {
      const messages = {
        400: "Invalid video request.",
        401: "Please sign in again.",
        403: "Community access denied.",
        404: "Video unavailable.",
        429: "Video upload or request limit reached.",
        503: "Video service temporarily unavailable."
      };

      const status = Object.hasOwn(
        messages, upstream.status
      )
        ? upstream.status
        : 503;

      return failure(status, messages[status]);
    }

    const expectedStatus =
      method === "POST" ? 201 : 200;

    requireValid(upstream.status === expectedStatus);

    const data = JSON.parse(
      await readBody(upstream, 1048576)
    );

    return respond(
      mapResponse(data, route),
      expectedStatus
    );

  } catch {
    return failure(
      503,
      "Video service temporarily unavailable."
    );
  }
}

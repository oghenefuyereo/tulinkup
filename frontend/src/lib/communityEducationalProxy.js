import { cookies } from "next/headers";
import { NextResponse } from "next/server";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const MAX_BODY = 32768;

const VISIBILITIES = new Set([
  "community", "followers", "only_me"
]);

const POST_TYPES = new Set([
  "text", "question", "resource"
]);

const QUERY_KEYS = new Set([
  "limit", "beforeCreatedAt", "beforeId",
  "authorId", "postType"
]);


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

      if (length > maximum) {
        throw new TypeError("Request too large.");
      }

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

function validateResourceUrl(value) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    /[\s\u0000-\u001f\u007f\\]/u.test(value) ||
    !/^https:\/\/[A-Za-z0-9.-]+(?:[/?#].*)?$/.test(value)
  ) {
    throw new TypeError("Invalid HTTPS resource URL.");
  }

  let url;

  try {
    url = new URL(value);
  } catch {
    throw new TypeError("Invalid resource URL.");
  }

  const hostname = url.hostname;

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    hostname.length > 253 ||
    !hostname.includes(".") ||
    !hostname.split(".").every(
      label =>
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
    ) ||
    !/[a-z]/i.test(hostname.split(".").at(-1)) ||
    /\.(localhost|local|internal|test|invalid)$/i.test(hostname)
  ) {
    throw new TypeError("Invalid resource hostname.");
  }

  return value;
}

function educationalField(value, max, name) {
  if (
    typeof value !== "string" ||
    Array.from(value).length > max ||
    value.includes("\u0000") ||
    !value.trim()
  ) {
    throw new TypeError(`Invalid ${name}.`);
  }

  return value.trim();
}

function validateEducationalPost(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      key => ![
        "postType",
        "content",
        "visibility",
        "title",
        "subject",
        "resourceUrl"
      ].includes(key)
    )
  ) {
    throw new TypeError("Invalid educational post.");
  }

  const postType = input.postType ?? "text";

  if (!POST_TYPES.has(postType)) {
    throw new TypeError("Invalid post type.");
  }

  const post = validatePost({
    content: input.content,
    visibility: input.visibility
  });

  if (postType === "text") {
    if (
      input.title != null ||
      input.subject != null ||
      input.resourceUrl != null
    ) {
      throw new TypeError("Unexpected educational fields.");
    }

    return {
      ...post,
      postType,
      title: null,
      subject: null,
      resourceUrl: null
    };
  }

  const title = educationalField(
    input.title, 200, "title"
  );

  const subject = educationalField(
    input.subject, 100, "subject"
  );

  if (
    postType === "question" &&
    input.resourceUrl != null
  ) {
    throw new TypeError("Unexpected resource URL.");
  }

  return {
    ...post,
    postType,
    title,
    subject,
    resourceUrl: postType === "resource"
      ? validateResourceUrl(input.resourceUrl)
      : null
  };
}


function requireValid(condition) {
  if (!condition) {
    throw new TypeError("Invalid educational request.");
  }
}

function requireResponse(condition) {
  if (!condition) {
    throw new Error("Invalid educational response.");
  }
}

function validateResolution(input) {
  requireValid(
    input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Object.keys(input).every(key =>
      ["questionStatus", "acceptedAnswerId"].includes(key)
    ) &&
    ["open", "resolved"].includes(input.questionStatus)
  );

  const acceptedAnswerId =
    input.acceptedAnswerId ?? null;

  requireValid(
    acceptedAnswerId === null ||
    validId(acceptedAnswerId)
  );

  requireValid(
    input.questionStatus !== "open" ||
    acceptedAnswerId === null
  );

  return {
    questionStatus: input.questionStatus,
    acceptedAnswerId
  };
}

function mapResolution(value) {
  requireResponse(
    value &&
    ["open", "resolved"].includes(value.questionStatus) &&
    (
      value.acceptedAnswerId === null ||
      validId(value.acceptedAnswerId)
    ) &&
    (
      value.resolvedAt === null ||
      validTimestamp(value.resolvedAt)
    )
  );

  requireResponse(
    value.questionStatus === "open"
      ? value.acceptedAnswerId === null &&
        value.resolvedAt === null
      : value.resolvedAt !== null
  );

  return {
    questionStatus: value.questionStatus,
    acceptedAnswerId: value.acceptedAnswerId,
    resolvedAt: value.resolvedAt
  };
}

function mapEducationalPost(post) {
  requireResponse(
    post &&
    POST_TYPES.has(post.postType) &&
    typeof post.authorName === "string" &&
    post.authorName.trim().length > 0
  );

  const fields = validateEducationalPost({
    postType: post.postType,
    content: post.content,
    visibility: post.visibility,
    title: post.title,
    subject: post.subject,
    resourceUrl: post.resourceUrl
  });

  const base = mapPost({
    ...post,
    postType: "text"
  });

  let resolution = {
    questionStatus: null,
    acceptedAnswerId: null,
    resolvedAt: null
  };

  if (post.postType === "question") {
    resolution = mapResolution(post);
  } else {
    requireResponse(
      post.questionStatus === null &&
      post.acceptedAnswerId === null &&
      post.resolvedAt === null
    );
  }

  return {
    ...base,
    ...fields,
    ...resolution
  };
}

function mapEducationalResponse(
  data, method, postId, resolution, params, input
) {
  requireResponse(data?.success === true);

  if (resolution) {
    requireResponse(data.postId === postId);

    const result = mapResolution(data);

    requireResponse(
      result.questionStatus === input.questionStatus &&
      (
        result.acceptedAnswerId === null ||
        result.acceptedAnswerId === input.acceptedAnswerId
      )
    );

    return {
      success: true,
      postId,
      ...result
    };
  }

  if (method !== "GET") {
    const result = mapResponse(data, method, postId);

    requireResponse(
      result.visibility === input.visibility
    );

    return result;
  }

  const limit = Number(params.get("limit") || "20");
  const type = params.get("postType");
  const authorId = params.get("authorId");

  requireResponse(
    Array.isArray(data.posts) &&
    data.posts.length <= limit
  );

  const posts = data.posts.map(mapEducationalPost);

  requireResponse(
    posts.every(post =>
      (type === null || post.postType === type) &&
      (authorId === null || post.authorId === authorId)
    )
  );

  const base = mapResponse({
    ...data,
    posts: posts.map(post => ({
      ...post,
      postType: "text"
    }))
  }, "GET", null);

  requireResponse(
    data.hasMore || data.nextCursor === null
  );

  return {
    ...base,
    posts
  };
}

export async function proxyCommunityEducational(
  request,
  method,
  postId = null,
  resolution = false
) {
  if (
    process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED
      !== "true" ||
    process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED
      !== "true" ||
    process.env.NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED
      !== "true"
  ) {
    return failure(404, "Educational content unavailable.");
  }

  const cookieStore = await cookies();
  const token = cookieStore.get("tulinkup_token")?.value;

  if (!token) {
    return failure(401, "Authentication required.");
  }

  let input;
  let query = "";
  const url = new URL(request.url);

  try {
    requireValid(
      (
        ["GET", "POST"].includes(method) &&
        postId === null &&
        !resolution
      ) ||
      (
        method === "PATCH" &&
        validId(postId)
      )
    );

    if (method === "GET") {
      query = validateQuery(url.searchParams);

      requireValid(
        !url.searchParams.has("postType") ||
        POST_TYPES.has(url.searchParams.get("postType"))
      );

      requireValid(
        (await readBody(request)).length === 0
      );
    } else {
      requireValid(
        request.headers.get("origin") === url.origin &&
        url.searchParams.size === 0
      );

      const contentType =
        request.headers.get("content-type") || "";

      requireValid(
        contentType.split(";")[0].trim().toLowerCase()
          === "application/json"
      );

      const body = JSON.parse(await readBody(request));

      input = resolution
        ? validateResolution(body)
        : validateEducationalPost(body);
    }
  } catch {
    return failure(400, "Invalid educational request.");
  }

  try {
    const endpoint =
      `${API_URL.replace(/\/+$/, "")}/api/community/v2/posts` +
      (postId ? `/${postId}` : "") +
      (resolution ? "/resolution" : "") +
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
      signal: AbortSignal.timeout(15000)
    });

    if (!upstream.ok) {
      const messages = {
        400: "Invalid educational request.",
        401: "Please sign in again.",
        403: "Community access denied.",
        404: "Educational content unavailable.",
        429: "Too many requests. Try again shortly.",
        503: "Educational content temporarily unavailable."
      };

      const status = Object.hasOwn(messages, upstream.status)
        ? upstream.status
        : 503;

      return failure(status, messages[status]);
    }

    const expectedStatus = method === "POST" ? 201 : 200;

    requireResponse(upstream.status === expectedStatus);

    const data = JSON.parse(
      await readBody(upstream, 1048576)
    );

    return respond(
      mapEducationalResponse(
        data, method, postId, resolution,
        url.searchParams, input
      ),
      expectedStatus
    );
  } catch {
    return failure(
      503, "Educational content temporarily unavailable."
    );
  }
}

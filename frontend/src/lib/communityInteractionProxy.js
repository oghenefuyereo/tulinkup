import { NextResponse } from "next/server";
import { cookies } from "next/headers";

const REACTIONS = [
  "like",
  "love",
  "well_done",
  "insightful",
  "celebrate",
  "thought_provoking"
];

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const MAX_BODY = 16384;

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

function requireValid(condition) {
  if (!condition) {
    throw new TypeError("Invalid interaction request.");
  }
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

function validateBody(body, resource, method) {
  requireValid(
    body &&
    typeof body === "object" &&
    !Array.isArray(body)
  );

  if (resource === "reaction") {
    requireValid(
      Object.keys(body).length === 1 &&
      REACTIONS.includes(body.reactionType)
    );

    return {
      reactionType: body.reactionType
    };
  }

  const allowed = method === "POST"
    ? ["content", "parentCommentId"]
    : ["content"];

  requireValid(
    Object.keys(body).every(
      key => allowed.includes(key)
    ) &&
    typeof body.content === "string" &&
    body.content.trim().length > 0 &&
    !body.content.includes("\u0000") &&
    Array.from(body.content).length <= 2000
  );

  const result = {
    content: body.content.trim()
  };

  if (method === "POST") {
    requireValid(
      body.parentCommentId == null ||
      validId(body.parentCommentId)
    );

    result.parentCommentId =
      body.parentCommentId ?? null;
  }

  return result;
}

function validateQuery(params, resource, method) {
  if (
    resource !== "comments" ||
    method !== "GET"
  ) {
    requireValid([...params].length === 0);
    return "";
  }

  const allowed = [
    "limit",
    "parentCommentId",
    "beforeCreatedAt",
    "beforeId"
  ];

  for (const key of params.keys()) {
    requireValid(
      allowed.includes(key) &&
      params.getAll(key).length === 1
    );
  }

  const limit = params.get("limit");
  const parent = params.get("parentCommentId");
  const beforeId = params.get("beforeId");
  const beforeDate = params.get("beforeCreatedAt");

  requireValid(
    limit === null ||
    /^(?:[1-9]|1[0-9]|20)$/.test(limit)
  );

  requireValid(
    parent === null || validId(parent)
  );

  requireValid(
    (beforeId === null) ===
    (beforeDate === null)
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


function requireResponse(condition) {
  if (!condition) {
    throw new Error("Invalid upstream response.");
  }
}

function responseCount(value) {
  requireResponse(
    Number.isSafeInteger(value) && value >= 0
  );
  return value;
}

function responseId(value) {
  requireResponse(validId(value));
  return value;
}

function responseTimestamp(value) {
  requireResponse(validTimestamp(value));
  return value;
}

function responseObject(value) {
  requireResponse(
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
  return value;
}

function mapSummary(value, postId) {
  responseObject(value);

  requireResponse(value.postId === postId);

  responseObject(value.reactions);

  const reactions = {};

  for (const [type, amount] of Object.entries(
    value.reactions
  )) {
    requireResponse(REACTIONS.includes(type));
    reactions[type] = responseCount(amount);
  }

  const reactionCount = responseCount(
    value.reactionCount
  );

  requireResponse(
    Object.values(reactions).reduce(
      (sum, amount) => sum + amount, 0
    ) === reactionCount
  );

  requireResponse(
    value.myReaction === null ||
    (
      REACTIONS.includes(value.myReaction) &&
      reactions[value.myReaction] > 0
    )
  );

  return {
    postId,
    reactions,
    reactionCount,
    myReaction: value.myReaction,
    commentCount: responseCount(value.commentCount)
  };
}

function mapCommentPage(value, postId, params) {
  const parent = params.get("parentCommentId");
  const limit = Number(params.get("limit") || "20");

  requireResponse(
    Array.isArray(value.comments) &&
    value.comments.length <= limit &&
    typeof value.hasMore === "boolean"
  );

  const seen = new Set();

  const comments = value.comments.map(item => {
    responseObject(item);

    const commentId = responseId(item.commentId);

    requireResponse(
      !seen.has(commentId) &&
      item.parentCommentId === parent &&
      typeof item.authorName === "string" &&
      item.authorName.trim().length > 0 &&
      typeof item.content === "string" &&
      item.content.trim().length > 0 &&
      Array.from(item.content).length <= 2000 &&
      typeof item.isOwner === "boolean"
    );

    seen.add(commentId);

    return {
      commentId,
      authorId: responseId(item.authorId),
      authorName: item.authorName,
      parentCommentId: parent,
      content: item.content,
      createdAt: responseTimestamp(item.createdAt),
      editedAt: item.editedAt === null
        ? null
        : responseTimestamp(item.editedAt),
      isOwner: item.isOwner,
      replyCount: responseCount(item.replyCount)
    };
  });

  let nextCursor = null;

  if (value.hasMore) {
    const last = comments[comments.length - 1];

    requireResponse(
      last &&
      value.nextCursor &&
      value.nextCursor.commentId === last.commentId &&
      value.nextCursor.createdAt === last.createdAt
    );

    nextCursor = {
      commentId: last.commentId,
      createdAt: last.createdAt
    };
  } else {
    requireResponse(value.nextCursor === null);
  }

  return {
    success: true,
    postId,
    comments,
    hasMore: value.hasMore,
    nextCursor
  };
}

function mapInteractionResponse(
  value, postId, resource, method,
  commentId, params, input
) {
  responseObject(value);

  requireResponse(
    value.success === true &&
    value.postId === postId
  );

  if (
    resource === "interactions" ||
    resource === "reaction"
  ) {
    const summary = mapSummary(value, postId);

    if (method === "PUT") {
      requireResponse(
        summary.myReaction === input.reactionType
      );
    }

    if (method === "DELETE") {
      requireResponse(summary.myReaction === null);
    }

    return {
      success: true,
      ...summary
    };
  }

  if (method === "GET") {
    return mapCommentPage(value, postId, params);
  }

  if (method === "POST") {
    requireResponse(
      value.parentCommentId === input.parentCommentId
    );

    return {
      success: true,
      postId,
      commentId: responseId(value.commentId),
      parentCommentId: input.parentCommentId,
      createdAt: responseTimestamp(value.createdAt),
      summary: mapSummary(value.summary, postId)
    };
  }

  requireResponse(value.commentId === commentId);

  if (method === "PATCH") {
    return {
      success: true,
      postId,
      commentId,
      editedAt: responseTimestamp(value.editedAt)
    };
  }

  requireResponse(
    method === "DELETE" &&
    value.deleted === true
  );

  return {
    success: true,
    postId,
    commentId,
    deleted: true,
    summary: mapSummary(value.summary, postId)
  };
}

export async function proxyCommunityInteraction(
  request,
  method,
  resource,
  postId,
  commentId = null
) {
  if (
    process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED
      !== "true" ||
    process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED
      !== "true"
  ) {
    return fail(
      404, "Community interactions unavailable."
    );
  }

  const cookieStore = await cookies();
  const token = cookieStore.get("tulinkup_token")?.value;

  if (!token) {
    return fail(401, "Authentication required.");
  }

  let path;
  let body;

  try {
    requireValid(validId(postId));

    const permitted =
      (
        resource === "interactions" &&
        method === "GET" &&
        commentId === null
      ) ||
      (
        resource === "reaction" &&
        ["PUT", "DELETE"].includes(method) &&
        commentId === null
      ) ||
      (
        resource === "comments" &&
        (
          (
            ["GET", "POST"].includes(method) &&
            commentId === null
          ) ||
          (
            ["PATCH", "DELETE"].includes(method) &&
            validId(commentId)
          )
        )
      );

    requireValid(permitted);

    const url = new URL(request.url);

    if (method !== "GET") {
      requireValid(
        request.headers.get("origin") === url.origin
      );
    }

    const query = validateQuery(
      url.searchParams, resource, method
    );

    path =
      `/api/community/posts/${postId}/${resource}` +
      (commentId ? `/${commentId}` : "") +
      query;

    if (["POST", "PUT", "PATCH"].includes(method)) {
      const type =
        request.headers.get("content-type") || "";

      requireValid(
        type.split(";")[0].trim().toLowerCase()
          === "application/json"
      );

      const input = JSON.parse(
        await readBody(request)
      );

      body = JSON.stringify(
        validateBody(input, resource, method)
      );

    } else {
      requireValid(
        (await readBody(request)).length === 0
      );
    }

  } catch {
    return fail(400, "Invalid interaction request.");
  }

  try {
    const response = await fetch(
      `${API_URL.replace(/\/+$/, "")}${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(body !== undefined
            ? { "Content-Type": "application/json" }
            : {})
        },
        ...(body !== undefined ? { body } : {}),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!response.ok) {
      const messages = {
        400: "Invalid interaction request.",
        401: "Authentication required.",
        403: "Community access denied.",
        404: "Interaction unavailable.",
        429: "Please try again later.",
        503: "Community interactions temporarily unavailable."
      };

      const status = Object.hasOwn(
        messages, response.status
      ) ? response.status : 503;

      return fail(status, messages[status]);
    }

    const result = JSON.parse(
      await readBody(response, 524288)
    );

    if (
      result?.success !== true ||
      result.postId !== postId
    ) {
      throw new Error("Invalid upstream response.");
    }

    const expectedStatus =
      method === "POST" ? 201 : 200;

    requireResponse(
      response.status === expectedStatus
    );

    const safeResult = mapInteractionResponse(
      result,
      postId,
      resource,
      method,
      commentId,
      new URL(request.url).searchParams,
      body === undefined ? null : JSON.parse(body)
    );

    return reply(safeResult, expectedStatus);

  } catch {
    return fail(
      503,
      "Community interactions temporarily unavailable."
    );
  }
}

"use strict";

const MAX_ID = 9223372036854775807n;

const VISIBILITIES = new Set([
  "community",
  "followers",
  "only_me"
]);

function validId(value) {
  if (
    !["string", "number"].includes(typeof value) ||
    (typeof value === "number" &&
      !Number.isSafeInteger(value))
  ) {
    throw new TypeError("Invalid identifier.");
  }

  const id = String(value);

  if (
    !/^[1-9][0-9]{0,18}$/.test(id) ||
    BigInt(id) > MAX_ID
  ) {
    throw new TypeError("Invalid identifier.");
  }

  return id;
}

function validatePost(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      key => !["content", "visibility"].includes(key)
    )
  ) {
    throw new TypeError("Invalid post.");
  }

  if (typeof input.content !== "string") {
    throw new TypeError("Post content is required.");
  }

  const content = input.content.trim();

  if (
    !content ||
    Array.from(content).length > 5000 ||
    content.includes("\u0000")
  ) {
    throw new TypeError("Invalid post content.");
  }

  if (!VISIBILITIES.has(input.visibility)) {
    throw new TypeError("Invalid post visibility.");
  }

  return {
    content,
    visibility: input.visibility
  };
}

function validatePagination(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      key => ![
        "limit",
        "beforeCreatedAt",
        "beforeId",
        "authorId"
      ].includes(key)
    )
  ) {
    throw new TypeError("Invalid feed parameters.");
  }

  const rawLimit = input.limit ?? "20";

  if (
    !["string", "number"].includes(typeof rawLimit) ||
    !/^(?:[1-9]|1[0-9]|20)$/.test(String(rawLimit))
  ) {
    throw new TypeError("Invalid page size.");
  }

  const limit = Number(rawLimit);

  const beforeCreatedAt =
    input.beforeCreatedAt ?? null;

  const beforeId =
    input.beforeId == null
      ? null
      : validId(input.beforeId);

  const authorId =
    input.authorId == null
      ? null
      : validId(input.authorId);

  if (
    (beforeCreatedAt === null) !==
    (beforeId === null)
  ) {
    throw new TypeError("Incomplete feed cursor.");
  }

  if (
    beforeCreatedAt !== null &&
    (
      typeof beforeCreatedAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(
        beforeCreatedAt
      ) ||
      !Number.isFinite(Date.parse(beforeCreatedAt))
    )
  ) {
    throw new TypeError("Invalid feed cursor.");
  }

  return {
    limit,
    beforeCreatedAt,
    beforeId,
    authorId
  };
}


const POST_TYPES = new Set([
  "text", "question", "resource"
]);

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

function validateEducationalPagination(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new TypeError("Invalid feed parameters.");
  }

  const { postType = null, ...pagination } = input;

  if (
    postType !== null &&
    !POST_TYPES.has(postType)
  ) {
    throw new TypeError("Invalid post type filter.");
  }

  return {
    ...validatePagination(pagination),
    postType
  };
}

function validateResolution(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      key => ![
        "questionStatus",
        "acceptedAnswerId"
      ].includes(key)
    ) ||
    !["open", "resolved"].includes(input.questionStatus)
  ) {
    throw new TypeError("Invalid question resolution.");
  }

  const acceptedAnswerId =
    input.acceptedAnswerId == null
      ? null
      : validId(input.acceptedAnswerId);

  if (
    input.questionStatus === "open" &&
    acceptedAnswerId !== null
  ) {
    throw new TypeError(
      "Open questions cannot have accepted answers."
    );
  }

  return {
    questionStatus: input.questionStatus,
    acceptedAnswerId
  };
}

function createCommunityPostService({ database }) {
  if (!database || typeof database.query !== "function") {
    throw new TypeError("Database is required.");
  }

  async function execute(sql, parameters) {
    const response = await database.query(
      sql,
      parameters
    );

    const result = response.rows?.[0]?.result;

    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      throw new Error("Invalid database response.");
    }

    return result;
  }

  async function count(actorId, authorId, educational, video) {
    return execute(
      `SELECT public.community_posts_count_v1(
        $1::bigint,
        $2::bigint,
        $3::boolean,
        $4::boolean
      ) AS result`,
      [
        validId(actorId),
        validId(authorId),
        educational === true,
        video === true
      ]
    );
  }

  async function create(actorId, input) {
    const actor = validId(actorId);
    const post = validatePost(input);

    return execute(
      `SELECT public.community_posts_create(
        $1::bigint,
        $2::text,
        $3::text
      ) AS result`,
      [actor, post.content, post.visibility]
    );
  }

  async function list(actorId, input = {}) {
    const actor = validId(actorId);
    const page = validatePagination(input);

    return execute(
      `SELECT public.community_posts_list(
        $1::bigint,
        $2::integer,
        $3::timestamptz,
        $4::bigint,
        $5::bigint
      ) AS result`,
      [
        actor,
        page.limit,
        page.beforeCreatedAt,
        page.beforeId,
        page.authorId
      ]
    );
  }

  async function update(actorId, postId, input) {
    const actor = validId(actorId);
    const id = validId(postId);
    const post = validatePost(input);

    return execute(
      `SELECT public.community_posts_update(
        $1::bigint,
        $2::bigint,
        $3::text,
        $4::text
      ) AS result`,
      [
        actor,
        id,
        post.content,
        post.visibility
      ]
    );
  }

  async function remove(actorId, postId) {
    const actor = validId(actorId);
    const id = validId(postId);

    return execute(
      `SELECT public.community_posts_delete(
        $1::bigint,
        $2::bigint
      ) AS result`,
      [actor, id]
    );
  }


  async function createEducational(actorId, input) {
    const actor = validId(actorId);
    const post = validateEducationalPost(input);

    return execute(
      `SELECT public.community_posts_create_v2(
        $1::bigint,
        $2::text,
        $3::text,
        $4::text,
        $5::text,
        $6::text,
        $7::text
      ) AS result`,
      [
        actor,
        post.content,
        post.visibility,
        post.postType,
        post.title,
        post.subject,
        post.resourceUrl
      ]
    );
  }

  async function listEducational(actorId, input = {}) {
    const actor = validId(actorId);
    const page = validateEducationalPagination(input);

    return execute(
      `SELECT public.community_posts_list_v2(
        $1::bigint,
        $2::integer,
        $3::timestamptz,
        $4::bigint,
        $5::bigint,
        $6::text
      ) AS result`,
      [
        actor,
        page.limit,
        page.beforeCreatedAt,
        page.beforeId,
        page.authorId,
        page.postType
      ]
    );
  }

  async function updateEducational(
    actorId, postId, input
  ) {
    const actor = validId(actorId);
    const id = validId(postId);
    const post = validateEducationalPost(input);

    return execute(
      `SELECT public.community_posts_update_v2(
        $1::bigint,
        $2::bigint,
        $3::text,
        $4::text,
        $5::text,
        $6::text,
        $7::text,
        $8::text
      ) AS result`,
      [
        actor,
        id,
        post.content,
        post.visibility,
        post.postType,
        post.title,
        post.subject,
        post.resourceUrl
      ]
    );
  }

  async function setResolution(
    actorId, postId, input
  ) {
    const actor = validId(actorId);
    const id = validId(postId);
    const resolution = validateResolution(input);

    return execute(
      `SELECT public.community_questions_set_resolution(
        $1::bigint,
        $2::bigint,
        $3::text,
        $4::bigint
      ) AS result`,
      [
        actor,
        id,
        resolution.questionStatus,
        resolution.acceptedAnswerId
      ]
    );
  }

  return {
    count,
    create,
    list,
    update,
    remove,
    createEducational,
    listEducational,
    updateEducational,
    setResolution
  };
}

module.exports = {
  createCommunityPostService,
  validId,
  validatePost,
  validatePagination,
  validateEducationalPost,
  validateEducationalPagination,
  validateResourceUrl,
  validateResolution
};

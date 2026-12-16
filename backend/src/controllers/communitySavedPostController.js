"use strict";

const {
  validId
} = require("../services/communityPostService");

const {
  requireSavedPostFeatures
} = require("../services/communitySavedPostService");

function createCommunitySavedPostController({ service }) {
  if (
    !service ||
    !["list", "set", "status", "batchStatus"].every(
      name => typeof service[name] === "function"
    )
  ) {
    throw new TypeError("Saved posts service required.");
  }

  function handler(operation, options = {}) {
    return async function savedPostHandler(req, res) {
      res.set("Cache-Control", "private, no-store");
      res.set("X-Content-Type-Options", "nosniff");

      function fail(status, message) {
        return res.status(status).json({
          success: false,
          message
        });
      }

      if (!req.user) {
        return fail(401, "Authentication required.");
      }

      if (
        !["student", "tutor"].includes(req.user.role) ||
        req.user.verificationRequired
      ) {
        return fail(403, "Community access denied.");
      }

      try {
        requireSavedPostFeatures();

        const actorId = validId(req.user.userId);

        if (
          !options.allowQuery &&
          Object.keys(req.query || {}).length > 0
        ) {
          return fail(400, "Unexpected query parameters.");
        }

        if (
          options.requireJson &&
          !req.is("application/json")
        ) {
          return fail(415, "JSON content required.");
        }

        const result = await operation(actorId, req);

        return res.status(200).json({
          ...result,
          success: true,
          enabled: true
        });
      } catch (error) {
        if (error.code === "SAVED_POSTS_DISABLED") {
          return res.status(503).json({
            success: false,
            enabled: false,
            message: "Saved posts unavailable."
          });
        }

        if (error.code === "P0404") {
          return fail(404, "Post unavailable.");
        }

        if (error.code === "P0429") {
          res.set("Retry-After", "60");

          return fail(
            429,
            "Too many requests. Please try again later."
          );
        }

        if (error.code === "42501") {
          return fail(403, "Community access denied.");
        }

        if (
          error instanceof TypeError ||
          ["22023", "22007", "22008", "22P02"].includes(
            error.code
          )
        ) {
          return fail(400, "Invalid saved posts request.");
        }

        return fail(
          503,
          "Saved posts temporarily unavailable."
        );
      }
    };
  }

  return {
    list: handler(
      (actorId, req) =>
        service.list(actorId, req.query || {}),
      { allowQuery: true }
    ),

    set: handler(
      (actorId, req) =>
        service.set(
          actorId,
          req.params.postId,
          req.body
        ),
      { requireJson: true }
    ),

    status: handler(
      (actorId, req) =>
        service.status(
          actorId,
          req.params.postId
        )
    ),

    batchStatus: handler(
      (actorId, req) =>
        service.batchStatus(actorId, req.body),
      { requireJson: true }
    )
  };
}

module.exports = {
  createCommunitySavedPostController
};

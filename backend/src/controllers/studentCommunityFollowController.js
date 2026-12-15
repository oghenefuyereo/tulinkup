"use strict";

const {
  createStudentCommunityFollowService
} = require("../services/studentCommunityFollowService");

function createStudentCommunityFollowController({
  follows,
  enabled = () =>
    process.env.STUDENT_COMMUNITY_ENABLED === "true"
}) {
  async function handle(req, res, updating) {
    res.set("Cache-Control", "private, no-store");

    if (
      !["student", "tutor"].includes(req.user?.role) ||
      req.user.verificationRequired
    ) {
      return res.status(403).json({
        success: false,
        message: "Community access denied."
      });
    }

    if (!enabled()) {
      if (!updating) {
        return res.status(200).json({
          success: true,
          enabled: false
        });
      }

      return res.status(503).json({
        success: false,
        message: "Community is unavailable."
      });
    }

    try {
      const result = updating
        ? await follows.act(
            req.user.userId,
            req.body
          )
        : await follows.list(
            req.user.userId,
            req.query
          );

      return res.status(200).json({
        success: true,
        enabled: true,
        ...(updating
          ? { relationship: result }
          : result)
      });

    } catch (error) {
      if (error.code === "42501") {
        return res.status(403).json({
          success: false,
          message: "Follow action unavailable."
        });
      }

      if (error.code === "P0409") {
        return res.status(409).json({
          success: false,
          message: "This relationship has changed. Refresh and try again."
        });
      }

      if (error.code === "P0429") {
        return res.status(429).json({
          success: false,
          message: "Follow request unavailable. Please try again later."
        });
      }

      if (
        error instanceof TypeError ||
        error.code === "22023"
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid follow request."
        });
      }

      return res.status(503).json({
        success: false,
        message: "Unable to access your Community network."
      });
    }
  }

  return {
    list: (req, res) => handle(req, res, false),
    act: (req, res) => handle(req, res, true)
  };
}

let controller;

function getController() {
  controller ??= createStudentCommunityFollowController({
    follows: createStudentCommunityFollowService({
      database: require("../config/db")
    })
  });

  return controller;
}

module.exports = {
  createStudentCommunityFollowController,

  listCommunityFollows(req, res) {
    return getController().list(req, res);
  },

  actOnCommunityFollow(req, res) {
    return getController().act(req, res);
  }
};

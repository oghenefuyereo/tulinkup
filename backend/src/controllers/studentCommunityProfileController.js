"use strict";

const {
  createStudentCommunityProfileService
} = require("../services/studentCommunityProfileService");

function createStudentCommunityProfileController({
  profiles,
  enabled = () =>
    process.env.STUDENT_COMMUNITY_ENABLED === "true"
}) {
  async function get(req, res) {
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
      return res.status(503).json({
        success: false,
        message: "Community is unavailable."
      });
    }

    try {
      const profile = await profiles.get(
        req.user.userId,
        req.params.userId
      );

      if (!profile) {
        return res.status(404).json({
          success: false,
          message: "Community profile unavailable."
        });
      }

      return res.status(200).json({
        success: true,
        profile
      });

    } catch (error) {
      if (error.code === "P0429") {
        res.set("Retry-After", "60");

        return res.status(429).json({
          success: false,
          message: "Too many profile requests. Try again shortly."
        });
      }

      if (error.code === "42501") {
        return res.status(403).json({
          success: false,
          message: "Community access denied."
        });
      }

      if (
        error instanceof TypeError ||
        error.code === "22023"
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid profile request."
        });
      }

      return res.status(503).json({
        success: false,
        message: "Unable to retrieve Community profile."
      });
    }
  }

  return { get };
}

let controller;

module.exports = {
  createStudentCommunityProfileController,

  getCommunityStudentProfile(req, res) {
    controller ??= createStudentCommunityProfileController({
      profiles: createStudentCommunityProfileService({
        database: require("../config/db")
      })
    });

    return controller.get(req, res);
  }
};

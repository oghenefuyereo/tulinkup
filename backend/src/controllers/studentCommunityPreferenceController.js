"use strict";

const {
  validPreferences,
  createStudentCommunityPreferenceService
} = require("../services/studentCommunityPreferenceService");

function createStudentCommunityPreferenceController({
  preferences,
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

    if (updating && !validPreferences(req.body)) {
      return res.status(400).json({
        success: false,
        message: "Invalid community preferences."
      });
    }

    try {
      const result = updating
        ? await preferences.update(
            req.user.userId,
            req.body
          )
        : await preferences.get(req.user.userId);

      return res.status(200).json({
        success: true,
        enabled: true,
        preferences: result
      });
    } catch (error) {
      if (error.code === "42501") {
        return res.status(403).json({
          success: false,
          message: "Community access denied."
        });
      }

      if (
        error.code === "22023" ||
        error instanceof TypeError
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid community preferences."
        });
      }

      return res.status(503).json({
        success: false,
        message: "Unable to access community preferences."
      });
    }
  }

  return {
    get: (req, res) => handle(req, res, false),
    update: (req, res) => handle(req, res, true)
  };
}

let controller;

function getController() {
  controller ??= createStudentCommunityPreferenceController({
    preferences: createStudentCommunityPreferenceService({
      database: require("../config/db")
    })
  });

  return controller;
}

module.exports = {
  createStudentCommunityPreferenceController,

  getStudentCommunityPreferences(req, res) {
    return getController().get(req, res);
  },

  updateStudentCommunityPreferences(req, res) {
    return getController().update(req, res);
  }
};

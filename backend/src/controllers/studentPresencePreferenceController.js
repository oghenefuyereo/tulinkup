"use strict";

const {
  notifyStudentPresencePreferenceChanged
} = require("../realtime/studentPresencePrivacyEvents");

const {
  createStudentPresencePreferenceService
} = require("../services/studentPresencePreferenceService");

function createStudentPresencePreferenceController({
  preferences,
  enabled = () => process.env.STUDENT_PRESENCE_ENABLED === "true"
}) {
  async function handle(req, res, updating) {
    res.set("Cache-Control", "private, no-store");

    if (req.user?.role !== "student") {
      return res.status(403).json({
        success: false,
        message: "Student account required."
      });
    }

    if (!enabled()) {
      return res.status(503).json({
        success: false,
        message: "Student presence is unavailable."
      });
    }

    if (updating && (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length !== 1 ||
      typeof req.body.sharePresence !== "boolean"
    )) {
      return res.status(400).json({
        success: false,
        message: "Submit only the presence sharing preference."
      });
    }

    try {
      const result = updating
        ? await preferences.update(
            req.user.userId,
            req.body.sharePresence
          )
        : await preferences.get(req.user.userId);

      if (!result) {
        return res.status(403).json({
          success: false,
          message: "Student account unavailable."
        });
      }

      if (updating) {
        notifyStudentPresencePreferenceChanged(req.user.userId);
      }

      return res.status(200).json({
        success: true,
        ...result
      });
    } catch {
      return res.status(500).json({
        success: false,
        message: "Unable to access presence preferences."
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
  controller ??= createStudentPresencePreferenceController({
    preferences: createStudentPresencePreferenceService({
      database: require("../config/db")
    })
  });

  return controller;
}

module.exports = {
  createStudentPresencePreferenceController,
  getStudentPresencePreference(req, res) {
    return getController().get(req, res);
  },
  updateStudentPresencePreference(req, res) {
    return getController().update(req, res);
  }
};

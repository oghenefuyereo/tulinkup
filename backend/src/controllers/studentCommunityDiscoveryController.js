"use strict";

const {
  createStudentCommunityDiscoveryService
} = require("../services/studentCommunityDiscoveryService");

function createStudentCommunityDiscoveryController({
  discovery,
  enabled = () =>
    process.env.STUDENT_COMMUNITY_ENABLED === "true"
}) {
  async function get(req, res) {
    res.set("Cache-Control", "private, no-store");

    if (req.user?.role !== "student") {
      return res.status(403).json({
        success: false,
        message: "Student account required."
      });
    }

    if (!enabled()) {
      return res.status(200).json({
        success: true,
        enabled: false
      });
    }

    try {
      const result = await discovery.discover(
        req.user.userId,
        req.query
      );

      return res.status(200).json({
        success: true,
        enabled: true,
        ...result
      });
    } catch (error) {

      if (error.code === "P0429") {
        res.set("Retry-After", "60");

        return res.status(429).json({
          success: false,
          message: "Too many discovery requests. Try again shortly."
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
          message: "Invalid discovery filters."
        });
      }

      return res.status(503).json({
        success: false,
        message: "Unable to discover students."
      });
    }
  }

  return { get };
}

let controller;

module.exports = {
  createStudentCommunityDiscoveryController,

  discoverCommunityStudents(req, res) {
    controller ??= createStudentCommunityDiscoveryController({
      discovery: createStudentCommunityDiscoveryService({
        database: require("../config/db")
      })
    });

    return controller.get(req, res);
  }
};

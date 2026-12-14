"use strict";

const {
  createStudentCommunityRecommendationService
} = require(
  "../services/studentCommunityRecommendationService"
);

function createStudentCommunityRecommendationController({
  recommendations,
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

    if (Object.keys(req.query || {}).length > 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid recommendation parameters."
      });
    }

    try {
      const result = await recommendations.recommend(
        req.user.userId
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
          message:
            "Too many Community requests. Try again shortly."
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
          message: "Invalid recommendation request."
        });
      }

      return res.status(503).json({
        success: false,
        message: "Unable to load recommendations."
      });
    }
  }

  return { get };
}

let controller;

module.exports = {
  createStudentCommunityRecommendationController,

  recommendCommunityStudents(req, res) {
    controller ??=
      createStudentCommunityRecommendationController({
        recommendations:
          createStudentCommunityRecommendationService({
            database: require("../config/db")
          })
      });

    return controller.get(req, res);
  }
};

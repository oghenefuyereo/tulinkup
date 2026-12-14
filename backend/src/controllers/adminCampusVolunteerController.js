"use strict";

const {
  listVolunteerApplications,
  reviewVolunteerApplication,
  getVolunteerReviewHistory
} = require("../services/adminCampusVolunteerService");

function handle(work) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");

    if (process.env.CAMPUS_VOLUNTEER_ENABLED !== "true") {
      return res.status(503).json({
        success: false,
        error: "Volunteer tutoring is not enabled."
      });
    }

    if (req.user?.role !== "admin") {
      return res.status(403).json({
        success: false,
        error: "Administrator access required."
      });
    }

    try {
      return res.json({
        success: true,
        ...await work(req)
      });
    } catch (error) {
      const messages = {
        400: "Invalid volunteer review request.",
        403: "Administrator permission required.",
        404: "Volunteer application not found.",
        409: "Review conflicts with the current application state."
      };

      if (Object.hasOwn(messages, error.statusCode)) {
        return res.status(error.statusCode).json({
          success: false,
          error: messages[error.statusCode]
        });
      }

      if (error.code === "23514") {
        return res.status(409).json({
          success: false,
          error: "Volunteer eligibility or approval status changed."
        });
      }

      if (error.code === "ADMIN_COMMIT_UNCERTAIN") {
        return res.status(503).json({
          success: false,
          error: "The review outcome requires verification. Refresh before retrying."
        });
      }

      console.error("Volunteer administration request failed.");

      return res.status(503).json({
        success: false,
        error: "Volunteer administration is temporarily unavailable."
      });
    }
  };
}

const getApplications = handle(async req => ({
  applications: await listVolunteerApplications(
    req.user,
    req.query.status ?? "pending"
  )
}));

const changeApplicationStatus = handle(async req => {
  if (
    !req.is("application/json") ||
    Object.keys(req.query).length !== 0
  ) {
    throw Object.assign(
      new Error("Invalid volunteer review request."),
      { statusCode: 400 }
    );
  }

  return {
    application: await reviewVolunteerApplication(
      req.user,
      req.params.applicationId,
      req.body
    )
  };
});

const getReviewHistory = handle(async req => ({
  events: await getVolunteerReviewHistory(
    req.user,
    req.params.applicationId
  )
}));

module.exports = {
  getApplications,
  changeApplicationStatus,
  getReviewHistory
};

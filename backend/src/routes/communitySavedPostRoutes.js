"use strict";

const express = require("express");

const {
  createCommunitySavedPostService
} = require("../services/communitySavedPostService");

const {
  createCommunitySavedPostController
} = require("../controllers/communitySavedPostController");

function createCommunitySavedPostRoutes({
  query,
  protect
}) {
  if (typeof protect !== "function") {
    throw new TypeError(
      "Authentication middleware required."
    );
  }

  const router = express.Router();

  const service =
    createCommunitySavedPostService({ query });

  const controller =
    createCommunitySavedPostController({ service });

  router.get(
    "/saved-posts",
    protect,
    controller.list
  );

  router.post(
    "/saved-posts/batch-status",
    protect,
    controller.batchStatus
  );

  router.get(
    "/saved-posts/:postId/status",
    protect,
    controller.status
  );

  router.put(
    "/saved-posts/:postId",
    protect,
    controller.set
  );

  return router;
}

module.exports = {
  createCommunitySavedPostRoutes
};

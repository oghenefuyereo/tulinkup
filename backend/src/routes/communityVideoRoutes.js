"use strict";

const express = require("express");

function createCommunityVideoRouter({
  authenticate = require("../middleware/authMiddleware").protect,

  controller = require(
    "../controllers/communityVideoController"
  )
} = {}) {
  const router = express.Router();

  router.post(
    "/uploads",
    authenticate,
    controller.createUpload
  );

  router.get(
    "/:videoId/status",
    authenticate,
    controller.getStatus
  );

  router.post(
    "/:videoId/publish",
    authenticate,
    controller.publish
  );

  router.get(
    "/posts",
    authenticate,
    controller.list
  );

  router.patch(
    "/posts/:postId",
    authenticate,
    controller.update
  );

  router.get(
    "/posts/:postId/playback",
    authenticate,
    controller.playback
  );

  return router;
}

module.exports = {
  createCommunityVideoRouter
};

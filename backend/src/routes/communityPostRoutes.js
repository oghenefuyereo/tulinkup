"use strict";

const express = require("express");

const {
  protect
} = require("../middleware/authMiddleware");

const {
  listPosts,
  createPost,
  updatePost,
  deletePost
} = require("../controllers/communityPostController");

const router = express.Router();

router.get("/posts", protect, listPosts);
router.post("/posts", protect, createPost);
router.patch("/posts/:postId", protect, updatePost);
router.delete("/posts/:postId", protect, deletePost);


const interactions = require(
  "../controllers/communityInteractionController"
);

router.get(
  "/posts/:postId/interactions",
  protect,
  interactions.getSummary
);

router.put(
  "/posts/:postId/reaction",
  protect,
  interactions.setReaction
);

router.delete(
  "/posts/:postId/reaction",
  protect,
  interactions.removeReaction
);

router.get(
  "/posts/:postId/comments",
  protect,
  interactions.listComments
);

router.post(
  "/posts/:postId/comments",
  protect,
  interactions.createComment
);

router.patch(
  "/posts/:postId/comments/:commentId",
  protect,
  interactions.updateComment
);

router.delete(
  "/posts/:postId/comments/:commentId",
  protect,
  interactions.deleteComment
);

module.exports = router;

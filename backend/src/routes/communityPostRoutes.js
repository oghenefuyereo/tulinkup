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

module.exports = router;

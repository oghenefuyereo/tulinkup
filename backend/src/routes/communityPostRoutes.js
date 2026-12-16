"use strict";

const express = require("express");

const {
  protect
} = require("../middleware/authMiddleware");

const {
  countPosts,
  listPosts,
  createPost,
  updatePost,
  deletePost,
  listEducationalPosts,
  createEducationalPost,
  updateEducationalPost,
  setQuestionResolution
} = require("../controllers/communityPostController");

const router = express.Router();

router.get("/posts/count", protect, countPosts);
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


// Versioned educational content operations.

router.get(
  "/v2/posts",
  protect,
  listEducationalPosts
);

router.post(
  "/v2/posts",
  protect,
  createEducationalPost
);

router.patch(
  "/v2/posts/:postId",
  protect,
  updateEducationalPost
);

router.patch(
  "/v2/posts/:postId/resolution",
  protect,
  setQuestionResolution
);

// Protected educational video endpoints.

const {
  createCommunityVideoRouter
} = require("./communityVideoRoutes");

router.use("/videos", createCommunityVideoRouter());

// Protected private saved posts endpoints.

const {
  createCommunitySavedPostRoutes
} = require("./communitySavedPostRoutes");

router.use(
  createCommunitySavedPostRoutes({
    protect,
    query: (sql, parameters) =>
      require("../config/db").query(sql, parameters)
  })
);

module.exports = router;

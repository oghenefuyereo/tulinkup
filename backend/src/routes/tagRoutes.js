

const express = require("express");


const {
  getTags,
  getTagById,
} = require("../controllers/tagController");


const router = express.Router();

// Public tag listing.
router.get("/", getTags);

// Find a public tag by ID.
router.get("/:id", getTagById);


module.exports = router;

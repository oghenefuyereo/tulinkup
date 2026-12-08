

const express = require("express");


const {
  getSubjects,
  getSubjectBySlug,
} = require("../controllers/subjectController");


const router = express.Router();

// Public subject listing with search and category filters.
router.get("/", getSubjects);

// Find a public subject by slug.
router.get("/:slug", getSubjectBySlug);


module.exports = router;

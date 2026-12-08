"use strict";

// Generate the canonical public tutor profile URL slug.
function makeSlug(fullName, userId) {
  // Convert the name to lowercase and remove special characters.
  const base = String(fullName || "tutor")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  // Include the user ID to distinguish tutors with similar names.
  return `${base || "tutor"}-${userId}`;
}

module.exports = { makeSlug };


// Import Express to create authentication routes.
const express = require("express");

// Import the functions that handle registration, login, and user details.
const {
  register,
  login,
  getMe,
} = require("../controllers/authController");

// Import the middleware that checks whether a user is logged in.
const { authenticate } = require("../middleware/authMiddleware");

// Create a router to handle authentication requests.
const router = express.Router();

// Public authentication routes
// Allow new users to create an account.
router.post("/register", register);

// Allow registered users to log in to their accounts.
router.post("/login", login);

// Protected current-user route
// Return the logged-in user's information after verifying their token.
router.get("/me", authenticate, getMe);

// Export the router so it can be used in the main server.

const {
  startGoogleAuth,
  completeGoogleAuth
} = require("../controllers/googleAuthController");

const { requireOAuthInternal } =
  require("../middleware/oauthInternalMiddleware");

router.post(
  "/google/start",
  requireOAuthInternal,
  startGoogleAuth
);
router.post(
  "/google/complete",
  requireOAuthInternal,
  completeGoogleAuth
);


const {
  startGitHubAuth,
  completeGitHubAuth
} = require("../controllers/githubAuthController");

router.post(
  "/github/start",
  requireOAuthInternal,
  startGitHubAuth
);

router.post(
  "/github/complete",
  requireOAuthInternal,
  completeGitHubAuth
);

const accountEmail = require("../controllers/accountEmailController");
router.post("/resend-verification", accountEmail.requestVerification);
router.post("/verify-email", accountEmail.verifyEmail);
router.post("/forgot-password", accountEmail.forgotPassword);
router.post("/reset-password/requirements", accountEmail.resetRequirements);
router.post("/reset-password", accountEmail.resetPassword);

module.exports = router;



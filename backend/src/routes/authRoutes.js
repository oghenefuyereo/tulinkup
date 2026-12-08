

const express = require("express");


const {
  register,
  login,
  getMe,
} = require("../controllers/authController");


const { authenticate } = require("../middleware/authMiddleware");


const router = express.Router();

// Public authentication routes
// Register a new account.
router.post("/register", register);

// Authenticate an existing account.
router.post("/login", login);

const mfa = require("../controllers/adminMfaController");
const { requireAdmin } = require("../middleware/adminMiddleware");
router.post("/admin-mfa/options", mfa.options);
router.post("/admin-mfa/finish", mfa.finish);
router.post("/admin-mfa/recover", mfa.recover);
router.post("/admin-mfa/step-start", authenticate, requireAdmin, mfa.stepStart);
router.post("/admin-mfa/step-finish", authenticate, requireAdmin, mfa.stepFinish);
router.post("/admin-mfa/regenerate", authenticate, requireAdmin, mfa.regenerate);
router.get("/admin-mfa/status", authenticate, requireAdmin, mfa.status);
router.post("/logout", authenticate, require("../controllers/logoutController").logout);

// Protected current-user route
// Return the authenticated user's account.
router.get("/me", authenticate, getMe);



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
router.post("/administrator-invitations/accept", require("../controllers/adminManagementController").acceptInvite);

module.exports = router;



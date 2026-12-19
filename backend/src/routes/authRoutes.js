
// Import Express to create authentication routes.
const express = require("express");

// Import the functions that handle registration, login, and user details.
const {
  register,
  login,
  getMe,
} = require("../controllers/authController");

// Import the middleware that checks whether a user is logged in.
const { authenticate, protect } = require("../middleware/authMiddleware");

// Create a router to handle authentication requests.
const router = express.Router();

// Public authentication routes
// Allow new users to create an account.
router.post("/register", register);

// Allow registered users to log in to their accounts.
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
// Return the logged-in user's information after verifying their token.
router.get("/me", authenticate, getMe);
router.put("/workspace-mode", protect, async (req,res) => {
  if (!req.is("application/json") || Object.keys(req.query).length) return res.status(400).json({success:false});
  try {
    const mode = await require("../services/personalWorkspaceService").saveWorkspaceMode(require("../config/db"), req.user, req.body);
    return res.json({success:true,mode});
  } catch (error) {
    const status = [400,403,503].includes(error.status) ? error.status : 503;
    return res.status(status).json({success:false,message:"Unable to save workspace preference."});
  }
});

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
router.post("/administrator-invitations/accept", require("../controllers/adminManagementController").acceptInvite);

module.exports = router;



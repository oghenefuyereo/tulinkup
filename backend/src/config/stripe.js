
require("dotenv").config();


const Stripe = require("stripe");

// Get the Stripe secret key from the environment.
const secretKey = process.env.STRIPE_SECRET_KEY?.trim();

// Require a Stripe secret key.
if (!secretKey) {
  throw new Error("STRIPE_SECRET_KEY is missing.");
}

// Only allow sandbox payments during development.
if (!secretKey.startsWith("sk_test_")) {
  throw new Error(
    "TuLinkUp currently requires a Stripe test secret key."
  );
}

// Initialize the Stripe client.
const stripe = new Stripe(secretKey, {
  maxNetworkRetries: 2,
  timeout: 30000,
});


module.exports = stripe;
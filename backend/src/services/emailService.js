"use strict";

const EMAIL_API_URL = "https://api.resend.com/emails";

function emailError(code) {
  const error = new Error("Email delivery unavailable.");
  error.code = code;
  return error;
}

function isValidEmail(value) {
  return (
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)
  );
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getEmailConfig() {
  return {
    enabled: process.env.EMAIL_ENABLED === "true",
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM,
    replyTo: process.env.EMAIL_REPLY_TO
  };
}

async function sendEmail({
  to,
  subject,
  html,
  text,
  idempotencyKey
} = {}) {
  if (!isValidEmail(to)) {
    throw emailError("INVALID_EMAIL_RECIPIENT");
  }

  if (
    typeof subject !== "string" ||
    !subject.trim() ||
    subject.length > 200 ||
    /[\r\n]/.test(subject)
  ) {
    throw emailError("INVALID_EMAIL_SUBJECT");
  }

  if (
    typeof html !== "string" ||
    !html.trim() ||
    typeof text !== "string" ||
    !text.trim()
  ) {
    throw emailError("INVALID_EMAIL_CONTENT");
  }

  const config = getEmailConfig();

  // Email delivery is disabled by default.
  if (!config.enabled) {
    return {
      sent: false,
      reason: "EMAIL_DISABLED"
    };
  }

  if (!config.apiKey || !config.from) {
    throw emailError("EMAIL_NOT_CONFIGURED");
  }

  if (
    config.replyTo &&
    !isValidEmail(config.replyTo)
  ) {
    throw emailError("INVALID_REPLY_TO");
  }

  const headers = {
    Authorization: `Bearer ${config.apiKey}`,
    "Content-Type": "application/json"
  };

  if (idempotencyKey !== undefined) {
    if (
      typeof idempotencyKey !== "string" ||
      !/^[A-Za-z0-9:_-]{1,256}$/.test(idempotencyKey)
    ) {
      throw emailError("INVALID_IDEMPOTENCY_KEY");
    }

    headers["Idempotency-Key"] = idempotencyKey;
  }

  const payload = {
    from: config.from,
    to: [to],
    subject,
    html,
    text
  };

  if (config.replyTo) {
    payload.reply_to = config.replyTo;
  }

  try {
    const response = await fetch(EMAIL_API_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
      cache: "no-store"
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw emailError("EMAIL_PROVIDER_REJECTED");
    }

    const result = await response.json();

    if (
      typeof result.id !== "string" ||
      !result.id
    ) {
      throw emailError("INVALID_EMAIL_RESPONSE");
    }

    return {
      sent: true,
      messageId: result.id
    };

  } catch (error) {
    if (
      error.code === "EMAIL_PROVIDER_REJECTED" ||
      error.code === "INVALID_EMAIL_RESPONSE"
    ) {
      throw error;
    }

    // Do not expose provider credentials or email contents.
    throw emailError("EMAIL_DELIVERY_FAILED");
  }
}

module.exports = {
  sendEmail,
  escapeHtml,
  isValidEmail
};

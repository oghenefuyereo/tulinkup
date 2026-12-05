"use strict";

const { escapeHtml } = require("./emailService");

function getAppOrigin() {
  const url = new URL(
    process.env.FRONTEND_URL || "http://localhost:3000"
  );

  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Invalid frontend URL.");
  }

  if (
    url.protocol !== "https:" &&
    !(
      process.env.NODE_ENV !== "production" &&
      url.protocol === "http:" &&
      url.hostname === "localhost"
    )
  ) {
    throw new Error("Invalid frontend protocol.");
  }

  return url.origin;
}

function createActionUrl(path, token) {
  const url = new URL(path, getAppOrigin());

  if (token !== undefined) {
    if (
      typeof token !== "string" ||
      !/^[a-f0-9]{64}$/.test(token)
    ) {
      throw new Error("Invalid email action token.");
    }

    url.hash = new URLSearchParams({ token }).toString();
  }

  return url.toString();
}

function createTemplate({
  subject,
  name,
  heading,
  paragraphs,
  details = [],
  actionLabel,
  actionUrl
}) {
  const greeting = `Hello ${name || "there"},`;

  const safeParagraphs = paragraphs
    .map(value => `
      <p style="line-height:1.7;color:#374151;">
        ${escapeHtml(value)}
      </p>
    `)
    .join("");

  const safeDetails = details
    .map(([label, value]) => `
      <tr>
        <td style="padding:8px;color:#6b7280;">
          ${escapeHtml(label)}
        </td>
        <td style="padding:8px;color:#111827;">
          ${escapeHtml(value)}
        </td>
      </tr>
    `)
    .join("");

  const button = actionUrl
    ? `
      <p style="margin:28px 0;">
        <a href="${escapeHtml(actionUrl)}"
           style="background:#1d4ed8;color:#ffffff;
           padding:14px 24px;border-radius:8px;
           text-decoration:none;display:inline-block;">
          ${escapeHtml(actionLabel)}
        </a>
      </p>
    `
    : "";

  const html = `
    <!DOCTYPE html>
    <html lang="en">
      <body style="margin:0;background:#f3f4f6;
        font-family:Arial,sans-serif;">
        <div style="max-width:600px;margin:30px auto;
          background:#ffffff;padding:32px;
          border-radius:12px;">

          <div style="font-size:26px;font-weight:bold;
            color:#1d4ed8;">
            TuLinkUp
          </div>

          <h1 style="font-size:24px;color:#111827;">
            ${escapeHtml(heading)}
          </h1>

          <p>${escapeHtml(greeting)}</p>

          ${safeParagraphs}

          ${details.length
            ? `<table style="width:100%;
                background:#f9fafb;border-radius:8px;">
                ${safeDetails}
               </table>`
            : ""}

          ${button}

          <p>Best regards,<br>The TuLinkUp Team</p>

          <hr style="border:0;
            border-top:1px solid #e5e7eb;">

          <p style="font-size:12px;color:#6b7280;">
            This is an automated service email from TuLinkUp.
          </p>
        </div>
      </body>
    </html>
  `;

  const text = [
    "TuLinkUp",
    heading,
    greeting,
    ...paragraphs,
    ...details.map(([label, value]) => `${label}: ${value}`),
    ...(actionUrl ? [`${actionLabel}: ${actionUrl}`] : []),
    "Best regards,\nThe TuLinkUp Team"
  ].join("\n\n");

  return { subject, html, text };
}

function bookingDashboardPath(role) {
  if (!["student", "tutor"].includes(role)) {
    throw new Error("Invalid booking email recipient role.");
  }
  return `/dashboard/${role}`;
}

// Booking confirmation email.
function bookingConfirmationEmail({
  name,
  studentName,
  tutorName,
  sessionTitle,
  sessionDate,
  sessionTime,
  role,
  kind = "private"
}) {
  return createTemplate({
    subject: "Your TuLinkUp booking is confirmed",
    name,
    heading: "Booking confirmed!",
    paragraphs: [
      kind === "enrollment"
        ? "A group class enrolment has been confirmed."
        : "Your tutoring session has been successfully booked.",
      "Visit your dashboard to view your booking details."
    ],
    details: [
      ["Session", sessionTitle],
      ["Student", studentName],
      ["Tutor", tutorName],
      ["Date", sessionDate],
      ["Time", sessionTime]
    ],
    actionLabel: "View your dashboard",
    actionUrl: createActionUrl(bookingDashboardPath(role))
  });
}

// Booking cancellation email.
function bookingCancellationEmail({
  name,
  studentName,
  tutorName,
  sessionTitle,
  sessionDate,
  sessionTime,
  role,
  kind = "private"
}) {
  return createTemplate({
    subject: "Your TuLinkUp booking has been cancelled",
    name,
    heading: "Booking cancelled",
    paragraphs: [
      kind === "enrollment"
        ? "A group class enrolment has been cancelled. The class itself may still take place."
        : kind === "class"
          ? "The scheduled group class has been cancelled."
          : "Your tutoring booking has been cancelled.",
      "Visit your dashboard to view your updated bookings."
    ],
    details: [
      ["Session", sessionTitle],
      ["Student", studentName],
      ["Tutor", tutorName],
      ["Date", sessionDate],
      ["Time", sessionTime]
    ],
    actionLabel: "View your dashboard",
    actionUrl: createActionUrl(bookingDashboardPath(role))
  });
}

// Email address verification.
function emailVerificationEmail({ name, token }) {
  return createTemplate({
    subject: "Verify your TuLinkUp email address",
    name,
    heading: "Verify your email address",
    paragraphs: [
      "Welcome to TuLinkUp!",
      "Please verify your email address using the link below.",
      "This verification link expires after 24 hours.",
      "If you did not request this email, you can ignore it."
    ],
    actionLabel: "Verify email address",
    actionUrl: createActionUrl("/verify-email", token)
  });
}

// Password recovery email.
function passwordResetEmail({ name, token }) {
  return createTemplate({
    subject: "Reset your TuLinkUp password",
    name,
    heading: "Reset your password",
    paragraphs: [
      "We received a request to reset your TuLinkUp password.",
      "Use the link below to create a new password.",
      "This password reset link expires after 30 minutes.",
      "If you did not request a password reset, ignore this email."
    ],
    actionLabel: "Reset password",
    actionUrl: createActionUrl("/reset-password", token)
  });
}

module.exports = {
  bookingConfirmationEmail,
  bookingCancellationEmail,
  emailVerificationEmail,
  passwordResetEmail
};

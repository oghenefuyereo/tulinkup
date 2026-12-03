"use strict";

const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const MAX_DOCUMENTS_PER_SUBMISSION = 5;

const VERIFICATION_TYPES = Object.freeze([
  "identity",
  "background",
]);

const VERIFICATION_STATUSES = Object.freeze([
  "pending",
  "under_review",
  "verified",
  "rejected",
  "requires_resubmission",
  "expired",
  "revoked",
]);

const DOCUMENT_TYPES = Object.freeze({
  identity: Object.freeze([
    "government_id",
    "passport",
    "drivers_license",
    "supporting_document",
  ]),
  background: Object.freeze([
    "background_check",
    "supporting_document",
  ]),
});

const ALLOWED_DOCUMENT_TYPES = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
});

const STATUS_TRANSITIONS = Object.freeze({
  pending: Object.freeze(["under_review"]),
  under_review: Object.freeze([
    "verified",
    "rejected",
    "requires_resubmission",
  ]),
  verified: Object.freeze([
    "expired",
    "revoked",
  ]),
  rejected: Object.freeze([]),
  requires_resubmission: Object.freeze([]),
  expired: Object.freeze([]),
  revoked: Object.freeze([]),
});

// Create an error that the verification controllers can handle.
function verificationError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// Make sure the ID is a valid positive PostgreSQL bigint.
function validateVerificationId(value) {
  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    throw verificationError("Invalid verification ID.");
  }

  if (
    typeof value === "number" &&
    !Number.isSafeInteger(value)
  ) {
    throw verificationError("Invalid verification ID.");
  }

  const id = String(value);

  if (
    !/^[1-9][0-9]{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n
  ) {
    throw verificationError("Invalid verification ID.");
  }

  return id;
}

// Check whether the submission is for identity or background verification.
function validateVerificationType(value) {
  if (!VERIFICATION_TYPES.includes(value)) {
    throw verificationError("Invalid verification type.");
  }

  return value;
}

// Check that the document belongs to the selected verification type.
function validateDocumentType(verificationType, documentType) {
  const type = validateVerificationType(verificationType);

  if (!DOCUMENT_TYPES[type].includes(documentType)) {
    throw verificationError(
      "Invalid document type for this verification."
    );
  }

  return documentType;
}

// Check whether the verification status is supported.
function validateVerificationStatus(value) {
  if (!VERIFICATION_STATUSES.includes(value)) {
    throw verificationError("Invalid verification status.");
  }

  return value;
}

// Prevent unsupported changes to a verification status.
function validateStatusTransition(previousStatus, newStatus) {
  const previous = validateVerificationStatus(previousStatus);
  const next = validateVerificationStatus(newStatus);

  if (!STATUS_TRANSITIONS[previous].includes(next)) {
    throw verificationError(
      "This verification status change is not allowed.",
      409
    );
  }

  return next;
}

// Check the declared file type and actual buffer size.
// File contents must be checked separately before storage.
function validateDocumentMetadata(file) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw verificationError("A document is required.");
  }

  if (
    file.buffer.length === 0 ||
    file.buffer.length > MAX_DOCUMENT_BYTES
  ) {
    throw verificationError(
      "Documents must be between 1 byte and 4 MiB.",
      413
    );
  }

  if (
    typeof file.mimetype !== "string" ||
    !Object.hasOwn(ALLOWED_DOCUMENT_TYPES, file.mimetype)
  ) {
    throw verificationError(
      "Only JPEG, PNG, WebP and PDF files are supported.",
      415
    );
  }

  return {
    mimeType: file.mimetype,
    extension: ALLOWED_DOCUMENT_TYPES[file.mimetype],
    fileSize: file.buffer.length,
  };
}

// Make sure a stored document path belongs to its verification record.
function isOwnedDocumentPath(path, verificationId) {
  let id;

  try {
    id = validateVerificationId(verificationId);
  } catch {
    return false;
  }

  if (
    typeof path !== "string" ||
    !path.startsWith(`${id}/`)
  ) {
    return false;
  }

  const filename = path.slice(id.length + 1);

  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(jpg|png|webp|pdf)$/
    .test(filename);
}

module.exports = {
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENTS_PER_SUBMISSION,
  VERIFICATION_TYPES,
  VERIFICATION_STATUSES,
  DOCUMENT_TYPES,
  ALLOWED_DOCUMENT_TYPES,
  STATUS_TRANSITIONS,
  verificationError,
  validateVerificationId,
  validateVerificationType,
  validateDocumentType,
  validateVerificationStatus,
  validateStatusTransition,
  validateDocumentMetadata,
  isOwnedDocumentPath,
};

"use strict";

const sharp = require("sharp");

const {
  MAX_DOCUMENT_BYTES,
  verificationError,
  validateDocumentMetadata,
} = require("./tutorVerification");

const MAX_IMAGE_PIXELS = 25000000;
const MAX_IMAGE_DIMENSION = 4000;

// Identify supported document formats using their file signatures.
function detectDocumentMimeType(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    return null;
  }

  // JPEG signature.
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }

  // PNG signature.
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(
      Buffer.from([
        0x89, 0x50, 0x4e, 0x47,
        0x0d, 0x0a, 0x1a, 0x0a,
      ])
    )
  ) {
    return "image/png";
  }

  // WebP signature.
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }

  // PDF signature.
  if (
    buffer.length >= 8 &&
    /^%PDF-(1\.[0-7]|2\.0)/.test(
      buffer.toString("ascii", 0, 8)
    )
  ) {
    return "application/pdf";
  }

  return null;
}

// Check basic PDF structure without executing its contents.
function validatePdfStructure(buffer) {
  const detected = detectDocumentMimeType(buffer);

  if (detected !== "application/pdf") {
    throw verificationError(
      "Invalid PDF document.",
      415
    );
  }

  const ending = buffer
    .subarray(Math.max(0, buffer.length - 1024))
    .toString("latin1");

  if (!/%%EOF[\x00\t\n\f\r ]*$/.test(ending)) {
    throw verificationError(
      "The PDF document appears incomplete.",
      415
    );
  }

  return true;
}

// Decode and re-encode images to remove unnecessary metadata.
async function processVerificationImage(buffer, mimeType) {
  let output;

  try {
    const image = sharp(buffer, {
      limitInputPixels: MAX_IMAGE_PIXELS,
      failOn: "warning",
    });

    const metadata = await image.metadata();

    const expectedFormat = {
      "image/jpeg": "jpeg",
      "image/png": "png",
      "image/webp": "webp",
    }[mimeType];

    if (
      !expectedFormat ||
      metadata.format !== expectedFormat ||
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > MAX_IMAGE_PIXELS ||
      (metadata.pages || 1) !== 1
    ) {
      throw verificationError(
        "Unsupported document image.",
        415
      );
    }

    output = await image
      .rotate()
      .resize({
        width: MAX_IMAGE_DIMENSION,
        height: MAX_IMAGE_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({
        quality: 95,
      })
      .toBuffer();

  } catch (error) {
    if (error.statusCode) {
      throw error;
    }

    throw verificationError(
      "The document image could not be processed.",
      415
    );
  }

  if (
    output.length === 0 ||
    output.length > MAX_DOCUMENT_BYTES
  ) {
    throw verificationError(
      "Processed document exceeds 4 MiB.",
      413
    );
  }

  return {
    buffer: output,
    mimeType: "image/webp",
    extension: "webp",
    fileSize: output.length,
  };
}

// Validate the uploaded document before private storage.
async function processVerificationDocument(file) {
  const metadata = validateDocumentMetadata(file);

  const detectedMimeType =
    detectDocumentMimeType(file.buffer);

  if (
    !detectedMimeType ||
    detectedMimeType !== metadata.mimeType
  ) {
    throw verificationError(
      "Document contents do not match the declared file type.",
      415
    );
  }

  // PDF uploads remain disabled until secure PDF
  // processing and malware screening are available.
  if (detectedMimeType === "application/pdf") {
    validatePdfStructure(file.buffer);

    throw verificationError(
      "PDF document uploads are not enabled yet.",
      415
    );
  }

  return processVerificationImage(
    file.buffer,
    detectedMimeType
  );
}

module.exports = {
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_DIMENSION,
  detectDocumentMimeType,
  validatePdfStructure,
  processVerificationImage,
  processVerificationDocument,
};

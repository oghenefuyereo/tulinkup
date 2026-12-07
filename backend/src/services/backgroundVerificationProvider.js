"use strict";

function prepareBackgroundEvidence(method) {
  if (method !== "manual") {
    throw new Error("Unsupported background method.");
  }

  return {
    method: "manual",
    evidenceCode: "sample_document",
    providerStatus: null
  };
}

module.exports = { prepareBackgroundEvidence };

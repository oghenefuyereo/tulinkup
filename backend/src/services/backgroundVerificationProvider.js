"use strict";

// Provider adapter contract. The only implementation currently available is local simulation.
// No network call, paid order, actual personal information or Certn credentials are accepted.
function prepareBackgroundEvidence(method) {
  if (method === "manual") {
    return { method, evidenceCode: "sample_document", providerStatus: null };
  }
  if (method === "certn") {
    return { method, evidenceCode: "sample_clear_report", providerStatus: "Simulated Complete" };
  }
  throw new Error("Unsupported background method.");
}
module.exports = { prepareBackgroundEvidence };

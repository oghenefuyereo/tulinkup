const LABELS = {
  pending: "Pending",
  under_review: "Under review",
  verified: "Approved (sandbox)",
  rejected: "Rejected",
  requires_resubmission: "Resubmission required",
  revoked: "Revoked",
  expired: "Expired",
};

export const backgroundStatusLabel = status => Object.hasOwn(LABELS, status) ? LABELS[status] : "Unknown status";

export function isBackgroundRecord(record) {
  return record?.environment === "test" &&
    record.provider === "manual" &&
    Object.hasOwn(LABELS, record.status) &&
    /^[1-9][0-9]{0,18}$/.test(String(record.id)) &&
    BigInt(record.id) <= 9223372036854775807n &&
    (typeof record.id === "string" || Number.isSafeInteger(record.id));
}

export function isTutorBackgroundStatus(data) {
  if (data?.success !== true || data.environment !== "test" || !Array.isArray(data.verifications)) return false;
  const tutorRecord = record => isBackgroundRecord(record) && record.verification_type === "background";
  if (!data.verifications.every(tutorRecord)) return false;
  if (data.verification === null) return data.verifications.length === 0;
  return tutorRecord(data.verification) && data.verifications.some(record =>
    record.id === data.verification.id && record.status === data.verification.status
  );
}

const REVIEW_RESULT = {
  "start-review": "under_review", approve: "verified", reject: "rejected",
  resubmit: "requires_resubmission", revoke: "revoked", expire: "expired",
};

export function reviewOutcome(response, data, id, action) {
  if (response.status === 401 || response.status === 403) return "denied";
  if (response.status === 409) return "changed";
  if (response.status >= 500 || response.status === 408) return "uncertain";
  if (!response.ok) return "rejected";
  const record = data?.verification;
  return data?.success === true && data.environment === "test" && isBackgroundRecord(record) &&
    String(record.id) === String(id) && record.status === REVIEW_RESULT[action] ? "confirmed" : "uncertain";
}

export function reviewMessage(outcome, current) {
  const status = current ? " Current status: " + backgroundStatusLabel(current.status) + "." : "";
  switch (outcome) {
    case "confirmed": return "Review action saved." + (status || " Refresh the list to view the latest status.");
    case "changed": return "The review changed or this action is no longer available." + status;
    case "denied": return "Administrator review access is required. Sign in again if your session changed.";
    case "rejected": return "The review action could not be completed." + status;
    default: return "The outcome could not be confirmed." + status + (status ? "" : " Refresh before retrying.");
  }
}

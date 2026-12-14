"use strict";

const listeners = new Set();

function notifyStudentPresencePreferenceChanged(studentId) {
  for (const listener of [...listeners]) {
    try {
      listener(String(studentId));
    } catch {
      // A listener must not interrupt a saved preference.
    }
  }
}

function subscribeToStudentPrivacyChanges(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

module.exports = {
  notifyStudentPresencePreferenceChanged,
  subscribeToStudentPrivacyChanges
};

"use strict";

// Questionnaire version 1: five answers and a separate declaration.
const QUESTION_KEYS = Object.freeze([
  "experience", "motivation", "teachingApproach", "professionalBoundaries", "safeguarding"
]);

function invalid() {
  return Object.assign(new Error("Invalid tutor application answers."), { statusCode: 400 });
}

function validateApplicationAnswers(body, submitting = false) {
  if (!body || Object.getPrototypeOf(body) !== Object.prototype ||
      Object.keys(body).length !== 3 || !Object.hasOwn(body, "expectedVersion") || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0 || body.expectedVersion > 2147483647 || !Object.hasOwn(body, "answers") ||
      !Object.hasOwn(body, "declared") || typeof body.declared !== "boolean") throw invalid();
  const answers = body.answers;
  if (!answers || Object.getPrototypeOf(answers) !== Object.prototype ||
      Object.keys(answers).some(key => !QUESTION_KEYS.includes(key))) throw invalid();
  const normalized = {};
  for (const key of QUESTION_KEYS) {
    const value = Object.hasOwn(answers, key) ? answers[key] : "";
    if (typeof value !== "string" || value.length > 2000 || value.includes("\u0000")) throw invalid();
    normalized[key] = value.trim();
    if (submitting && !normalized[key]) throw invalid();
  }
  if (submitting && !body.declared) throw invalid();
  return { answers: normalized, declared: body.declared, expectedVersion: body.expectedVersion };
}
module.exports = { QUESTION_KEYS, validateApplicationAnswers };

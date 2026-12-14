"use strict";

const preferenceKeys = [
  "discoverable",
  "privateAccount",
  "shareAffiliations"
];

function validPreferences(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === preferenceKeys.length &&
    preferenceKeys.every(
      key => typeof value[key] === "boolean"
    )
  );
}

function validStudentId(value) {
  if (
    typeof value === "number" &&
    !Number.isSafeInteger(value)
  ) {
    throw new TypeError("Invalid student ID.");
  }

  const id = String(value ?? "");

  if (
    !/^[1-9]\d{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n
  ) {
    throw new TypeError("Invalid student ID.");
  }

  return id;
}

function createStudentCommunityPreferenceService({
  database
}) {
  function readResult(rows) {
    const result = rows?.[0]?.preferences;

    if (!validPreferences(result)) {
      throw new Error("Invalid community preference result.");
    }

    return {
      discoverable: result.discoverable,
      privateAccount: result.privateAccount,
      shareAffiliations: result.shareAffiliations
    };
  }

  async function get(userId) {
    const { rows } = await database.query(
      `SELECT public.community_get_student_preferences(
        $1::bigint
      ) AS preferences`,
      [validStudentId(userId)]
    );

    return readResult(rows);
  }

  async function update(userId, input) {
    if (!validPreferences(input)) {
      throw new TypeError("Invalid community preferences.");
    }

    const { rows } = await database.query(
      `SELECT public.community_set_student_preferences(
        $1::bigint,
        $2::boolean,
        $3::boolean,
        $4::boolean
      ) AS preferences`,
      [
        validStudentId(userId),
        input.discoverable,
        input.privateAccount,
        input.shareAffiliations
      ]
    );

    return readResult(rows);
  }

  return Object.freeze({ get, update });
}

module.exports = {
  validPreferences,
  createStudentCommunityPreferenceService
};

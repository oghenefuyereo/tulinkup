"use strict";

function validId(value) {
  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    throw new TypeError("Invalid student ID.");
  }

  if (
    typeof value === "number" &&
    !Number.isSafeInteger(value)
  ) {
    throw new TypeError("Invalid student ID.");
  }

  const id = String(value);

  if (
    !/^[1-9]\d{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n
  ) {
    throw new TypeError("Invalid student ID.");
  }

  return id;
}

function createStudentCommunityImageService({
  profiles
}) {
  async function authorize(actor, target) {
    const actorId = validId(actor);
    const targetId = validId(target);

    if (actorId === targetId) {
      return false;
    }

    const profile = await profiles.get(
      actorId,
      targetId
    );

    if (
      !profile ||
      profile.userId !== targetId ||
      profile.canViewDetails !== true
    ) {
      return false;
    }

    if (
      profile.privateAccount === true &&
      profile.outgoingStatus !== "accepted"
    ) {
      return false;
    }

    return true;
  }

  return Object.freeze({ authorize });
}

module.exports = {
  createStudentCommunityImageService
};

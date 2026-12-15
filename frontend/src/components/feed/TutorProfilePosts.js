"use client";

import { useAuth } from "@/context/AuthContext";
import ProfilePosts, {
  PROFILE_POSTS_ENABLED
} from "./ProfilePosts";

export default function TutorProfilePosts({
  authorId,
  owner = false,
}) {
  const { user, loading } = useAuth();

  if (!PROFILE_POSTS_ENABLED) {
    return (
      <p className="text-sm text-[#68758c]">
        Posts are currently unavailable.
      </p>
    );
  }

  if (loading) {
    return (
      <p role="status" className="text-sm text-[#68758c]">
        Loading posts...
      </p>
    );
  }

  if (!user) {
    return (
      <p className="text-sm text-[#68758c]">
        Sign in to view educational posts.
      </p>
    );
  }

  const viewerId = String(user.userId ?? user.id ?? "");

  const validId = value =>
    /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n;

  const eligible =
    ["student", "tutor"].includes(user.role) &&
    !user.verificationRequired &&
    validId(viewerId) &&
    validId(authorId);

  if (!eligible) {
    return (
      <p className="text-sm text-[#68758c]">
        Posts are available to eligible students and tutors.
      </p>
    );
  }

  const isOwner =
    owner === true &&
    user.role === "tutor" &&
    viewerId === authorId;

  if (owner && !isOwner) {
    return (
      <p className="text-sm text-[#68758c]">
        Posts are currently unavailable.
      </p>
    );
  }

  return (
    <ProfilePosts
      key={`${user.role}:${viewerId}:${authorId}:${isOwner}`}
      authorId={authorId}
      owner={isOwner}
      onChanged={() => {
        window.dispatchEvent(
          new CustomEvent("tulinkup:profile-posts-changed", {
            detail: { authorId, viewerId }
          })
        );
      }}
    />
  );
}

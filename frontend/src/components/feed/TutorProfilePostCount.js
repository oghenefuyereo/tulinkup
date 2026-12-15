"use client";

import { useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  PROFILE_POSTS_ENABLED,
  useProfilePostCount
} from "./ProfilePosts";

function validId(value) {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

function Statistic({ count = null }) {
  return (
    <div className="px-1 text-center">
      <p className="text-2xl font-extrabold">
        {count ?? "—"}
      </p>
      <p className="mt-1 text-sm font-semibold">
        Posts
      </p>
    </div>
  );
}

function AuthorizedCount({ authorId, viewerId }) {
  const { count, refresh } =
    useProfilePostCount(authorId, true);

  useEffect(() => {
    function handleChanged(event) {
      if (
        event.detail?.authorId === authorId &&
        event.detail?.viewerId === viewerId
      ) {
        refresh();
      }
    }

    window.addEventListener(
      "tulinkup:profile-posts-changed",
      handleChanged
    );

    window.addEventListener("focus", refresh);

    return () => {
      window.removeEventListener(
        "tulinkup:profile-posts-changed",
        handleChanged
      );

      window.removeEventListener("focus", refresh);
    };
  }, [authorId, viewerId, refresh]);

  return <Statistic count={count} />;
}

export default function TutorProfilePostCount({
  authorId,
  owner = false
}) {
  const { user, loading } = useAuth();

  const viewerId = String(
    user?.userId ?? user?.id ?? ""
  );

  const eligible =
    PROFILE_POSTS_ENABLED &&
    !loading &&
    ["student", "tutor"].includes(user?.role) &&
    !user?.verificationRequired &&
    validId(viewerId) &&
    validId(authorId);

  const validOwner =
    !owner ||
    (user?.role === "tutor" && viewerId === authorId);

  if (!eligible || !validOwner) {
    return <Statistic />;
  }

  return (
    <AuthorizedCount
      key={`${user.role}:${viewerId}:${authorId}`}
      authorId={authorId}
      viewerId={viewerId}
    />
  );
}

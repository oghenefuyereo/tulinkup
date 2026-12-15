"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CommunityPostComposer,
  CommunityPostFeed
} from "./CommunityPosts";

export const PROFILE_POSTS_ENABLED =
  process.env.NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED === "true";

const educationalEnabled =
  PROFILE_POSTS_ENABLED &&
  process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED === "true" &&
  process.env.NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED === "true";

const videoEnabled =
  educationalEnabled &&
  process.env.NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED === "true";

function validAuthorId(authorId) {
  return (
    typeof authorId === "string" &&
    /^[1-9][0-9]{0,18}$/.test(authorId) &&
    BigInt(authorId) <= 9223372036854775807n
  );
}

export function useProfilePostCount(authorId, enabled = true) {
  const [state, setState] = useState({
    authorId: null,
    count: null,
  });

  const [revision, setRevision] = useState(0);

  const refresh = useCallback(() => {
    setRevision(value => value + 1);
  }, []);

  useEffect(() => {
    if (
      !enabled ||
      !PROFILE_POSTS_ENABLED ||
      !validAuthorId(authorId)
    ) {
      return;
    }

    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch(
          `/api/community/posts/count?authorId=${encodeURIComponent(authorId)}`,
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const data = await response.json();

        if (!controller.signal.aborted) {
          setState({
            authorId,
            count:
              response.ok &&
              data.success === true &&
              Number.isSafeInteger(data.count) &&
              data.count >= 0
                ? data.count
                : null,
          });
        }
      } catch {
        if (!controller.signal.aborted) {
          setState({ authorId, count: null });
        }
      }
    }

    load();

    return () => controller.abort();
  }, [authorId, enabled, revision]);

  return {
    count:
      enabled && state.authorId === authorId
        ? state.count
        : null,
    refresh,
  };
}

export default function ProfilePosts({
  authorId,
  owner = false,
  onChanged,
}) {
  const [revision, setRevision] = useState(0);

  if (!PROFILE_POSTS_ENABLED || !validAuthorId(authorId)) {
    return (
      <p className="text-sm text-[#68758c]">
        Posts are currently unavailable.
      </p>
    );
  }

  return (
    <div className="min-w-0 space-y-5">
      {owner && (
        <div className="rounded-xl border border-[#e5e9f0] p-4">
          <CommunityPostComposer
            educationalEnabled={educationalEnabled}
            videoEnabled={videoEnabled}
            onCreated={() => {
              setRevision(value => value + 1);
              onChanged?.();
            }}
          />
        </div>
      )}

      <CommunityPostFeed
        key={`${authorId}:${owner}`}
        authorId={authorId}
        headingOverride={owner ? "My posts" : "Posts"}
        emptyMessage={
          owner
            ? "Share something educational with the community."
            : "No posts are currently visible to you."
        }
        educationalEnabled={educationalEnabled}
        videoEnabled={videoEnabled}
        revision={revision}
        onPostsChanged={onChanged}
      />
    </div>
  );
}

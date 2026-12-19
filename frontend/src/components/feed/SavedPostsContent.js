"use client";

import Link from "next/link";
import {
  useState,
  useRef,
  useEffect,
  useCallback
} from "react";

import { useAuth } from "@/context/AuthContext";
import { PostCard } from "./CommunityPosts";
import { useSharingStatuses, targetKey } from "./useRepostPresentation";
import useSavedPostStates from "./useSavedPostStates";

import {
  SAVED_POSTS_ENABLED,
  SAVED_POSTS_CHANGED,
  validSavedPostId,
  listSavedPosts
} from "@/lib/communitySavedPostsClient";

const filters = [
  { label: "All", value: null },
  { label: "Posts", value: "text" },
  { label: "Questions", value: "question" },
  { label: "Resources", value: "resource" },
  { label: "Videos", value: "video" }
];

const buttonClass =
  "rounded-full border border-[#dce3ee] bg-white px-4 py-2 text-sm font-bold text-[#26469b] hover:bg-[#edf1fa] disabled:opacity-50";

function SavedPostsCollection({ viewerId, postType }) {
  const [posts, setPosts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState(null);

  const activeRequest = useRef(null);

  const bookmarks = useSavedPostStates({
    viewerId,
    postIds: posts.map(post => String(post.postId)),
    enabled: true
  });

  const sharingStates = useSharingStatuses(posts.filter(post=>post.visibility==="community").map(post=>({kind:"post",id:post.postId})),true,viewerId);

  const mutationPending = Object.values(
    bookmarks.pending
  ).some(Boolean);

  const mutationPendingRef = useRef(false);

  useEffect(() => {
    mutationPendingRef.current = mutationPending;
  }, [mutationPending]);

  const load = useCallback(async (nextCursor = null) => {
    if (mutationPendingRef.current) return;
    activeRequest.current?.abort();

    const controller = new AbortController();

    activeRequest.current = controller;

    setLoading(true);
    setError("");

    if (!nextCursor) {
      setPosts([]);
      setCursor(null);
      setEditingId(null);
    }

    try {
      const result = await listSavedPosts({
        postType,
        cursor: nextCursor,
        limit: 20,
        signal: controller.signal
      });

      if (
        controller.signal.aborted ||
        activeRequest.current !== controller
      ) {
        return;
      }

      setPosts(previous => {
        if (!nextCursor) return result.posts;

        const merged = new Map(
          previous.map(post => [post.postId, post])
        );

        for (const post of result.posts) {
          merged.set(post.postId, post);
        }

        return [...merged.values()];
      });

      setCursor(
        result.hasMore ? result.nextCursor : null
      );
    } catch (requestError) {
      if (
        controller.signal.aborted ||
        activeRequest.current !== controller
      ) {
        return;
      }

      if ([401, 403, 404].includes(requestError.status)) {
        setPosts([]);
        setCursor(null);
      }

      setError(
        requestError.message ||
        "Unable to load your saved posts."
      );
    } finally {
      if (
        !controller.signal.aborted &&
        activeRequest.current === controller
      ) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  }, [postType]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);

    return () => {
      clearTimeout(timer);
      activeRequest.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    function onBookmarkChanged(event) {
      const detail = event.detail;

      if (
        detail?.viewerId !== viewerId ||
        !validSavedPostId(detail?.postId) ||
        typeof detail?.saved !== "boolean"
      ) {
        return;
      }

      if (!detail.saved) {
        activeRequest.current?.abort();
        activeRequest.current = null;

        setPosts(previous =>
          previous.filter(
            post => post.postId !== detail.postId
          )
        );

        setLoading(false);
      } else {
        void load();
      }
    }

    window.addEventListener(
      SAVED_POSTS_CHANGED,
      onBookmarkChanged
    );

    return () => {
      window.removeEventListener(
        SAVED_POSTS_CHANGED,
        onBookmarkChanged
      );
    };
  }, [viewerId, load]);

  useEffect(() => {
    function revalidate() {
      if (document.visibilityState === "visible") {
        void load();
      }
    }

    window.addEventListener("focus", revalidate);

    document.addEventListener(
      "visibilitychange",
      revalidate
    );

    return () => {
      window.removeEventListener("focus", revalidate);

      document.removeEventListener(
        "visibilitychange",
        revalidate
      );
    };
  }, [load]);

  return (
    <section
      aria-label="Your saved content"
      aria-busy={loading}
      className="min-w-0 space-y-4"
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold text-[#68758c]">
          Recently saved
        </p>

        <button
          type="button"
          disabled={loading || mutationPending}
          onClick={() => load()}
          className={buttonClass}
        >
          Refresh
        </button>
      </div>

      {bookmarks.error && (
        <div className="panel space-y-2 p-4">
          <p role="status" className="text-sm text-[#68758c]">
            {bookmarks.error}
          </p>

          <button
            type="button"
            onClick={bookmarks.retry}
            className={buttonClass}
          >
            Retry bookmarks
          </button>
        </div>
      )}

      {posts.map(post => {
        const id = String(post.postId);

        const known = Object.hasOwn(
          bookmarks.statuses,
          id
        );

        // Fail closed until the server confirms access
        // and the current saved state.
        if (!known || bookmarks.statuses[id] !== true) {
          return null;
        }

        return (
          <PostCard
            key={id}
            post={post}
            sharingStatus={sharingStates[targetKey("post",id)]}
            educationalEnabled={true}
            editing={editingId === id}
            onEdit={() => setEditingId(id)}
            onCancelEdit={() => setEditingId(null)}
            onChanged={() => load()}
            bookmark={{
              enabled: bookmarks.enabled,
              saved: bookmarks.statuses[id],
              pending: Boolean(bookmarks.pending[id]),
              loading: bookmarks.loading && !known,
              error: bookmarks.errors[id] || "",
              onToggle: async () => {
                if (bookmarks.statuses[id] !== true) {
                  return;
                }

                const changed = await bookmarks.toggle(id);

                if (changed) {
                  setPosts(previous =>
                    previous.filter(
                      item => String(item.postId) !== id
                    )
                  );
                }
              }
            }}
          />
        );
      })}

      {(loading || bookmarks.loading) && (
        <p
          role="status"
          className="panel p-5 text-sm text-[#68758c]"
        >
          Loading saved posts...
        </p>
      )}

      {error && (
        <div className="panel space-y-3 p-5">
          <p role="alert" className="text-sm text-[#68758c]">
            {error}
          </p>

          <button
            type="button"
            onClick={() => load()}
            className={buttonClass}
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && posts.length === 0 && (
        <div className="panel space-y-3 p-8 text-center">
          <h2 className="font-extrabold text-[#17233d]">
            {postType
              ? "No saved content in this category"
              : "No saved posts yet"}
          </h2>

          <p className="text-sm leading-6 text-[#68758c]">
            Save useful posts, questions, resources and
            educational videos from your Learning Feed.
          </p>

          <Link
            href="/"
            className="inline-block rounded-full bg-[#26469b] px-5 py-2.5 text-sm font-bold text-white"
          >
            Explore Learning Feed
          </Link>
        </div>
      )}

      {cursor && !loading && !error &&
        !bookmarks.loading && !mutationPending && (
        <button
          type="button"
          onClick={() => load(cursor)}
          className={`${buttonClass} w-full`}
        >
          Load more
        </button>
      )}
    </section>
  );
}

function SavedPostsAccount({ viewerId }) {
  const [postType, setPostType] = useState(null);

  return (
    <section
      aria-label="Saved posts"
      className="min-w-0 space-y-5"
    >
      <div className="panel space-y-3 p-5">
        <div className="flex items-center gap-3">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="h-7 w-7 shrink-0 text-[#26469b]"
          >
            <path d="M6 4h12v17l-6-4-6 4z" />
          </svg>

          <h1 className="text-2xl font-extrabold text-[#17233d]">
            Saved posts
          </h1>
        </div>

        <p className="text-sm leading-6 text-[#68758c]">
          Keep useful learning content in one place.
        </p>

        <p className="text-xs font-semibold text-[#68758c]">
          Your saved collection is private. Only you can see it.
        </p>
      </div>

      <div
        role="group"
        aria-label="Filter saved posts"
        className="flex flex-wrap gap-2 max-lg:flex-nowrap max-lg:overflow-x-auto"
      >
        {filters.map(filter => (
          <button
            key={filter.label}
            type="button"
            aria-pressed={postType === filter.value}
            onClick={() => setPostType(filter.value)}
            className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-2 text-sm font-bold transition-colors ${
              postType === filter.value
                ? "border-[#26469b] bg-[#26469b] text-white"
                : "border-[#dce3ee] bg-white text-[#68758c] hover:border-[#26469b] hover:text-[#26469b]"
            }`}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <SavedPostsCollection
        key={postType || "all"}
        viewerId={viewerId}
        postType={postType}
      />
    </section>
  );
}

export default function SavedPostsContent() {
  const { user, loading } = useAuth();

  const viewerId = String(
    user?.userId ?? user?.id ?? ""
  );

  if (loading) {
    return (
      <p role="status" className="panel p-5 text-sm text-[#68758c]">
        Loading your account...
      </p>
    );
  }

  if (
    !SAVED_POSTS_ENABLED ||
    !["student", "tutor"].includes(user?.role) ||
    user?.verificationRequired ||
    !validSavedPostId(viewerId)
  ) {
    return (
      <div className="panel space-y-3 p-6">
        <h1 className="text-xl font-extrabold text-[#17233d]">
          Saved posts
        </h1>

        <p className="text-sm text-[#68758c]">
          Saved posts are currently unavailable for your account.
        </p>

        <Link href="/" className="text-sm font-bold text-[#26469b]">
          Return to Home
        </Link>
      </div>
    );
  }

  return (
    <SavedPostsAccount
      key={`${user.role}:${viewerId}`}
      viewerId={viewerId}
    />
  );
}

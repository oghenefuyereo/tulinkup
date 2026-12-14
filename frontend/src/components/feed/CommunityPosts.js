"use client";

import {
  useState,
  useEffect,
  useCallback,
  useRef
} from "react";

import { UserAvatar } from "@/components/UserAvatar";
import CommunityStudentAvatar from "@/components/community/CommunityStudentAvatar";

import CommunityPostInteractions from "./CommunityPostInteractions";

const interactionsEnabled =
  process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED === "true";

const API = "/api/community/posts";

const visibilityLabels = {
  community: "Community",
  followers: "Followers",
  only_me: "Only me"
};

const primaryButton =
  "rounded-full bg-[#26469b] px-5 py-2 text-sm font-bold text-white disabled:opacity-50";

const secondaryButton =
  "rounded-full border border-[#dce3ee] px-4 py-2 text-sm font-bold text-[#26469b] disabled:opacity-50";

async function request(path = "", options = {}) {
  const response = await fetch(`${API}${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...options
  });

  const data = await response.json();

  if (!response.ok || data.success !== true) {
    const error = new Error(
      data.message || "Unable to complete request."
    );

    error.status = response.status;

    throw error;
  }

  return data;
}

function PostEditor({
  initialContent = "",
  initialVisibility = "followers",
  submitLabel = "Post",
  onSubmit,
  onCancel
}) {
  const [content, setContent] =
    useState(initialContent);

  const [visibility, setVisibility] =
    useState(initialVisibility);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  const length = Array.from(content).length;

  async function submit(event) {
    event.preventDefault();

    if (
      submitting.current ||
      !content.trim() ||
      length > 5000
    ) return;

    submitting.current = true;
    setBusy(true);
    setError("");

    try {
      await onSubmit({
        content: content.trim(),
        visibility
      });
    } catch (error) {
      setError(error.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="sr-only" htmlFor={
        submitLabel === "Post"
          ? "new-post-content"
          : "edit-post-content"
      }>
        Educational post
      </label>

      <textarea
        id={
          submitLabel === "Post"
            ? "new-post-content"
            : "edit-post-content"
        }
        autoFocus
        value={content}
        disabled={busy}
        onChange={event =>
          setContent(event.target.value)
        }
        placeholder="Share something educational..."
        rows={5}
        className="w-full resize-y rounded-xl border border-[#dce3ee] p-4 text-sm leading-6 text-[#17233d] outline-none focus:border-[#26469b]"
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="text-xs font-semibold text-[#68758c]">
          Visibility

          <select
            value={visibility}
            disabled={busy}
            onChange={event =>
              setVisibility(event.target.value)
            }
            className="ml-2 rounded-lg border border-[#dce3ee] bg-white px-3 py-2 text-sm text-[#17233d]"
          >
            {Object.entries(visibilityLabels).map(
              ([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              )
            )}
          </select>
        </label>

        <span className={
          length > 5000
            ? "text-xs text-red-600"
            : "text-xs text-[#68758c]"
        }>
          {length}/5000
        </span>
      </div>

      <p className="text-xs leading-5 text-[#68758c]">
        {visibility === "only_me"
          ? "Only you can see this post."
          : visibility === "followers"
            ? "Visible to your approved followers."
            : "Visible to eligible Community members, subject to your account privacy settings."}
      </p>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className={secondaryButton}
        >
          Cancel
        </button>

        <button
          type="submit"
          disabled={
            busy || !content.trim() || length > 5000
          }
          className={primaryButton}
        >
          {busy ? "Saving..." : submitLabel}
        </button>
      </div>
    </form>
  );
}

export function CommunityPostComposer({
  onCreated
}) {
  const [expanded, setExpanded] = useState(false);

  async function createPost(body) {
    await request("", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });

    setExpanded(false);
    onCreated();
  }

  return (
    <div className="mt-5">
      {expanded ? (
        <PostEditor
          onSubmit={createPost}
          onCancel={() => setExpanded(false)}
        />
      ) : (
        <div className="flex items-center gap-3">
          <UserAvatar size={44} />

          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="min-w-0 flex-1 rounded-full border border-[#dce3ee] bg-[#f7f9fd] px-4 py-3 text-left text-sm text-[#68758c] hover:border-[#26469b]"
          >
            Share something educational...
          </button>
        </div>
      )}
    </div>
  );
}

function PostCard({
  post,
  editing,
  onEdit,
  onCancelEdit,
  onChanged
}) {
  const [confirmDelete, setConfirmDelete] =
    useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const deleting = useRef(false);

  async function updatePost(body) {
    await request(`/${post.postId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });

    onCancelEdit();
    onChanged();
  }

  async function deletePost() {
    if (deleting.current) return;

    deleting.current = true;
    setBusy(true);
    setError("");

    try {
      await request(`/${post.postId}`, {
        method: "DELETE"
      });

      onChanged();
    } catch (error) {
      setError(error.message);
    } finally {
      deleting.current = false;
      setBusy(false);
    }
  }

  return (
    <article className="panel min-w-0 space-y-4 p-4 sm:p-5">
      <header className="flex items-start gap-3">
        {post.isOwner ? (
          <UserAvatar size={44} />
        ) : (
          <CommunityStudentAvatar
            userId={post.authorId}
            displayName={post.authorName}
            allowImage={false}
            size={44}
          />
        )}

        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-bold text-[#17233d]">
            {post.authorName}
          </p>

          <p className="mt-1 text-xs leading-5 text-[#68758c]">
            <time dateTime={post.createdAt}>
              {new Date(post.createdAt).toLocaleString()}
            </time>

            {" · "}
            {visibilityLabels[post.visibility]}

            {post.editedAt ? " · Edited" : ""}
          </p>
        </div>
      </header>

      {editing ? (
        <PostEditor
          initialContent={post.content}
          initialVisibility={post.visibility}
          submitLabel="Save changes"
          onSubmit={updatePost}
          onCancel={onCancelEdit}
        />
      ) : (
        <p className="whitespace-pre-wrap break-words text-sm leading-7 text-[#17233d] [overflow-wrap:anywhere]">
          {post.content}
        </p>
      )}

      {post.isOwner && !editing && (
        <div className="flex flex-wrap gap-2 border-t border-[#e7eaf1] pt-3">
          {confirmDelete ? (
            <>
              <p className="w-full text-sm text-[#68758c]">
                Delete this post? It will no longer appear in the feed.
              </p>

              <button
                type="button"
                disabled={busy}
                onClick={deletePost}
                className="rounded-full bg-red-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {busy ? "Deleting..." : "Confirm delete"}
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
                className={secondaryButton}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onEdit}
                className={secondaryButton}
              >
                Edit
              </button>

              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="px-4 py-2 text-sm font-semibold text-red-600"
              >
                Delete
              </button>
            </>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {interactionsEnabled && !editing && (
        <CommunityPostInteractions
          key={`${post.postId}:${post.editedAt || ""}:${post.visibility}`}
          postId={post.postId}
        />
      )}
    </article>
  );
}

export function CommunityPostFeed({ revision }) {
  const [posts, setPosts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [refresh, setRefresh] = useState(0);

  const activeRequest = useRef(null);

  const load = useCallback(async (nextCursor = null) => {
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

    const params = new URLSearchParams({
      limit: "10"
    });

    if (nextCursor) {
      params.set(
        "beforeCreatedAt",
        nextCursor.createdAt
      );

      params.set("beforeId", nextCursor.postId);
    }

    try {
      const data = await request(`?${params}`, {
        signal: controller.signal
      });

      if (controller.signal.aborted) return;

      setPosts(previous => {
        const combined = nextCursor
          ? [...previous, ...data.posts]
          : data.posts;

        return Array.from(
          new Map(
            combined.map(post => [post.postId, post])
          ).values()
        );
      });

      setCursor(
        data.hasMore ? data.nextCursor : null
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(error.message);
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => load(), 0);

    return () => {
      clearTimeout(timer);
      activeRequest.current?.abort();
    };
  }, [load, revision, refresh]);

  function reload() {
    setRefresh(value => value + 1);
  }

  return (
    <section
      aria-label="Community posts"
      aria-busy={loading}
      className="min-w-0 space-y-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold text-[#17233d]">
          Community posts
        </h2>

        <button
          type="button"
          disabled={loading}
          onClick={reload}
          className="text-sm font-bold text-[#26469b] disabled:opacity-50"
        >
          Refresh
        </button>
      </div>

      {posts.map(post => (
        <PostCard
          key={post.postId}
          post={post}
          editing={editingId === post.postId}
          onEdit={() => setEditingId(post.postId)}
          onCancelEdit={() => setEditingId(null)}
          onChanged={reload}
        />
      ))}

      {loading && (
        <p role="status" className="panel p-5 text-sm text-[#68758c]">
          Loading Community posts...
        </p>
      )}

      {error && (
        <div className="panel space-y-3 p-5">
          <p role="alert" className="text-sm text-[#68758c]">
            {error}
          </p>

          <button
            type="button"
            onClick={reload}
            className={secondaryButton}
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && posts.length === 0 && (
        <div className="panel p-6 text-center">
          <p className="text-sm font-bold text-[#17233d]">
            No Community posts yet
          </p>

          <p className="mt-2 text-sm text-[#68758c]">
            Share something educational or connect with other learners.
          </p>
        </div>
      )}

      {cursor && !loading && !error && (
        <button
          type="button"
          onClick={() => load(cursor)}
          className={`${secondaryButton} w-full`}
        >
          Load more posts
        </button>
      )}
    </section>
  );
}

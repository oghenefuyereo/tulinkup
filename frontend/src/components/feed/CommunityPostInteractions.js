"use client";

import {
  useState,
  useEffect,
  useCallback,
  useRef
} from "react";

import { UserAvatar } from "@/components/UserAvatar";
import CommunityStudentAvatar from "@/components/community/CommunityStudentAvatar";

const REACTIONS = [
  { type: "like", emoji: "👍", label: "Like" },
  { type: "love", emoji: "❤️", label: "Love" },
  { type: "well_done", emoji: "👏", label: "Well done" },
  { type: "insightful", emoji: "💡", label: "Insightful" },
  { type: "celebrate", emoji: "🎉", label: "Celebrate" },
  {
    type: "thought_provoking",
    emoji: "🤔",
    label: "Thought-provoking"
  }
];

const actionClass =
  "rounded-lg px-3 py-2 text-xs font-semibold text-[#26469b] hover:bg-[#f0f4fb] disabled:opacity-50";

async function request(postId, path, options = {}) {
  const response = await fetch(
    `/api/community/posts/${postId}/${path}`,
    {
      credentials: "same-origin",
      cache: "no-store",
      ...options
    }
  );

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

function jsonRequest(method, body) {
  return {
    method,
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  };
}

function CommentEditor({
  initialContent = "",
  placeholder = "Write a comment...",
  submitLabel = "Post",
  onSubmit,
  onCancel,
  disabled = false
}) {
  const [content, setContent] = useState(initialContent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  const length = Array.from(content).length;

  async function submit(event) {
    event.preventDefault();

    if (
      disabled ||
      submitting.current ||
      !content.trim() ||
      length > 2000
    ) return;

    submitting.current = true;
    setBusy(true);
    setError("");

    try {
      await onSubmit(content.trim());
      setContent("");
    } catch (error) {
      setError(error.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="min-w-0 space-y-2">
      <textarea
        aria-label={placeholder}
        placeholder={placeholder}
        value={content}
        disabled={busy || disabled}
        rows={2}
        onChange={event => setContent(event.target.value)}
        className="w-full resize-y rounded-xl border border-[#dce3ee] bg-[#f7f9fd] px-4 py-3 text-sm text-[#17233d] outline-none focus:border-[#26469b]"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={
          length > 2000
            ? "text-xs text-red-600"
            : "text-xs text-[#68758c]"
        }>
          {length}/2000
        </span>

        <div className="flex gap-2">
          {onCancel && (
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className={actionClass}
            >
              Cancel
            </button>
          )}

          <button
            type="submit"
            disabled={
              disabled ||
              busy ||
              !content.trim() ||
              length > 2000
            }
            className="rounded-full bg-[#26469b] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            {busy ? "Saving..." : submitLabel}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </form>
  );
}

function CommentCard({
  postId,
  comment,
  mutate,
  revision,
  busy,
  isReply = false
}) {
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [showReplies, setShowReplies] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  async function editComment(content) {
    await mutate(
      `comments/${comment.commentId}`,
      jsonRequest("PATCH", { content })
    );

    setEditing(false);
  }

  async function replyToComment(content) {
    await mutate(
      "comments",
      jsonRequest("POST", {
        content,
        parentCommentId: comment.commentId
      })
    );

    setReplying(false);
    setShowReplies(true);
  }

  async function deleteComment() {
    setError("");

    try {
      await mutate(
        `comments/${comment.commentId}`,
        { method: "DELETE" }
      );

      setConfirmDelete(false);
    } catch (error) {
      setError(error.message);
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-start gap-2">
        {comment.isOwner ? (
          <UserAvatar size={32} />
        ) : (
          <CommunityStudentAvatar
            userId={comment.authorId}
            displayName={comment.authorName}
            allowImage={false}
            size={32}
          />
        )}

        <div className="min-w-0 flex-1">
          <div className="rounded-2xl bg-[#f3f6fb] px-4 py-3">
            <p className="break-words text-xs font-bold text-[#17233d]">
              {comment.authorName}
            </p>

            {editing ? (
              <CommentEditor
                initialContent={comment.content}
                placeholder="Edit comment"
                submitLabel="Save"
                disabled={busy}
                onSubmit={editComment}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[#17233d] [overflow-wrap:anywhere]">
                {comment.content}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {!isReply && !editing && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setReplying(value => !value)}
                className={actionClass}
              >
                Reply
              </button>
            )}

            {comment.isOwner && !editing && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditing(true)}
                  className={actionClass}
                >
                  Edit
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                  className="px-3 py-2 text-xs font-semibold text-red-600 disabled:opacity-50"
                >
                  Delete
                </button>
              </>
            )}

            <time
              dateTime={comment.createdAt}
              className="text-[11px] text-[#68758c]"
            >
              {new Date(comment.createdAt).toLocaleString()}
              {comment.editedAt ? " · Edited" : ""}
            </time>
          </div>

          {confirmDelete && (
            <div className="space-y-2 rounded-lg border border-red-100 p-3">
              <p className="text-xs text-[#68758c]">
                Delete this comment?
              </p>

              <button
                type="button"
                disabled={busy}
                onClick={deleteComment}
                className="rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                Confirm delete
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
                className={actionClass}
              >
                Cancel
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-red-600">
              {error}
            </p>
          )}

          {replying && !isReply && (
            <CommentEditor
              placeholder="Write a reply..."
              submitLabel="Reply"
              disabled={busy}
              onSubmit={replyToComment}
              onCancel={() => setReplying(false)}
            />
          )}

          {!isReply && (
            <>
              {(comment.replyCount > 0 || showReplies) && (
                <button
                  type="button"
                  onClick={() => setShowReplies(value => !value)}
                  className={actionClass}
                >
                  {showReplies
                    ? "Hide replies"
                    : `View ${comment.replyCount} ${
                        comment.replyCount === 1
                          ? "reply"
                          : "replies"
                      }`}
                </button>
              )}

              {showReplies && (
                <div className="mt-2 border-l-2 border-[#dce3ee] pl-3">
                  <CommentList
                    postId={postId}
                    parentCommentId={comment.commentId}
                    mutate={mutate}
                    revision={revision}
                    busy={busy}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function CommentList({
  postId,
  parentCommentId = null,
  mutate,
  revision,
  busy
}) {
  const [comments, setComments] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const activeRequest = useRef(null);

  const load = useCallback(async (nextCursor = null) => {
    activeRequest.current?.abort();

    const controller = new AbortController();
    activeRequest.current = controller;

    setLoading(true);
    setError("");

    const params = new URLSearchParams({
      limit: "10"
    });

    if (parentCommentId) {
      params.set("parentCommentId", parentCommentId);
    }

    if (nextCursor) {
      params.set("beforeId", nextCursor.commentId);
      params.set("beforeCreatedAt", nextCursor.createdAt);
    }

    try {
      const data = await request(
        postId,
        `comments?${params}`,
        { signal: controller.signal }
      );

      if (controller.signal.aborted) return;

      setComments(previous => {
        const combined = nextCursor
          ? [...previous, ...data.comments]
          : data.comments;

        return Array.from(
          new Map(
            combined.map(comment => [
              comment.commentId,
              comment
            ])
          ).values()
        );
      });

      setCursor(
        data.hasMore ? data.nextCursor : null
      );

    } catch (error) {
      if (!controller.signal.aborted) {
        setComments([]);
        setCursor(null);
        setError(error.message);
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [postId, parentCommentId]);

  useEffect(() => {
    const timer = setTimeout(() => load(), 0);

    return () => {
      clearTimeout(timer);
      activeRequest.current?.abort();
    };
  }, [load, revision]);

  return (
    <div className="min-w-0 space-y-4">
      {loading && (
        <p role="status" className="text-xs text-[#68758c]">
          Loading {parentCommentId ? "replies" : "comments"}...
        </p>
      )}

      {comments.map(comment => (
        <CommentCard
          key={comment.commentId}
          postId={postId}
          comment={comment}
          mutate={mutate}
          revision={revision}
          busy={busy || loading}
          isReply={parentCommentId !== null}
        />
      ))}

      {!loading && !error && comments.length === 0 && (
        <p className="text-xs text-[#68758c]">
          {parentCommentId
            ? "No replies yet."
            : "Be the first to comment."}
        </p>
      )}

      {error && (
        <div>
          <p role="alert" className="text-xs text-red-600">
            {error}
          </p>

          <button
            type="button"
            onClick={() => load()}
            className={actionClass}
          >
            Try again
          </button>
        </div>
      )}

      {cursor && !loading && !error && (
        <button
          type="button"
          onClick={() => load(cursor)}
          className={actionClass}
        >
          Load more {parentCommentId ? "replies" : "comments"}
        </button>
      )}
    </div>
  );
}

export default function CommunityPostInteractions({
  postId
}) {
  const [summary, setSummary] = useState(null);
  const [showReactions, setShowReactions] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [refresh, setRefresh] = useState(0);

  const mutating = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    request(postId, "interactions", {
      signal: controller.signal
    }).then(data => {
      if (!controller.signal.aborted) {
        setSummary(data);
        setError("");
      }
    }).catch(error => {
      if (!controller.signal.aborted) {
        setSummary(null);
        setError(error.message);
      }
    });

    return () => controller.abort();
  }, [postId, refresh]);

  async function mutate(path, options) {
    if (mutating.current) {
      throw new Error("Please wait for the current action.");
    }

    mutating.current = true;
    setBusy(true);
    setError("");

    try {
      const data = await request(postId, path, options);

      if (data.summary) {
        setSummary(data.summary);
      } else if (typeof data.reactionCount === "number") {
        setSummary(data);
      }

      if (path.startsWith("comments")) {
        setRevision(value => value + 1);
      }

      return data;
    } catch (error) {
      if ([401, 403, 404].includes(error.status)) {
        setError(error.message);
        setSummary(null);
        setShowComments(false);
        setShowReactions(false);
      }

      throw error;
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  }

  async function react(type) {
    if (!summary) return;

    try {
      await mutate(
        "reaction",
        summary.myReaction === type
          ? { method: "DELETE" }
          : jsonRequest("PUT", { reactionType: type })
      );

      setShowReactions(false);
    } catch (error) {
      setError(error.message);
    }
  }

  async function createComment(content) {
    await mutate(
      "comments",
      jsonRequest("POST", {
        content,
        parentCommentId: null
      })
    );
  }

  const selected = REACTIONS.find(
    reaction => reaction.type === summary?.myReaction
  );

  if (!summary) {
    return (
      <div className="border-t border-[#e7eaf1] pt-3">
        {error ? (
          <>
            <p role="alert" className="text-xs text-[#68758c]">
              {error}
            </p>

            <button
              type="button"
              onClick={() => setRefresh(value => value + 1)}
              className={actionClass}
            >
              Try again
            </button>
          </>
        ) : (
          <p role="status" className="text-xs text-[#68758c]">
            Loading interactions...
          </p>
        )}
      </div>
    );
  }

  return (
    <section
      aria-label="Post interactions"
      aria-busy={busy}
      className="min-w-0 space-y-3 border-t border-[#e7eaf1] pt-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#68758c]">
        <div className="flex flex-wrap items-center gap-1">
          {REACTIONS.filter(
            reaction => summary.reactions[reaction.type] > 0
          ).map(reaction => (
            <span
              key={reaction.type}
              title={`${reaction.label}: ${summary.reactions[reaction.type]}`}
            >
              {reaction.emoji}
            </span>
          ))}

          <span>
            {summary.reactionCount} {
              summary.reactionCount === 1
                ? "reaction"
                : "reactions"
            }
          </span>
        </div>

        <button
          type="button"
          aria-expanded={showComments}
          onClick={() => setShowComments(value => !value)}
          className="hover:underline"
        >
          {summary.commentCount} {
            summary.commentCount === 1
              ? "comment"
              : "comments"
          }
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 border-y border-[#e7eaf1] py-1">
        <button
          type="button"
          disabled={busy}
          aria-expanded={showReactions}
          onClick={() => setShowReactions(value => !value)}
          className={`${actionClass} ${
            selected ? "bg-[#eaf0ff]" : ""
          }`}
        >
          {selected
            ? `${selected.emoji} ${selected.label}`
            : "👍 Like"}
        </button>

        <button
          type="button"
          aria-expanded={showComments}
          onClick={() => setShowComments(value => !value)}
          className={actionClass}
        >
          Comment
        </button>
      </div>

      {showReactions && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {REACTIONS.map(reaction => (
            <button
              type="button"
              key={reaction.type}
              disabled={busy}
              aria-pressed={
                summary.myReaction === reaction.type
              }
              onClick={() => react(reaction.type)}
              className={`min-w-0 rounded-xl border p-2 text-center disabled:opacity-50 ${
                summary.myReaction === reaction.type
                  ? "border-[#26469b] bg-[#eaf0ff]"
                  : "border-[#e7eaf1] hover:bg-[#f3f6fb]"
              }`}
            >
              <span className="block text-2xl">
                {reaction.emoji}
              </span>

              <span className="mt-1 block break-words text-[10px] font-semibold text-[#17233d]">
                {reaction.label}
              </span>
            </button>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}

      {showComments && (
        <div className="space-y-4">
          <div className="flex items-start gap-2">
            <UserAvatar size={32} />

            <div className="min-w-0 flex-1">
              <CommentEditor
                onSubmit={createComment}
                disabled={busy}
              />
            </div>
          </div>

          <CommentList
            postId={postId}
            mutate={mutate}
            revision={revision}
            busy={busy}
          />
        </div>
      )}
    </section>
  );
}

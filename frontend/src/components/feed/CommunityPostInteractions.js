"use client";

import {
  useState,
  useEffect,
  useCallback,
  useRef
} from "react";

import { UserAvatar } from "@/components/UserAvatar";
import CommunityStudentAvatar from "@/components/community/CommunityStudentAvatar";
import { FeedIcon, RelativeTime, OwnerActions } from "./CommunityPostUI";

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
    <form onSubmit={submit} className="min-w-0 space-y-1">
      <div className="flex min-w-0 items-end gap-2 rounded-[24px] border border-[#e5e9f0] bg-[#f5f7fa] p-1.5 pl-3 focus-within:border-[#26469b]">
        <textarea
          aria-label={placeholder}
          placeholder={placeholder}
          value={content}
          disabled={busy || disabled}
          rows={1}
          onChange={event => setContent(event.target.value)}
          className="min-h-9 max-h-40 min-w-0 flex-1 resize-y border-0 bg-transparent py-2 text-sm leading-5 text-[#17233d] placeholder:text-[#68758c] focus:shadow-none"
        />

        <button
          type="submit"
          aria-label={submitLabel === "Post" ? "Send comment" : submitLabel}
          title={submitLabel === "Post" ? "Send comment" : submitLabel}
          disabled={
            disabled ||
            busy ||
            !content.trim() ||
            length > 2000
          }
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#26469b] text-white transition hover:bg-[#173472] disabled:bg-transparent disabled:text-[#9aa4b5]"
        >
          <FeedIcon name="send" className="h-4 w-4" />
        </button>
      </div>

      {(length >= 1800 || onCancel || busy) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {length >= 1800 && (
            <span className={length > 2000 ? "text-xs text-red-600" : "text-xs text-[#68758c]"}>
              {length}/2000
            </span>
          )}

          {busy && (
            <span role="status" className="text-xs text-[#68758c]">
              Saving...
            </span>
          )}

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
        </div>
      )}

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
  isReply = false,
  acceptedAnswerId = null,
  canAcceptAnswer = false,
  onAcceptAnswer
}) {
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [showReplies, setShowReplies] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  const isAccepted =
    !isReply && acceptedAnswerId === comment.commentId;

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
          <div className={`rounded-2xl rounded-tl-md px-3.5 py-2.5 ${
            isAccepted
              ? "border border-green-300 bg-green-50"
              : "bg-[#f3f5f8]"
          }`}>
            {isAccepted && (
              <p className="mb-2 text-xs font-bold text-green-700">
                ✓ Accepted answer
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 break-words text-sm font-semibold text-[#17233d]">
                {comment.authorName}
              </p>

              {comment.isOwner && !editing && !confirmDelete && (
                <OwnerActions
                  label="Comment options"
                  disabled={busy}
                  onEdit={() => setEditing(true)}
                  onDelete={() => setConfirmDelete(true)}
                />
              )}
            </div>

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

          <div className="flex flex-wrap items-center gap-4 px-2 pt-1 text-xs text-[#68758c]">
            <span>
              <RelativeTime value={comment.createdAt} />
              {comment.editedAt ? " · Edited" : ""}
            </span>

            {!isReply && canAcceptAnswer && !isAccepted &&
              !editing && !confirmDelete && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAcceptAnswer(comment.commentId)}
                  className="py-1 font-semibold text-green-700 hover:underline disabled:opacity-50"
                >
                  {acceptedAnswerId
                    ? "Change accepted answer"
                    : "Accept answer"}
                </button>
            )}

            {!isReply && !editing && (
              <button
                type="button"
                disabled={busy}
                aria-expanded={replying}
                onClick={() => setReplying(value => !value)}
                className="py-1 font-semibold hover:text-[#26469b] hover:underline disabled:opacity-50"
              >
                Reply
              </button>
            )}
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
  busy,
  acceptedAnswerId = null,
  canAcceptAnswer = false,
  onAcceptAnswer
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
          acceptedAnswerId={acceptedAnswerId}
          canAcceptAnswer={canAcceptAnswer && parentCommentId === null}
          onAcceptAnswer={onAcceptAnswer}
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
  postId,
  isQuestion = false,
  acceptedAnswerId = null,
  canAcceptAnswer = false,
  resolutionBusy = false,
  onAcceptAnswer,
  onAcceptedAnswerDeleted,
  extraActions = null,
  repostCount = 0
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

  useEffect(()=>{const sync=e=>{if(String(e.detail?.postId)===String(postId)){if(e.detail.summary)setSummary(e.detail.summary);else setRefresh(v=>v+1);setRevision(v=>v+1);}};window.addEventListener("tulinkup:post-interactions",sync);return()=>window.removeEventListener("tulinkup:post-interactions",sync);},[postId]);

  async function mutate(path, options) {
    if (mutating.current) {
      throw new Error("Please wait for the current action.");
    }

    mutating.current = true;
    setBusy(true);
    setError("");

    try {
      const data = await request(postId, path, options);

      window.dispatchEvent(new CustomEvent("tulinkup:post-interactions",{detail:{postId,summary:data.summary||(typeof data.reactionCount==="number"?data:null)}}));
      if (data.summary) {
        setSummary(data.summary);
      } else if (typeof data.reactionCount === "number") {
        setSummary(data);
      }

      if (path.startsWith("comments")) {
        setRevision(value => value + 1);
      }

      if (
        isQuestion &&
        acceptedAnswerId &&
        path === `comments/${acceptedAnswerId}` &&
        options.method === "DELETE"
      ) {
        onAcceptedAnswerDeleted?.();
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
        {extraActions&&<div className="flex items-stretch justify-end gap-1">{extraActions}</div>}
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
      className="min-w-0 space-y-3"
    >
      {(summary.reactionCount>0||summary.commentCount>0||repostCount>0)&&<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#68758c]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center -space-x-1">
          {REACTIONS.filter(
            reaction => summary.reactions[reaction.type] > 0
          ).map(reaction => (
            <span
              key={reaction.type}
              title={`${reaction.label}: ${summary.reactions[reaction.type]}`}
              className="relative grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-[#edf1f7] text-sm"
            >
              {reaction.emoji}
            </span>
          ))}

          </div>
          {summary.reactionCount>0&&<span>
            {summary.reactionCount} {
              summary.reactionCount === 1
                ? "reaction"
                : "reactions"
            }
          </span>}
        </div>

        <div className="flex gap-2">{repostCount>0&&<span>{repostCount} {repostCount===1?"repost":"reposts"}</span>}{summary.commentCount>0&&<button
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
        </button>}</div>
      </div>}

      <div
        className="relative flex items-stretch gap-1 [&>*]:flex-1 [&>*]:min-w-0 border-y border-[#e7eaf1] py-1"
        onKeyDown={event => {
          if (event.key === "Escape") {
            setShowReactions(false);
          }
        }}
      >
        <div className="relative min-w-0">
          <button
            type="button"
            disabled={busy}
            aria-expanded={showReactions}
            onClick={() => setShowReactions(value => !value)}
            className={`flex min-h-11 w-full flex-col sm:flex-row items-center justify-center gap-1 rounded-lg px-1 py-2 text-[11px] sm:text-sm font-semibold transition hover:bg-[#f3f6fb] disabled:opacity-50 ${
              selected ? "text-[#26469b]" : "text-[#68758c]"
            }`}
          >
            <span className="text-lg">{selected?.emoji || "👍"}</span>
            <span className="min-w-0 break-words text-center">
              {selected?.label || "Like"}
            </span>
          </button>

          {showReactions && (
            <div
              aria-label="Choose a reaction"
              className="absolute bottom-full left-0 z-30 mb-2 w-[min(320px,calc(100vw-64px))] rounded-2xl border border-[#e5e9f0] bg-white p-2 shadow-xl"
            >
              <div className="grid grid-cols-3 gap-1 sm:grid-cols-6">
                {REACTIONS.map(reaction => (
                  <button
                    type="button"
                    key={reaction.type}
                    disabled={busy}
                    aria-pressed={summary.myReaction === reaction.type}
                    onClick={() => react(reaction.type)}
                    title={reaction.label}
                    className={`flex min-w-0 flex-col items-center gap-1 rounded-xl px-1 py-2 transition hover:bg-[#f0f4fb] disabled:opacity-50 ${
                      summary.myReaction === reaction.type
                        ? "bg-[#eaf0ff] ring-1 ring-[#26469b]"
                        : ""
                    }`}
                  >
                    <span className="text-2xl">{reaction.emoji}</span>
                    <span className="break-words text-center text-[10px] font-medium leading-tight text-[#17233d] [overflow-wrap:anywhere]">
                      {reaction.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          aria-expanded={showComments}
          onClick={() => {
            setShowReactions(false);
            setShowComments(value => !value);
          }}
          className={`flex min-h-11 flex-col sm:flex-row items-center justify-center gap-1 rounded-lg px-1 py-2 text-[11px] sm:text-sm font-semibold transition hover:bg-[#f3f6fb] ${
            showComments ? "text-[#26469b]" : "text-[#68758c]"
          }`}
        >
          <FeedIcon name="comment" />
          Comment
        </button>
        {extraActions}
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}

      {showComments && (
        <div className="space-y-4 pt-1">
          <CommentList
            postId={postId}
            mutate={mutate}
            revision={revision}
            busy={busy || resolutionBusy}
            acceptedAnswerId={acceptedAnswerId}
            canAcceptAnswer={canAcceptAnswer}
            onAcceptAnswer={onAcceptAnswer}
          />

          <div className="flex items-start gap-2">
            <UserAvatar size={34} />

            <div className="min-w-0 flex-1">
              <CommentEditor
                onSubmit={createComment}
                disabled={busy}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

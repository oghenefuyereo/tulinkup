"use client";
import ContentShare from "../ContentShare";
import Link from "next/link";
import {ProfileAvatar} from "../UserAvatar";
import {CompanyLogo} from "../JobSharing";
import {CourseThumbnail} from "../courses/CourseMarketplace";
import {sharingRequest} from "@/lib/contentSharing.mjs";
import {feedSharingFallback,resolveSharingStatus} from "@/lib/postSharingPresentation.mjs";
import {postFromTarget,mergeFeedRows} from "@/lib/repostPresentation.mjs";
import {useReposts,useSharingStatuses,targetKey} from "./useRepostPresentation";

import {
  useState,
  useEffect,
  useCallback,
  useRef
} from "react";

import { UserAvatar } from "@/components/UserAvatar";
import CommunityStudentAvatar from "@/components/community/CommunityStudentAvatar";

import CommunityPostInteractions from "./CommunityPostInteractions";
import SavePostButton from "./SavePostButton";
import useSavedPostStates from "./useSavedPostStates";
import { useAuth } from "@/context/AuthContext";
import CommunityVideoComposer from "./CommunityVideoComposer";
import CommunityVideoPlayer from "./CommunityVideoPlayer";
import { requestVideo, videoJson } from "./communityVideoApi";
import { FeedIcon, RelativeTime, OwnerActions } from "./CommunityPostUI";

const interactionsEnabled =
  process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED === "true";

const API = "/api/community/posts";
const EDUCATIONAL_API = "/api/community/v2/posts";

const fieldClass =
  "w-full rounded-xl border border-[#dce3ee] bg-white px-3 py-2.5 text-sm text-[#17233d] outline-none focus:border-[#26469b]";

const typeLabels = {
  text: "Post",
  question: "Question",
  resource: "Resource",
  video: "Video"
};

const visibilityLabels = {
  community: "Community",
  followers: "Followers",
  only_me: "Only me"
};

const primaryButton =
  "rounded-full bg-[#26469b] px-5 py-2 text-sm font-bold text-white disabled:opacity-50";

const secondaryButton =
  "rounded-full border border-[#dce3ee] px-4 py-2 text-sm font-bold text-[#26469b] disabled:opacity-50";

async function request(path = "", options = {}, educational = false) {
  const response = await fetch(`${educational ? EDUCATIONAL_API : API}${path}`, {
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

function comparePosts(a, b) {
  const timestampDifference =
    Date.parse(b.createdAt) - Date.parse(a.createdAt);

  if (timestampDifference !== 0) {
    return timestampDifference;
  }

  function microseconds(value) {
    return Number(
      (value.match(/\\.(\\d{1,6})/)?.[1] || "")
        .padEnd(6, "0")
        .slice(3, 6)
    );
  }

  const precisionDifference =
    microseconds(b.createdAt) - microseconds(a.createdAt);

  if (precisionDifference !== 0) {
    return precisionDifference;
  }

  const aId = BigInt(a.postId);
  const bId = BigInt(b.postId);

  return aId === bId ? 0 : aId > bId ? -1 : 1;
}

function mergePostPages(educational, videos) {
  const combined = Array.from(
    new Map(
      [...educational.posts, ...videos.posts]
        .map(post => [post.postId, post])
    ).values()
  ).sort(comparePosts);

  const posts = combined.slice(0, 10);

  const hasMore =
    combined.length > 10 ||
    educational.hasMore ||
    videos.hasMore;

  const last = posts[posts.length - 1];

  return {
    success: true,
    posts,
    hasMore: Boolean(hasMore && last),
    nextCursor: hasMore && last ? {
      postId: last.postId,
      createdAt: last.createdAt
    } : null
  };
}

function PostEditor({
  initialContent = "",
  initialVisibility = "followers",
  initialTitle = "",
  initialSubject = "",
  initialResourceUrl = "",
  postType = "text",
  educationalEnabled = false,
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

  const [title, setTitle] = useState(initialTitle);
  const [subject, setSubject] = useState(initialSubject);
  const [resourceUrl, setResourceUrl] = useState(initialResourceUrl);

  const length = Array.from(content).length;
  const typed = postType !== "text";

  const valid =
    Boolean(content.trim()) &&
    length <= 5000 &&
    (!typed || (
      Boolean(title.trim()) &&
      Array.from(title).length <= 200 &&
      Boolean(subject.trim()) &&
      Array.from(subject).length <= 100
    )) &&
    (postType !== "resource" || (
      /^https:\/\/[A-Za-z0-9.-]+(?:[/?#].*)?$/.test(resourceUrl.trim()) &&
      resourceUrl.trim().length <= 2048
    ));

  async function submit(event) {
    event.preventDefault();

    if (
      submitting.current ||
      !valid
    ) return;

    submitting.current = true;
    setBusy(true);
    setError("");

    try {
      await onSubmit({
        content: content.trim(),
        visibility,
        ...(educationalEnabled ? {
          postType,
          ...(typed ? {
            title: title.trim(),
            subject: subject.trim()
          } : {}),
          ...(postType === "resource" ? {
            resourceUrl: resourceUrl.trim()
          } : {})
        } : {})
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
      {typed && (
        <>
          <label className="block space-y-1 text-sm font-semibold text-[#17233d]">
            <span>{postType === "question" ? "Question title" : "Resource title"}</span>
            <input
              className={fieldClass}
              value={title}
              onChange={event => setTitle(event.target.value)}
              maxLength={200}
              required
              disabled={busy}
            />
          </label>

          <label className="block space-y-1 text-sm font-semibold text-[#17233d]">
            <span>Subject</span>
            <input
              className={fieldClass}
              value={subject}
              onChange={event => setSubject(event.target.value)}
              placeholder="e.g. Mathematics, Computer Science"
              maxLength={100}
              required
              disabled={busy}
            />
          </label>

          {postType === "resource" && (
            <label className="block space-y-1 text-sm font-semibold text-[#17233d]">
              <span>Resource link</span>
              <input
                type="url"
                className={fieldClass}
                value={resourceUrl}
                onChange={event => setResourceUrl(event.target.value)}
                placeholder="https://example.com"
                maxLength={2048}
                required
                disabled={busy}
              />
              <span className="block text-xs font-normal text-[#68758c]">
                Only HTTPS links are supported.
              </span>
            </label>
          )}
        </>
      )}
      <label className="sr-only" htmlFor={
        submitLabel === "Post"
          ? "new-post-content"
          : "edit-post-content"
      }>
        {typed ? "Description" : "Educational post"}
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
        placeholder={
          postType === "question" ? "Describe your question..." :
          postType === "resource" ? "Explain why this resource is helpful..." :
          "Share something educational..."
        }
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
            busy || !valid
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
  onCreated,
  educationalEnabled = false,
  videoEnabled = false
}) {
  const [selectedType, setSelectedType] = useState(null);

  async function createPost(body) {
    await request("", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    }, educationalEnabled);

    const createdType = selectedType;
    setSelectedType(null);
    onCreated(createdType);
  }

  return (
    <div className="mt-5 space-y-4">
      {selectedType ? (
        <>
          <h2 className="text-sm font-bold text-[#17233d]">
            {selectedType === "question" ? "Ask a question" :
             selectedType === "resource" ? "Share a resource" :
             selectedType === "video" ? "Share a video" :
             "Create a post"}
          </h2>

          {selectedType === "video" && videoEnabled ? (
            <CommunityVideoComposer
              onCreated={() => {
                setSelectedType(null);
                onCreated("video");
              }}
              onCancel={() => setSelectedType(null)}
            />
          ) : (
          <PostEditor
            key={selectedType}
            postType={selectedType}
            educationalEnabled={educationalEnabled}
            submitLabel={
              selectedType === "question" ? "Ask question" :
              selectedType === "resource" ? "Share resource" : "Post"
            }
            onSubmit={createPost}
            onCancel={() => setSelectedType(null)}
          />
          )}
        </>
      ) : (
        <div className="flex items-center gap-3">
          <UserAvatar size={44} />
          <button
            type="button"
            onClick={() => setSelectedType("text")}
            className="min-w-0 flex-1 rounded-full border border-[#dce3ee] bg-[#f7f9fd] px-4 py-3 text-left text-sm text-[#68758c] hover:border-[#26469b]"
          >
            Share something educational...
          </button>
        </div>
      )}

      {!selectedType && (
        <div className="composer-actions grid grid-cols-4 gap-1 border-t border-[#e7eaf1] pt-3">
          {[
            ["text", "Post", "edit"],
            ["video", "Video", "courses"],
            ["question", "Question", "comment"],
            ["resource", "Resources", "globe"]
          ].map(([type, label, icon]) => (
            <button
              key={type}
              type="button"
              disabled={
                type === "video"
                  ? !videoEnabled
                  : type !== "text" && !educationalEnabled
              }
              onClick={() => setSelectedType(type)}
              className="flex min-w-0 flex-col items-center gap-1 rounded-lg px-1 py-2 text-xs font-semibold text-[#26469b] hover:bg-[#f0f4fb] disabled:cursor-not-allowed disabled:opacity-40 sm:flex-row sm:justify-center"
            >
              {type === "video" ? (
                <span aria-hidden="true">▶</span>
              ) : (
                <FeedIcon name={icon} />
              )}
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PostCard({
  post,
  bookmark = null,
  educationalEnabled = false,
  editing,
  onEdit,
  onCancelEdit,
  onChanged,
  repostHeader = null,
  sharingStatus
}) {
  const [confirmDelete, setConfirmDelete] =
    useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const deleting = useRef(false);

  const isQuestion =
    educationalEnabled && post.postType === "question";

  const [resolutionBusy, setResolutionBusy] = useState(false);
  const resolving = useRef(false);

  async function changeResolution(questionStatus, acceptedAnswerId = null) {
    if (!isQuestion || !post.isOwner || resolving.current || deleting.current) {
      return;
    }

    resolving.current = true;
    setResolutionBusy(true);
    setError("");

    try {
      await request(`/${post.postId}/resolution`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          questionStatus,
          acceptedAnswerId
        })
      }, true);

      onChanged();
    } catch (error) {
      setError(error.message);
    } finally {
      resolving.current = false;
      setResolutionBusy(false);
    }
  }

  async function updatePost(body) {
    if (post.postType === "video") {
      await requestVideo(
        `/posts/${post.postId}`,
        videoJson("PATCH", {
          content: body.content,
          visibility: body.visibility
        })
      );
    } else {
      await request(`/${post.postId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body)
      }, educationalEnabled);
    }

    onCancelEdit();
    onChanged();
  }

  async function deletePost() {
    if (deleting.current || resolving.current) return;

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
    <article className="relative min-w-0 space-y-4 rounded-2xl border border-[#e5e9f0] bg-white p-4 shadow-sm sm:p-5">
      {repostHeader}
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

          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[#68758c]">
            <RelativeTime value={post.createdAt} />
            <span aria-hidden="true">·</span>
            <FeedIcon
              name={post.visibility === "only_me" ? "lock" : post.visibility === "community" ? "globe" : "users"}
              className="h-3.5 w-3.5"
            />
            <span>{visibilityLabels[post.visibility]}</span>
            {post.editedAt && <span>· Edited</span>}
          </div>
        </div>

        {post.isOwner && !editing && !confirmDelete && (
          <OwnerActions
            label="Post options"
            disabled={busy || resolutionBusy}
            onEdit={onEdit}
            onDelete={() => setConfirmDelete(true)}
          />
        )}
      </header>

      {editing ? (
        <PostEditor
          initialContent={post.content}
          initialVisibility={post.visibility}
          initialTitle={post.title || ""}
          initialSubject={post.subject || ""}
          initialResourceUrl={post.resourceUrl || ""}
          postType={
            post.postType === "video" ? "text" : post.postType || "text"
          }
          educationalEnabled={
            post.postType !== "video" && educationalEnabled
          }
          submitLabel="Save changes"
          onSubmit={updatePost}
          onCancel={onCancelEdit}
        />
      ) : (
        <div className="min-w-0 space-y-3">
          {post.postType && post.postType !== "text" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#26469b]">
                  {typeLabels[post.postType]}
                </span>

                {post.postType === "question" && (
                  <span className={
                    post.questionStatus === "resolved"
                      ? "text-xs font-bold text-green-700"
                      : "text-xs font-bold text-amber-700"
                  }>
                    {post.questionStatus === "resolved" ? "Resolved" : "Open"}
                  </span>
                )}
              </div>

              {post.postType !== "video" && (
                <>
                  <h3 className="break-words text-lg font-extrabold text-[#17233d] [overflow-wrap:anywhere]">
                    {post.title}
                  </h3>

                  <p className="break-words text-xs font-semibold text-[#68758c]">
                    Subject: {post.subject}
                  </p>
                </>
              )}
            </>
          )}

          <p className="whitespace-pre-wrap break-words text-sm leading-7 text-[#17233d] [overflow-wrap:anywhere]">
            {post.content}
          </p>

          {post.postType === "video" && post.video && (
            <CommunityVideoPlayer
              key={`${post.postId}:${post.editedAt || ""}:${post.visibility}`}
              postId={post.postId}
              video={post.video}
            />
          )}

          {post.postType === "resource" &&
            typeof post.resourceUrl === "string" &&
            post.resourceUrl.startsWith("https://") && (
              <a
                href={post.resourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 items-center gap-3 rounded-xl border border-[#dce3ee] bg-[#f7f9fd] p-3 hover:border-[#26469b]"
              >
                <FeedIcon name="globe" className="h-6 w-6 shrink-0 text-[#26469b]" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-[#26469b]">
                    Open learning resource
                  </span>
                  <span className="block break-all text-xs text-[#68758c]">
                    {post.resourceUrl}
                  </span>
                </span>
                <span aria-hidden="true">↗</span>
              </a>
            )}
        </div>
      )}

      {isQuestion && post.isOwner && !editing && !confirmDelete && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || resolutionBusy}
            onClick={() => changeResolution(
              post.questionStatus === "resolved" ? "open" : "resolved"
            )}
            className={secondaryButton}
          >
            {resolutionBusy
              ? "Saving..."
              : post.questionStatus === "resolved"
                ? "Reopen question"
                : "Mark as resolved"}
          </button>

          {post.questionStatus === "open" && (
            <span className="text-xs text-[#68758c]">
              You can also accept an answer from the discussion.
            </span>
          )}
        </div>
      )}

      {post.isOwner && !editing && confirmDelete && (
        <div className="flex flex-wrap gap-2 rounded-xl border border-red-100 bg-red-50/50 p-3">
          <p className="w-full text-sm text-[#68758c]">
            Delete this post? It will no longer appear in the feed.
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={deletePost}
            className="rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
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
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {!interactionsEnabled&&!editing&&!confirmDelete&&<div className="flex gap-1 border-t pt-2 [&>*]:flex-1">{post.visibility==="community"&&<ContentShare kind="post" id={post.postId} authorId={post.authorId} isOwner={post.isOwner} status={sharingStatus} compact/>}{bookmark?.enabled&&<SavePostButton {...bookmark} compact/>}</div>}
      {interactionsEnabled && !editing && (
        <CommunityPostInteractions
          key={`${post.postId}:${post.editedAt || ""}:${post.visibility}`}
          postId={post.postId}
          repostCount={Number(sharingStatus?.count)||0}
          extraActions={!confirmDelete&&<>{post.visibility==="community"&&<ContentShare kind="post" id={post.postId} authorId={post.authorId} isOwner={post.isOwner} label="Share post" status={sharingStatus} compact/>}{bookmark?.enabled&&<SavePostButton {...bookmark} compact/>}</>}
          isQuestion={isQuestion}
          acceptedAnswerId={isQuestion ? post.acceptedAnswerId : null}
          canAcceptAnswer={isQuestion && post.isOwner && !confirmDelete}
          resolutionBusy={resolutionBusy || busy || confirmDelete}
          onAcceptAnswer={commentId =>
            changeResolution("resolved", commentId)
          }
          onAcceptedAnswerDeleted={onChanged}
        />
      )}
    </article>
  );
}

export function CommunityPostFeed({
  revision,
  educationalEnabled = false,
  videoEnabled = false,
  postType = null,
  authorId = null,
  headingOverride = null,
  emptyMessage = null,
  onPostsChanged = null,
  includeReposts = false
}) {
  const heading = headingOverride || (
    postType === "question" ? "Community questions" :
    postType === "resource" ? "Learning resources" :
    postType === "video" ? "Learning videos" :
    postType === "text" ? "Community posts" :
    educationalEnabled ? "Community learning" : "Community posts"
  );
  const [posts, setPosts] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [updatesAvailable, setUpdatesAvailable] = useState(false);

  const { user, loading: authLoading } = useAuth();

  const viewerId = String(
    user?.userId ?? user?.id ?? ""
  );

  const canUseBookmarks =
    !authLoading &&
    ["student", "tutor"].includes(user?.role) &&
    !user?.verificationRequired &&
    Boolean(viewerId);

  const reposts = useReposts(includeReposts&&canUseBookmarks,viewerId);
  const targets=[...posts.filter(p=>p.visibility==="community").map(p=>({kind:"post",id:p.postId})),...reposts.items.map(i=>i.target)];
  const sharingStates=useSharingStatuses(targets,canUseBookmarks,viewerId);
  const fallbackStates=feedSharingFallback(reposts.items);
  const bookmarks = useSavedPostStates({
    viewerId,
    postIds: [...posts.map(post => String(post.postId)),...reposts.items.filter(i=>i.target.kind==="post").map(i=>String(i.target.id))],
    enabled: canUseBookmarks
  });

  const feedHead = useRef(null);

  const activeRequest = useRef(null);

  const load = useCallback(async (
    nextCursor = null,
    background = false
  ) => {
    if (
      background &&
      (
        activeRequest.current ||
        document.visibilityState !== "visible"
      )
    ) {
      return;
    }

    activeRequest.current?.abort();

    const controller = new AbortController();
    activeRequest.current = controller;

    if (!background) {
      setLoading(true);
      setError("");

      if (!nextCursor) {
        setPosts([]);
        setCursor(null);
        setEditingId(null);
        setUpdatesAvailable(false);
        feedHead.current = null;
      }
    }

    const params = new URLSearchParams({
      limit: "10"
    });

    if (authorId) {
      params.set("authorId", String(authorId));
    }

    if (educationalEnabled && postType && postType !== "video") {
      params.set("postType", postType);
    }

    if (nextCursor) {
      params.set(
        "beforeCreatedAt",
        nextCursor.createdAt
      );

      params.set("beforeId", nextCursor.postId);
    }

    try {
      const options = { signal: controller.signal };

      let data;

      if (videoEnabled && postType === "video") {
        data = await requestVideo(`/posts?${params}`, options);
      } else if (videoEnabled && !postType && educationalEnabled) {
        const [educational, videos] = await Promise.all([
          request(`?${params}`, options, true),
          requestVideo(`/posts?${params}`, options)
        ]);

        data = mergePostPages(educational, videos);
      } else {
        data = await request(
          `?${params}`,
          options,
          educationalEnabled
        );
      }

      if (controller.signal.aborted) return;

      if (!Array.isArray(data.posts)) {
        throw new Error("Unable to load community content.");
      }

      if (
        authorId &&
        data.posts.some(
          post => String(post.authorId) !== String(authorId)
        )
      ) {
        throw new Error("Unexpected profile content.");
      }

      if (!nextCursor) {
        const nextHead = data.posts.map(
          post => String(post.postId)
        );

        if (
          background &&
          feedHead.current !== null &&
          feedHead.current.length > 0 &&
          nextHead.length > 0
        ) {
          const changed =
            feedHead.current.length !== nextHead.length ||
            feedHead.current.some(
              (id, index) => id !== nextHead[index]
            );

          // Keep the current scroll position and video playback.
          // Notify the user when the feed order has changed.
          setUpdatesAvailable(changed);

          const latestPosts = new Map(
            data.posts.map(
              post => [String(post.postId), post]
            )
          );

          setPosts(previous => {
            let updated = false;

            const result = previous.map(post => {
              const latest = latestPosts.get(
                String(post.postId)
              );

              if (
                !latest ||
                JSON.stringify(latest) === JSON.stringify(post)
              ) {
                return post;
              }

              updated = true;
              return latest;
            });

            return updated ? result : previous;
          });

          if (!changed) {
            feedHead.current = nextHead;
          }

          return;
        }

        // Initial loading, explicit updates, or an empty feed.
        feedHead.current = nextHead;
        setUpdatesAvailable(false);

        if (background) {
          setError("");
        }
      }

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
        if ([401, 403].includes(error.status)) {
          setPosts([]);
          setCursor(null);
          setEditingId(null);
          setUpdatesAvailable(false);
          feedHead.current = null;
          setError("Please sign in to continue.");
        } else if (!background) {
          setError(error.message);
        }
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
      }

      if (!controller.signal.aborted && !background) {
        setLoading(false);
      }
    }
  }, [educationalEnabled, videoEnabled, postType, authorId]);

  useEffect(() => {
    const timer = setTimeout(() => load(), 0);

    return () => {
      clearTimeout(timer);
      activeRequest.current?.abort();
    };
  }, [load, revision, refresh]);

  useEffect(() => {
    let lastCheck = 0;

    function checkForUpdates() {
      if (
        document.visibilityState !== "visible" ||
        Date.now() - lastCheck < 15000
      ) {
        return;
      }

      lastCheck = Date.now();

      void load(null, true);
    }

    const interval = window.setInterval(
      checkForUpdates,
      60000
    );

    window.addEventListener("focus", checkForUpdates);

    document.addEventListener(
      "visibilitychange",
      checkForUpdates
    );

    return () => {
      window.clearInterval(interval);

      window.removeEventListener(
        "focus",
        checkForUpdates
      );

      document.removeEventListener(
        "visibilitychange",
        checkForUpdates
      );
    };
  }, [load]);

  function reload() {
    setRefresh(value => value + 1);
    onPostsChanged?.();
  }

  return (
    <section
      aria-label={heading}
      aria-busy={loading}
      className="min-w-0 space-y-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold text-[#17233d]">
          {heading}
        </h2>

        {updatesAvailable && (
          <button
            type="button"
            disabled={loading}
            onClick={reload}
            className="rounded-full bg-[#edf1fa] px-3 py-2 text-xs font-bold text-[#26469b] hover:bg-[#dbe4f5] disabled:opacity-50"
          >
            New feed updates available
          </button>
        )}
      </div>

      {bookmarks.enabled && bookmarks.error && (
        <div className="rounded-xl border border-[#dce3ee] bg-white p-3">
          <p role="status" className="text-sm text-[#68758c]">
            {bookmarks.error}
          </p>

          <button
            type="button"
            onClick={bookmarks.retry}
            className="mt-2 text-sm font-semibold text-[#26469b]"
          >
            Retry bookmarks
          </button>
        </div>
      )}

      {includeReposts&&reposts.error&&<p role="status" className="text-sm text-slate-600">Reposts unavailable. <button type="button" onClick={reposts.refresh} className="font-semibold underline">Retry</button></p>}
      {(!includeReposts||reposts.ready)&&(includeReposts?mergeFeedRows(posts,reposts.items,Boolean(cursor),reposts.more):posts.map(post=>({key:"post:"+post.postId,post}))).map(row => {
        const post=row.post||postFromTarget(row.repost.target);
        const shareKey=targetKey(row.repost?.target.kind??"post",row.repost?.target.id??post?.postId);
        const status=resolveSharingStatus(sharingStates[shareKey],fallbackStates[shareKey]);
        const bookmark=post?{enabled:bookmarks.enabled,saved:bookmarks.statuses[String(post.postId)],pending:Boolean(bookmarks.pending[String(post.postId)]),
          loading:bookmarks.loading&&!Object.hasOwn(bookmarks.statuses,String(post.postId)),error:bookmarks.errors[String(post.postId)]||"",onToggle:()=>bookmarks.toggle(String(post.postId))}:null;
        return row.repost?<RepostCard key={row.key} item={row.repost} sharingStatus={status} bookmark={bookmark} onChanged={reposts.refresh}/>:<PostCard key={row.key}
          post={post} bookmark={bookmark} sharingStatus={status} educationalEnabled={educationalEnabled}
          editing={editingId===post.postId} onEdit={()=>setEditingId(post.postId)} onCancelEdit={()=>setEditingId(null)} onChanged={reload}/>;
      })}

      {(loading||(includeReposts&&reposts.loading)) && (
        <p role="status" className="panel p-5 text-sm text-[#68758c]">
          Loading {heading.toLowerCase()}...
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

      {!loading && !error && posts.length === 0 && (!includeReposts||reposts.ready&&!reposts.items.length) && (
        <div className="panel p-6 text-center">
          <p className="text-sm font-bold text-[#17233d]">
            {authorId ? "No posts yet" : `No ${heading.toLowerCase()} yet`}
          </p>

          <p className="mt-2 text-sm text-[#68758c]">
            {emptyMessage ||
              "Share something educational or connect with other learners."}
          </p>
        </div>
      )}

      {(cursor||includeReposts&&reposts.more) && !loading && !reposts.loading && !error && (
        <button
          type="button"
          onClick={() => {if(cursor)void load(cursor);if(includeReposts&&reposts.more)void reposts.next();}}
          className={`${secondaryButton} w-full`}
        >
          Load more
        </button>
      )}
    </section>
  );
}


export function RepostCard({item,sharingStatus,bookmark,onChanged}){
 const [report,setReport]=useState(false),[reason,setReason]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const t=item.target,post=postFromTarget(t);
 const resolvedStatus=resolveSharingStatus(sharingStatus,feedSharingFallback([item])[targetKey(t.kind,t.id)]);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(""),3500);return()=>clearTimeout(timer);},[notice]);
 async function submit(){
  setBusy(true);
  try{await sharingRequest({action:"report",repostId:item.id,reason});setNotice("Report submitted.");setReport(false);setReason("");}catch(e){setNotice(e.message);}finally{setBusy(false);}
 }
 const header=<div className="space-y-2 border-b border-[#e5e9f0] pb-3">
  <div className="flex items-center gap-2 text-xs text-[#68758c]"><FeedIcon name="repeat" className="h-4 w-4 shrink-0"/><span className="min-w-0 flex-1 break-words"><strong>{item.own===true?"You":item.actor}</strong> reposted · <RelativeTime value={item.createdAt}/></span>
    {!item.own&&<button type="button" className="rounded p-1 hover:bg-slate-100" aria-label="Report repost" onClick={()=>setReport(v=>!v)}><FeedIcon name="more"/></button>}
  </div>
  {post&&<Link href={t.path} className="text-xs font-semibold text-[#26469b] hover:underline">View original</Link>}
  {item.thoughts&&<p className="whitespace-pre-wrap break-words text-sm">{item.thoughts}</p>}
  {report&&<div className="space-y-2"><label className="block text-sm">Reason for reporting<textarea className="w-full rounded-lg border p-2" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><button className="btn-primary" disabled={busy||!reason.trim()} onClick={submit}>Submit report</button></div>}
  {notice&&<p role="status" className="text-xs">{notice}</p>}
 </div>;
 if(post)return <PostCard post={post} bookmark={bookmark} sharingStatus={resolvedStatus} repostHeader={header} educationalEnabled={true} onChanged={onChanged}/>;
 const label={tutor:"View tutor profile",course:"View course & enrol",group:"View class & enrol",job:"View job",certificate:"Verify certificate"}[t.kind]||"View original";
 return <article className="panel min-w-0 space-y-3 p-4 sm:p-5">{header}
   <div className="space-y-3 rounded-xl border border-[#dce3ee] p-3">
   {t.kind==="course"&&<CourseThumbnail value={t.thumbnail} title={t.title}/>}
   <div className="flex items-center gap-3">
    {t.kind==="tutor"&&<ProfileAvatar imageUrl={t.imageUrl} size={56} initials={t.title?.[0]}/>}
    {t.kind==="job"&&<CompanyLogo company={t.company}/>}
    {t.kind==="certificate"&&<div className="grid h-16 w-16 shrink-0 place-items-center rounded-xl border-2 border-amber-400 bg-amber-50 text-2xl">✓</div>}
    <div className="min-w-0"><p className="text-xs font-semibold text-[#68758c]">{({tutor:"Tutor",course:"Course",group:"Live class",job:"Opportunity",certificate:"Certificate of completion"})[t.kind]}</p><h3 className="break-words text-lg font-bold text-[#173472]">{t.certificateTitle||t.title}</h3><p className="text-sm text-slate-600">{t.author}</p></div>
   </div>
   {t.kind==="tutor"&&Number(t.reviewCount)>0&&<p className="text-sm font-semibold text-amber-700">★ {Number(t.rating).toFixed(1)} ({t.reviewCount} reviews)</p>}
   <p className="text-sm text-slate-600">{[t.subject,t.level,t.format?.replaceAll("_"," "),t.location,t.jobType,t.arrangement,t.pay].filter(Boolean).join(" · ")}</p>
   {t.scheduledAt&&<p className="text-sm text-slate-600"><time dateTime={t.scheduledAt}>{new Date(t.scheduledAt).toLocaleString()}</time> · {t.durationMinutes} min</p>}
   {t.issuedAt&&<p className="text-sm text-slate-600">Issued <time dateTime={t.issuedAt}>{new Date(t.issuedAt).toLocaleDateString()}</time></p>}
   {t.description&&<p className="line-clamp-4 whitespace-pre-wrap break-words text-sm">{t.description}</p>}
   <Link href={t.path} className="btn-secondary inline-flex">{label}</Link>
   </div>
   <div className="flex gap-1 border-t pt-1 [&>*]:flex-1"><ContentShare kind={t.kind} id={t.id} status={resolvedStatus} compact/></div>
 </article>;
}

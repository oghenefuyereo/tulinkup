"use client";

import { useEffect, useRef, useState } from "react";

import {
  requestVideo,
  videoJson,
  uploadVideoFile
} from "./communityVideoApi";

const MAX_BYTES = 100 * 1024 * 1024;
const MAX_DURATION = 180;

const primary =
  "rounded-full bg-[#26469b] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50";

const secondary =
  "rounded-full border border-[#dce3ee] px-4 py-2.5 text-sm font-semibold text-[#26469b] disabled:opacity-50";

const terminalStatuses = ["failed", "expired", "deleted"];

export default function CommunityVideoComposer({
  onCreated,
  onCancel
}) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [metadataValid, setMetadataValid] = useState(false);
  const [content, setContent] = useState("");
  const [visibility, setVisibility] = useState("followers");
  const [videoId, setVideoId] = useState(null);
  const [status, setStatus] = useState("idle");
  const [progress, setProgress] = useState(0);
  const [remainingUploads, setRemainingUploads] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const previewRef = useRef("");
  const operation = useRef(null);

  const captionLength = Array.from(content).length;

  useEffect(() => {
    return () => {
      operation.current?.abort();

      if (previewRef.current) {
        URL.revokeObjectURL(previewRef.current);
      }
    };
  }, []);

  function clearPreview() {
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current);
      previewRef.current = "";
    }

    setPreview("");
    setFile(null);
    setMetadataValid(false);
  }

  function selectFile(event) {
    if (operation.current || videoId) return;

    const selected = event.target.files?.[0];

    event.target.value = "";

    clearPreview();
    setError("");
    setProgress(0);
    setStatus("idle");

    if (!selected) return;

    if (!["video/mp4", "video/webm", "video/quicktime"].includes(selected.type)) {
      setError("Please select an MP4, WebM or MOV video.");
      return;
    }

    if (!selected.size || selected.size > MAX_BYTES) {
      setError("Please select a video no larger than 100 MB.");
      return;
    }

    const url = URL.createObjectURL(selected);

    previewRef.current = url;

    setFile(selected);
    setPreview(url);
  }

  function validateMetadata(event) {
    const media = event.currentTarget;
    const shorter = Math.min(media.videoWidth, media.videoHeight);
    const longer = Math.max(media.videoWidth, media.videoHeight);

    if (
      !Number.isFinite(media.duration) ||
      media.duration <= 0 ||
      media.duration > MAX_DURATION
    ) {
      setMetadataValid(false);
      setError("Videos must be 3 minutes or shorter.");
      return;
    }

    if (shorter <= 0 || shorter > 720 || longer > 1280) {
      setMetadataValid(false);
      setError("Please export your video at 720p or lower.");
      return;
    }

    setMetadataValid(true);
    setError("");
  }

  async function runOperation(action) {
    if (operation.current) return;

    const controller = new AbortController();

    operation.current = controller;
    setBusy(true);
    setError("");

    try {
      await action(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err.message || "Something went wrong.");
      }
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setBusy(false);
      }
    }
  }

  async function waitForVideo(id, signal) {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (signal.aborted) return;

      const data = await requestVideo(`/${id}/status`, { signal });

      if (signal.aborted) return;

      if (data.postId) {
        onCreated();
        return;
      }

      setStatus(data.status);

      if (data.status === "ready") return;

      if (terminalStatuses.includes(data.status)) {
        setError(
          "This video could not be processed. Please select another video."
        );
        return;
      }

      if (attempt < 59) {
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }

    if (!signal.aborted) {
      setError(
        "Your video may still be processing. Select Check status to continue."
      );
    }
  }

  function startUpload() {
    if (!file || !metadataValid || videoId) return;

    return runOperation(async signal => {
      setStatus("reserving");

      let reservation;

      try {
        reservation = await requestVideo(
          "/uploads",
          videoJson("POST", {
            originalSizeBytes: file.size
          }, signal)
        );
      } catch (err) {
        setStatus("idle");
        throw err;
      }

      setVideoId(reservation.videoId);
      setRemainingUploads(reservation.remainingUploads);
      setStatus("uploading");

      await uploadVideoFile(
        reservation.uploadUrl,
        file,
        signal,
        setProgress
      );

      setStatus("processing");

      await waitForVideo(reservation.videoId, signal);
    });
  }

  function checkStatus() {
    if (!videoId) return;

    return runOperation(signal =>
      waitForVideo(videoId, signal)
    );
  }

  function discardDraft() {
    if (operation.current) return;

    clearPreview();
    setVideoId(null);
    setStatus("idle");
    setProgress(0);
    setError("");
  }

  function publish(event) {
    event.preventDefault();

    if (
      !videoId ||
      status !== "ready" ||
      !content.trim() ||
      captionLength > 5000
    ) return;

    return runOperation(async signal => {
      await requestVideo(
        `/${videoId}/publish`,
        videoJson("POST", {
          content: content.trim(),
          visibility
        }, signal)
      );

      onCreated();
    });
  }

  return (
    <form onSubmit={publish} className="space-y-4">
      <label className="block space-y-2">
        <span className="text-sm font-bold text-[#17233d]">
          Video caption
        </span>

        <textarea
          value={content}
          disabled={busy}
          onChange={event => setContent(event.target.value)}
          placeholder="What will other learners learn from this video?"
          rows={4}
          className="w-full resize-y rounded-xl border border-[#dce3ee] p-4 text-sm outline-none focus:border-[#26469b]"
        />

        <span className={`block text-right text-xs ${
          captionLength > 5000 ? "text-red-600" : "text-[#68758c]"
        }`}>
          {captionLength}/5000
        </span>
      </label>

      {!preview && !videoId && (
        <label className="flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#cbd5e8] bg-[#f7f9fd] p-8 text-center hover:border-[#26469b]">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-[#e4ebfb] text-2xl text-[#26469b]">
            ▶
          </span>

          <span className="text-sm font-bold text-[#26469b]">
            Select a video
          </span>

          <span className="text-xs leading-5 text-[#68758c]">
            MP4 or WebM recommended
            <br />
            Up to 100 MB · 3 minutes · 720p
          </span>

          <input
            type="file"
            accept="video/mp4,video/webm,video/quicktime"
            className="sr-only"
            disabled={busy}
            onChange={selectFile}
          />
        </label>
      )}

      {preview && (
        <div className="overflow-hidden rounded-2xl border border-[#dce3ee]">
          <div className="bg-[#101a2d]">
            <video
              key={preview}
              src={preview}
              controls
              playsInline
              preload="metadata"
              onLoadedMetadata={validateMetadata}
              onError={() => {
                setMetadataValid(false);
                setError("Preview unavailable. Try an MP4 video.");
              }}
              className="mx-auto max-h-[460px] w-full"
            />
          </div>

          <div className="flex items-center justify-between gap-3 p-3">
            <p className="min-w-0 truncate text-xs font-semibold text-[#17233d]">
              {file?.name}
            </p>

            {!busy && !videoId && (
              <button
                type="button"
                onClick={discardDraft}
                className="shrink-0 text-xs font-bold text-red-600"
              >
                Remove
              </button>
            )}
          </div>
        </div>
      )}

      {status === "uploading" && (
        <div className="space-y-2 rounded-xl bg-[#f0f4fb] p-4">
          <div className="flex justify-between text-sm font-bold text-[#26469b]">
            <span>Uploading video</span>
            <span>{progress}%</span>
          </div>

          <progress
            value={progress}
            max={100}
            aria-label="Video upload progress"
            className="h-2 w-full accent-[#26469b]"
          />
        </div>
      )}

      {["reserved", "processing"].includes(status) && (
        <div role="status" className="rounded-xl bg-[#f0f4fb] p-4 text-sm font-semibold text-[#26469b]">
          Your video is being processed. Please wait.
        </div>
      )}

      {status === "ready" && (
        <p role="status" className="rounded-xl bg-green-50 p-3 text-sm font-bold text-green-700">
          Video ready to publish
        </p>
      )}

      {remainingUploads !== null && (
        <p className="text-xs text-[#68758c]">
          {remainingUploads} upload reservations remaining today.
        </p>
      )}

      <label className="flex flex-wrap items-center gap-3 text-sm font-semibold text-[#68758c]">
        Visibility

        <select
          value={visibility}
          disabled={busy}
          onChange={event => setVisibility(event.target.value)}
          className="rounded-lg border border-[#dce3ee] bg-white px-3 py-2 text-[#17233d]"
        >
          <option value="community">Community</option>
          <option value="followers">Followers</option>
          <option value="only_me">Only me</option>
        </select>
      </label>

      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>

        {busy && ["reserved", "processing"].includes(status) && (
          <button
            type="button"
            className={secondary}
            onClick={() => operation.current?.abort()}
          >
            Stop waiting
          </button>
        )}

        {videoId && !busy && (
          <button
            type="button"
            className={secondary}
            onClick={discardDraft}
          >
            Discard draft
          </button>
        )}

        {!videoId && (
          <button
            type="button"
            className={primary}
            disabled={busy || !metadataValid}
            onClick={startUpload}
          >
            {busy ? "Preparing..." : "Upload video"}
          </button>
        )}

        {videoId &&
          !terminalStatuses.includes(status) &&
          status !== "ready" && (
            <button
              type="button"
              className={primary}
              disabled={busy}
              onClick={checkStatus}
            >
              {busy ? "Please wait..." : "Check status"}
            </button>
          )}

        {status === "ready" && (
          <button
            type="submit"
            className={primary}
            disabled={busy || !content.trim() || captionLength > 5000}
          >
            {busy ? "Publishing..." : "Publish video"}
          </button>
        )}
      </div>
    </form>
  );
}

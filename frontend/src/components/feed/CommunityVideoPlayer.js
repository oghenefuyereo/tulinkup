"use client";

import { useEffect, useRef, useState } from "react";

import { requestVideo } from "./communityVideoApi";

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));

  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export default function CommunityVideoPlayer({
  postId,
  video
}) {
  const mediaRef = useRef(null);
  const requestRef = useRef(null);

  const [access, setAccess] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    return () => requestRef.current?.abort();
  }, []);

  async function openVideo() {
    if (requestRef.current) return;

    const controller = new AbortController();

    requestRef.current = controller;

    setLoading(true);
    setError("");
    setAccess(null);

    try {
      const data = await requestVideo(
        `/posts/${postId}/playback`,
        { signal: controller.signal }
      );

      if (!controller.signal.aborted) {
        setAccess(data);
      }
    } catch {
      if (!controller.signal.aborted) {
        setError("Video is unavailable or you no longer have access.");
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;

        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }
  }

  useEffect(() => {
    const media = mediaRef.current;

    if (!access || !media) return;

    let disposed = false;
    let hls = null;

    function playbackError() {
      if (!disposed) {
        setError("Playback interrupted. Select Retry video to reconnect.");
      }
    }

    media.addEventListener("error", playbackError);

    async function attach() {
      try {
        const { default: Hls } = await import("hls.js");

        if (disposed) return;

        if (Hls.isSupported()) {
          hls = new Hls({
            enableWorker: true
          });

          hls.on(Hls.Events.ERROR, (_, data) => {
            if (data.fatal) {
              playbackError();
            }
          });

          hls.loadSource(access.playbackUrl);
          hls.attachMedia(media);
        } else if (
          media.canPlayType("application/vnd.apple.mpegurl")
        ) {
          media.src = access.playbackUrl;
        } else {
          throw new Error("Playback unavailable");
        }
      } catch {
        playbackError();
      }
    }

    attach();

    return () => {
      disposed = true;

      media.removeEventListener("error", playbackError);

      hls?.destroy();

      media.removeAttribute("src");
      media.load();
    };
  }, [access]);

  return (
    <div className="overflow-hidden rounded-2xl border border-[#dce3ee]">
      {access ? (
        <div className="bg-[#101a2d]">
          <video
            ref={mediaRef}
            poster={access.thumbnailUrl}
            controls
            playsInline
            autoPlay
            preload="metadata"
            className="mx-auto max-h-[540px] min-h-48 w-full object-contain"
          />
        </div>
      ) : (
        <button
          type="button"
          disabled={loading}
          onClick={openVideo}
          aria-label="Play educational video"
          className="relative flex aspect-video w-full flex-col items-center justify-center gap-3 bg-[#17233d] p-6 text-white"
        >
          <span className="grid h-16 w-16 place-items-center rounded-full bg-white/15 text-3xl">
            ▶
          </span>

          <span className="text-sm font-bold">
            {loading ? "Loading video..." : "Play video"}
          </span>

          <span className="absolute bottom-3 right-3 rounded-md bg-black/60 px-2 py-1 text-xs">
            {formatDuration(video?.durationSeconds)}
          </span>
        </button>
      )}

      {error && (
        <div className="space-y-2 p-3">
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>

          <button
            type="button"
            disabled={loading}
            onClick={openVideo}
            className="text-sm font-bold text-[#26469b]"
          >
            Retry video
          </button>
        </div>
      )}
    </div>
  );
}

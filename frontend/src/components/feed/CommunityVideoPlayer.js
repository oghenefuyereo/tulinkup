"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState
} from "react";

import { requestVideo } from "./communityVideoApi";

const players = new Map();

let manualPlayer = null;

function coordinatePlayback() {
  if (manualPlayer && manualPlayer.ratio < 0.15) {
    manualPlayer = null;
  }

  let selected = null;

  const reduceMotion =
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const saveData = navigator.connection?.saveData === true;

  if (!document.hidden) {
    if (manualPlayer && players.has(manualPlayer.element)) {
      selected = manualPlayer;
    } else if (!reduceMotion && !saveData) {
      const candidates = Array.from(players.values())
        .filter(entry => entry.ratio >= 0.6)
        .sort((a, b) => {
          const difference = b.ratio - a.ratio;

          if (Math.abs(difference) > 0.05) {
            return difference;
          }

          function distance(item) {
            const rect = item.element.getBoundingClientRect();

            return Math.abs(
              rect.top + rect.height / 2 -
              window.innerHeight / 2
            );
          }

          return distance(a) - distance(b);
        });

      selected = candidates[0] || null;
    }
  }

  for (const entry of players.values()) {
    const active = entry === selected;

    if (entry.active !== active) {
      entry.active = active;
      entry.activate(active);
    }
  }
}

function formatDuration(seconds) {
  const total = Math.max(
    0,
    Math.floor(Number(seconds) || 0)
  );

  return `${Math.floor(total / 60)}:${String(
    total % 60
  ).padStart(2, "0")}`;
}

function accessIsFresh(access) {
  return (
    access &&
    access.localExpiresAt > Date.now() + 10000
  );
}

export default function CommunityVideoPlayer({
  postId,
  video
}) {
  const containerRef = useRef(null);
  const mediaRef = useRef(null);
  const requestRef = useRef(null);
  const entryRef = useRef(null);
  const resumeTime = useRef(0);

  const [active, setActive] = useState(false);
  const [access, setAccess] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = containerRef.current;

    if (!element) return;

    const entry = {
      element,
      ratio: 0,
      active: false,

      activate(value) {
        if (!value) {
          mediaRef.current?.pause();
        }

        setActive(value);
      }
    };

    entryRef.current = entry;
    players.set(element, entry);

    let observer = null;

    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(
        entries => {
          const intersection = entries[0];

          entry.ratio = intersection.isIntersecting
            ? intersection.intersectionRatio
            : 0;

          coordinatePlayback();
        },
        {
          threshold: [0, 0.15, 0.4, 0.6, 0.8, 1]
        }
      );

      observer.observe(element);
    }

    document.addEventListener(
      "visibilitychange",
      coordinatePlayback
    );

    return () => {
      observer?.disconnect();

      requestRef.current?.abort();

      document.removeEventListener(
        "visibilitychange",
        coordinatePlayback
      );

      players.delete(element);

      if (manualPlayer === entry) {
        manualPlayer = null;
      }

      entryRef.current = null;

      coordinatePlayback();
    };
  }, []);

  const openVideo = useCallback(async () => {
    if (requestRef.current) return;

    const controller = new AbortController();

    requestRef.current = controller;

    setLoading(true);
    setError("");
    setAccess(null);

    try {
      const data = await requestVideo(
        `/posts/${postId}/playback`,
        {
          signal: controller.signal
        }
      );

      const now = Date.now();

      const providerExpiry = Date.parse(data.expiresAt);

      const localExpiresAt = Math.min(
        now + 240000,
        Number.isFinite(providerExpiry)
          ? providerExpiry
          : now + 240000
      );

      if (localExpiresAt <= now + 10000) {
        throw new Error("Playback authorization expired.");
      }

      if (!controller.signal.aborted) {
        setAccess({
          ...data,
          localExpiresAt
        });
      }
    } catch {
      if (!controller.signal.aborted) {
        setError(
          "Unable to load video. Select Retry video to reconnect."
        );
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;

        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }
  }, [postId]);

  useEffect(() => {
    if (!active || accessIsFresh(access)) return;

    const timer = setTimeout(() => {
      openVideo();
    }, 350);

    return () => clearTimeout(timer);
  }, [active, access, openVideo]);

  function activateManually() {
    const entry = entryRef.current;

    if (entry) {
      entry.ratio = Math.max(entry.ratio, 0.2);
      manualPlayer = entry;

      coordinatePlayback();
    }

    if (!accessIsFresh(access) || error) {
      openVideo();
    }
  }

  useEffect(() => {
    const media = mediaRef.current;

    if (
      !active ||
      !media ||
      !accessIsFresh(access)
    ) return;

    let disposed = false;
    let attempted = false;
    let hls = null;

    media.muted = true;

    function playbackError() {
      if (disposed) return;

      media.pause();

      hls?.stopLoad();

      setError(
        "Playback interrupted. Select Retry video to reconnect."
      );
    }

    function restorePosition() {
      if (
        resumeTime.current > 0 &&
        Number.isFinite(media.duration) &&
        resumeTime.current < media.duration
      ) {
        try {
          media.currentTime = resumeTime.current;
        } catch {
          // Continue from the beginning if seeking is unavailable.
        }
      }
    }

    function startPlayback() {
      if (
        disposed ||
        attempted ||
        !entryRef.current?.active ||
        document.hidden
      ) return;

      attempted = true;

      media.play().catch(() => {
        // Native controls remain available if autoplay is blocked.
      });
    }

    media.addEventListener(
      "loadedmetadata",
      restorePosition
    );

    media.addEventListener(
      "canplay",
      startPlayback
    );

    media.addEventListener(
      "error",
      playbackError
    );

    async function attach() {
      try {
        const { default: Hls } = await import("hls.js");

        if (disposed) return;

        if (Hls.isSupported()) {
          hls = new Hls({
            enableWorker: true,
            capLevelToPlayerSize: true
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
          playbackError();
        }
      } catch {
        playbackError();
      }
    }

    attach();

    return () => {
      disposed = true;

      resumeTime.current =
        !media.ended && Number.isFinite(media.currentTime)
          ? media.currentTime
          : 0;

      media.pause();

      media.removeEventListener(
        "loadedmetadata",
        restorePosition
      );

      media.removeEventListener(
        "canplay",
        startPlayback
      );

      media.removeEventListener(
        "error",
        playbackError
      );

      hls?.destroy();

      media.removeAttribute("src");
      media.load();
    };
  }, [active, access]);

  const width = Number(video?.width);
  const height = Number(video?.height);

  const aspectRatio =
    width > 0 && height > 0
      ? `${width} / ${height}`
      : "16 / 9";

  return (
    <div className="overflow-hidden rounded-2xl border border-[#dce3ee]">
      <div
        ref={containerRef}
        className="relative mx-auto w-full overflow-hidden bg-[#101a2d]"
        style={{
          aspectRatio,
          maxHeight: 540
        }}
      >
        {active && access ? (
          <video
            ref={mediaRef}
            poster={access.thumbnailUrl}
            controls
            playsInline
            preload="metadata"
            aria-label="Educational video"
            className="absolute inset-0 h-full w-full object-contain"
          />
        ) : (
          <button
            type="button"
            disabled={loading}
            onClick={activateManually}
            aria-label="Play educational video"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-white"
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
      </div>

      {error && (
        <div className="space-y-2 p-3">
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>

          <button
            type="button"
            disabled={loading}
            onClick={activateManually}
            className="text-sm font-bold text-[#26469b]"
          >
            Retry video
          </button>
        </div>
      )}
    </div>
  );
}

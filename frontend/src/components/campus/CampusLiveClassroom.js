"use client";

import { useEffect, useRef, useState } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  LiveKitRoom,
  VideoConference
} from "@livekit/components-react";

import "@livekit/components-styles";

const API = "/api/profile/campus/volunteer-classrooms";

export default function CampusLiveClassroom({
  bookingId,
  initialClassroom
}) {
  const router = useRouter();

  const [classroom, setClassroom] = useState(initialClassroom);
  const [connection, setConnection] = useState(null);
  const [busy, setBusy] = useState("");
  const [statusError, setStatusError] = useState("");
  const [actionError, setActionError] = useState("");
  const [verified, setVerified] = useState(true);
  const [accessLost, setAccessLost] = useState(false);

  const operating = useRef(false);
  const generation = useRef(0);

  const endpoint = `${API}/${bookingId}`;

  useEffect(() => {
    let stopped = false;
    let pending = false;
    let controller;

    async function refresh() {
      if (pending || operating.current || stopped) return;

      const version = generation.current;

      pending = true;
      controller = new AbortController();

      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal
        });

        const data = await response.json();

        if (
          stopped ||
          operating.current ||
          version !== generation.current
        ) return;

        if (response.status === 401) {
          setConnection(null);
          router.replace("/login");
          return;
        }

        if ([403, 404].includes(response.status)) {
          setAccessLost(true);
          setVerified(false);
          setConnection(null);
          return;
        }

        if (
          !response.ok ||
          data.success !== true ||
          !data.classroom
        ) {
          throw new Error("Unable to verify classroom access.");
        }

        setClassroom(data.classroom);
        setVerified(true);
        setAccessLost(false);
        setStatusError("");

        if (!data.classroom.canJoin) {
          setConnection(null);
        }
      } catch {
        if (
          !stopped &&
          !operating.current &&
          version === generation.current
        ) {
          setStatusError(
            "Classroom access could not be verified. Retrying..."
          );
          setVerified(false);
          setConnection(null);
        }
      } finally {
        pending = false;
      }
    }

    void refresh();

    const interval = window.setInterval(refresh, 5000);

    return () => {
      stopped = true;
      window.clearInterval(interval);
      controller?.abort();
    };
  }, [endpoint, router]);

  async function perform(action) {
    if (operating.current || !verified || accessLost) return;

    if (
      action === "end" &&
      !window.confirm("End this Campus session for both participants?")
    ) {
      return;
    }

    operating.current = true;
    generation.current += 1;

    setBusy(action);
    setActionError("");

    try {
      const response = await fetch(`${endpoint}/${action}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(25000)
      });

      const data = await response.json();

      if (response.status === 401) {
        setConnection(null);
        router.replace("/login");
        return;
      }

      if ([403, 404].includes(response.status)) {
        setConnection(null);
        setVerified(false);
        throw new Error("Classroom access is unavailable.");
      }

      if (
        !response.ok ||
        data.success !== true ||
        !data.classroom
      ) {
        throw new Error(
          data.message || "Unable to complete classroom request."
        );
      }

      if (action === "end") {
        setConnection(null);
        setClassroom(data.classroom);
        return;
      }

      if (
        typeof data.connection?.token !== "string" ||
        !data.connection.token ||
        typeof data.connection?.url !== "string" ||
        !data.connection.url
      ) {
        throw new Error("Invalid classroom connection.");
      }

      setClassroom(data.classroom);

      setConnection({
        token: data.connection.token,
        url: data.connection.url
      });
    } catch (error) {
      setActionError(error.message);
    } finally {
      generation.current += 1;
      operating.current = false;
      setBusy("");
    }
  }

  const volunteer =
    classroom.participantRole === "volunteer";

  const disabled =
    Boolean(busy) || !verified || accessLost;

  if (connection && !accessLost) {
    return (
      <main className="flex h-dvh flex-col bg-slate-950 text-white">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-700 p-4">
          <div>
            <h1 className="text-lg font-bold">
              {classroom.topicName}
            </h1>
            <p className="text-sm text-slate-300">
              Free Campus tutoring · {volunteer ? "Volunteer" : "Student"}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setConnection(null)}
              className="rounded-xl border border-slate-500 px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              Leave Classroom
            </button>

            {volunteer && classroom.canEnd && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => void perform("end")}
                className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {busy === "end" ? "Ending..." : "End Classroom"}
              </button>
            )}
          </div>
        </header>

        {(actionError || statusError) && (
          <p role="alert" className="bg-red-50 p-3 text-sm text-red-700">
            {actionError || statusError}
          </p>
        )}

        <div className="min-h-0 flex-1">
          <LiveKitRoom
            token={connection.token}
            serverUrl={connection.url}
            connect={true}
            video={false}
            audio={false}
            data-lk-theme="default"
            style={{ height: "100%" }}
            onDisconnected={() => {
              setConnection(current =>
                current?.token === connection.token ? null : current
              );
            }}
            onError={() => {
              setActionError("Video connection interrupted.");
            }}
          >
            <VideoConference />
          </LiveKitRoom>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-8">

      <Link
        href="/dashboard/student/campus-bookings"
        className="text-sm font-semibold text-[#26469b]"
      >
        ← Back to Campus sessions
      </Link>

      <section className="panel space-y-5 p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="rounded-full bg-[#edf1fa] px-3 py-1 text-sm font-semibold text-[#26469b]">
            Campus classroom
          </span>

          <span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-700">
            Free
          </span>
        </div>

        <div>
          <h1 className="text-3xl font-extrabold text-[#173472]">
            {classroom.topicName}
          </h1>

          <p className="mt-2 text-slate-600">
            {volunteer ? "Volunteer tutoring" : "Learning session"}
          </p>
        </div>

        <div className="space-y-2 rounded-xl bg-slate-50 p-4">
          <p className="text-sm font-semibold">Scheduled time</p>

          <p suppressHydrationWarning>
            {new Date(classroom.startsAt).toLocaleString()}
            {" – "}
            {new Date(classroom.endsAt).toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit"
            })}
          </p>
        </div>

        {accessLost ? (
          <p role="alert" className="text-red-700">
            You no longer have access to this classroom.
          </p>
        ) : (
          <div className="space-y-3">
            <h2 className="text-xl font-bold text-[#173472]">
              {classroom.classroomStatus === "ended"
                ? "Session completed"
                : classroom.classroomStatus === "ending"
                  ? "Classroom closing"
                  : classroom.bookingStatus !== "accepted"
                    ? "Classroom unavailable"
                    : classroom.canStart || classroom.canJoin
                      ? "Classroom ready"
                      : "Waiting room"}
            </h2>

            <p className="text-sm text-slate-600">
              {classroom.classroomStatus === "ended"
                ? "This Campus tutoring session has ended."
                : classroom.classroomStatus === "ending"
                  ? "No new participants can join this classroom."
                  : classroom.bookingStatus !== "accepted"
                    ? "An accepted Campus booking is required."
                    : classroom.canStart
                      ? "You can now start your volunteer tutoring session."
                      : classroom.canJoin
                        ? "You can now join your live tutoring session."
                        : volunteer
                          ? "The classroom becomes available during your scheduled appointment."
                          : "You can join when your appointment begins and the volunteer starts the classroom."}
            </p>
          </div>
        )}

        {statusError && (
          <p role="alert" className="text-sm text-red-700">
            {statusError}
          </p>
        )}

        {actionError && (
          <p role="alert" className="text-sm text-red-700">
            {actionError}
          </p>
        )}

        {!accessLost && (
          <div className="flex flex-wrap gap-3">
            {volunteer && classroom.canStart && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => void perform("start")}
                className="rounded-xl bg-[#26469b] px-5 py-3 font-bold text-white disabled:opacity-50"
              >
                {busy === "start" ? "Starting..." : "Start Live Session"}
              </button>
            )}

            {classroom.canJoin && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => void perform("join")}
                className="rounded-xl bg-[#26469b] px-5 py-3 font-bold text-white disabled:opacity-50"
              >
                {busy === "join" ? "Joining..." : "Join Live Session"}
              </button>
            )}

            {volunteer && classroom.canEnd && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => void perform("end")}
                className="rounded-xl border border-red-200 px-5 py-3 font-bold text-red-700 disabled:opacity-50"
              >
                {busy === "end" ? "Ending..." : "End Classroom"}
              </button>
            )}
          </div>
        )}

        {classroom.bookingStatus === "accepted" &&
          classroom.classroomStatus === "scheduled" &&
          !accessLost && (
            <p role="status" className="text-xs text-slate-500">
              Classroom availability updates automatically.
            </p>
          )}
      </section>
    </main>
  );
}

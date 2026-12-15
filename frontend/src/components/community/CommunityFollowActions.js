"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import CommunityMessageButton from "./CommunityMessageButton";

export default function CommunityFollowActions({
  student,
  context = "discover",
  showProfileLink = true,
  showMessageButton = true,
  onChanged
}) {
  const { user, loading } = useAuth();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const isPeer =
    student.incomingStatus === "accepted" &&
    student.outgoingStatus === "accepted";

  const canCommunityMessage =
    !loading &&
    ["student", "tutor"].includes(user?.role) &&
    user.role === student.role &&
    String(user.userId ?? user.id) !== String(student.userId) &&
    (
      student.incomingStatus === "accepted" ||
      student.outgoingStatus === "accepted"
    );

  async function act(action) {
    if (busy) return;

    setBusy(action);
    setError("");

    try {
      const response = await fetch(
        "/api/profile/student/community/follows",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            otherUserId: student.userId,
            action
          }),
          cache: "no-store"
        }
      );

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        throw new Error(
          data.error || "Unable to update relationship."
        );
      }

      onChanged?.(action);
      window.dispatchEvent(
        new Event("tulinkup:community-follow-changed")
      );

    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const buttons = [];

  if (
    context === "requests" ||
    (
      context === "discover" &&
      student.incomingStatus === "pending"
    )
  ) {
    buttons.push(
      {
        action: "accept",
        label: "Accept",
        primary: true,
        disabled: !student.canAccept
      },
      {
        action: "decline",
        label: "Decline"
      }
    );
  } else if (context === "sent") {
    buttons.push({
      action: "cancel",
      label: "Cancel request"
    });
  } else if (context === "following") {
    buttons.push({
      action: "unfollow",
      label: isPeer ? "Peers" : "Unfollow"
    });
  } else {
    if (student.outgoingStatus === "accepted") {
      buttons.push({
        action: "unfollow",
        label: isPeer ? "Peers" : "Unfollow"
      });
    } else if (student.outgoingStatus === "pending") {
      buttons.push({
        action: "cancel",
        label: "Cancel request"
      });
    } else if (student.canFollow) {
      buttons.push({
        action: "request",
        label: student.incomingStatus === "accepted"
          ? "Follow back"
          : "Follow",
        primary: true
      });
    }

    if (context === "followers") {
      buttons.push({
        action: "remove_follower",
        label: "Remove follower"
      });
    }
  }

  return (
    <div className="mt-3 space-y-2">
      {context === "discover" && (
        <div className="flex flex-wrap gap-2">
          {student.outgoingStatus === "accepted" && !isPeer && (
            <span className="rounded-full bg-[#e6f3e9] px-3 py-1 text-xs font-semibold text-[#287443]">
              Following
            </span>
          )}

          {student.outgoingStatus === "pending" && (
            <span className="rounded-full bg-[#eef1f8] px-3 py-1 text-xs font-semibold text-[#52617b]">
              Requested
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {showProfileLink && (
          <Link
            href={`/community/${student.userId}`}
            className="rounded-xl border border-[#dce3ee] bg-white px-4 py-2 text-sm font-semibold text-[#26469b] hover:bg-[#f5f7fb]"
          >
            View profile
          </Link>
        )}

        {showMessageButton && canCommunityMessage && (
          <CommunityMessageButton
            key={String(student.userId)}
            otherUserId={student.userId}
            otherUserRole={student.role}
            disabled={Boolean(busy)}
          />
        )}

        {buttons.map(button => (
          <button
            key={button.action}
            type="button"
            disabled={Boolean(busy) || button.disabled}
            onClick={() => act(button.action)}
            aria-label={
              button.action === "unfollow" && isPeer
                ? "Peers — unfollow"
                : undefined
            }
            title={
              button.action === "unfollow" && isPeer
                ? "Click to unfollow"
                : undefined
            }
            className={`rounded-xl border px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              button.primary
                ? "border-[#26469b] bg-[#26469b] text-white hover:bg-[#173472]"
                : "border-[#dce3ee] bg-white text-[#26469b] hover:bg-[#f5f7fb]"
            }`}
          >
            {busy === button.action
              ? "Please wait..."
              : button.label}
          </button>
        ))}
      </div>

      {student.incomingStatus === "pending" &&
        !student.canAccept &&
        context === "requests" && (
          <p className="text-xs text-[#68758c]">
            This request cannot be accepted right now.
          </p>
        )}

      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

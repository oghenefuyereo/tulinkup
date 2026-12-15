"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icons";
import { useAuth } from "@/context/AuthContext";

// Share simultaneous availability requests across learner cards.
let availabilityRequest = null;

function getAvailability() {
  if (!availabilityRequest) {
    availabilityRequest = fetch(
      "/api/messages/community/status",
      {
        credentials: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(15000)
      }
    )
      .then(async response => {
        const data = await response.json();

        return (
          response.ok &&
          data.success === true &&
          data.enabled === true
        );
      })
      .catch(() => false)
      .finally(() => {
        availabilityRequest = null;
      });
  }

  return availabilityRequest;
}

function validId(value) {
  return (
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

export default function CommunityMessageButton({
  otherUserId,
  otherUserRole,
  disabled = false
}) {
  const router = useRouter();
  const { user, loading } = useAuth();

  const sameRole =
    !loading &&
    ["student", "tutor"].includes(user?.role) &&
    user.role === otherUserRole &&
    String(user.userId ?? user.id) !== String(otherUserId);

  const [enabled, setEnabled] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  const startingRef = useRef(false);

  useEffect(() => {
    if (!sameRole) return;

    let active = true;

    getAvailability().then(available => {
      if (active) {
        setEnabled(available);
      }
    });

    return () => {
      active = false;
    };
  }, [sameRole]);

  async function openConversation() {
    if (
      !sameRole ||
      !enabled ||
      disabled ||
      startingRef.current
    ) {
      return;
    }

    const peerId = String(otherUserId ?? "");

    if (!validId(peerId)) {
      setError("Unable to identify this community member.");
      return;
    }

    startingRef.current = true;
    setStarting(true);
    setError("");

    try {
      const response = await fetch(
        "/api/messages/community/conversations",
        {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            otherUserId: peerId
          }),
          signal: AbortSignal.timeout(20000)
        }
      );

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        throw new Error(
          data.message || "Unable to open this conversation."
        );
      }

      const conversationId = String(
        data.conversation?.id ?? ""
      );

      if (
        !validId(conversationId) ||
        data.conversation?.conversation_type !== "community"
      ) {
        throw new Error(
          "Unable to verify this conversation."
        );
      }

      router.push(
        `/messages?conversation=${encodeURIComponent(conversationId)}`
      );
    } catch (err) {
      setError(
        err.message || "Unable to open this conversation."
      );
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  if (!sameRole || !enabled) return null;

  return (
    <>
      <button
        type="button"
        disabled={disabled || starting}
        onClick={openConversation}
        className="inline-flex items-center gap-2 rounded-xl border border-[#26469b] bg-[#26469b] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173472] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Icon name="message" className="h-4 w-4" />

        {starting ? "Opening..." : "Message"}
      </button>

      {error && (
        <p
          role="alert"
          className="basis-full text-xs text-red-700"
        >
          {error}
        </p>
      )}
    </>
  );
}

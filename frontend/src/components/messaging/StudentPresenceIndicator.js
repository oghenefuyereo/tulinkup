"use client";

import { useEffect, useState } from "react";

import { useRealtime } from "@/context/RealtimeContext";
import { MESSAGING_EVENTS } from "@/lib/realtimeClient";

const STATUS = {
  online: {
    label: "Online",
    color: "text-[#118447]"
  },
  offline: {
    label: "Offline",
    color: "text-[#68758c]"
  },
  in_session: {
    label: "In a session",
    color: "text-[#26469b]"
  }
};

export default function StudentPresenceIndicator({
  conversationId
}) {
  const {
    connected,
    subscribe,
    subscribeStudentPresence
  } = useRealtime();

  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!connected) return;

    const id = String(conversationId);

    let active = true;
    let attempts = 0;
    let retryTimer = null;
    let expiryTimer = null;

    const unsubscribe = subscribe(
      MESSAGING_EVENTS.STUDENT_PRESENCE,
      snapshot => {
        if (
          !active ||
          snapshot?.conversationId !== id
        ) {
          return;
        }

        clearTimeout(expiryTimer);

        const valid = Object.hasOwn(
          STATUS,
          snapshot.presenceStatus
        );

        setStatus(valid ? snapshot.presenceStatus : null);

        expiryTimer = setTimeout(() => {
          if (active) setStatus(null);
        }, 15000);
      }
    );

    function retry() {
      if (!active || attempts >= 4) return;

      retryTimer = setTimeout(request, 1500);
    }

    function request() {
      if (!active) return;

      attempts++;

      const sent = subscribeStudentPresence(
        id,
        accepted => {
          if (!accepted) retry();
        }
      );

      if (!sent) retry();
    }

    request();

    return () => {
      active = false;

      clearTimeout(retryTimer);
      clearTimeout(expiryTimer);

      unsubscribe();
      subscribeStudentPresence(null);
    };
  }, [
    connected,
    conversationId,
    subscribe,
    subscribeStudentPresence
  ]);

  if (!connected || !status) return null;

  return (
    <p className={`mt-1 text-xs font-medium ${STATUS[status].color}`}>
      <span aria-hidden="true" className="mr-1">●</span>
      {STATUS[status].label}
    </p>
  );
}

"use client";

import {
  useTutorPresence
} from "@/context/PublicPresenceContext";

const presenceStyles = {
  online: {
    label: "Online",
    description: "Currently connected to TuLinkUp.",
    card: "bg-[#e7f7ed] text-[#118447]",
    profile: "text-[#118447]",
  },
  appointment: {
    label: "By appointment",
    description:
      "Offline but can receive messages and booking requests.",
    card: "bg-[#fff7dc] text-[#9f7500]",
    profile: "text-[#9b7300]",
  },
  in_session: {
    label: "In a session",
    description:
      "Currently teaching in a classroom session.",
    card: "bg-[#e8efff] text-[#26469b]",
    profile: "text-[#26469b]",
  },
};

export function TutorPresenceBadge({
  tutorUserId,
  initialStatus,
  variant = "card",
}) {
  const status = useTutorPresence(
    tutorUserId,
    initialStatus
  );

  const style = presenceStyles[status];

  if (!style) {
    return null;
  }

  const isProfile = variant === "profile";

  const className = isProfile
    ? `flex items-center gap-2 text-xs font-semibold ${style.profile}`
    : `absolute left-4 top-4 rounded-full px-3 py-1.5 text-xs font-bold ${style.card}`;

  return (
    <span
      className={className}
      title={style.description}
    >
      <span
        aria-hidden="true"
        className={
          isProfile
            ? "inline-block h-2 w-2 rounded-full bg-current"
            : "mr-1.5 inline-block h-2 w-2 rounded-full bg-current"
        }
      />

      {style.label}
    </span>
  );
}

"use client";

import { useState } from "react";
import Image from "next/image";

export default function CommunityStudentAvatar({
  userId,
  displayName,
  allowImage = false,
  size = 40
}) {
  const [failed, setFailed] = useState(false);

  const initials =
    String(displayName || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => Array.from(part)[0])
      .join("")
      .toUpperCase() || "U";

  const validId =
    typeof userId === "string" &&
    /^[1-9][0-9]{0,18}$/.test(userId) &&
    BigInt(userId) <= 9223372036854775807n;

  return (
    <span
      aria-hidden="true"
      className="relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#e8eefb] font-bold text-[#26469b]"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.32
      }}
    >
      {initials}

      {allowImage && validId && !failed && (
        <Image
          src={`/api/profile/student/community/images/${userId}`}
          alt=""
          width={size}
          height={size}
          unoptimized
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover object-[center_20%]"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

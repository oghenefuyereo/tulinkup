import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin"
};

function fail(message, status, extra = {}) {
  return NextResponse.json(
    { success: false, error: message },
    {
      status,
      headers: {
        ...PRIVATE_HEADERS,
        ...extra
      }
    }
  );
}

function requestError(message, status) {
  return Object.assign(
    new Error(message),
    { status }
  );
}

async function readLimitedBody(
  message,
  maximumBytes,
  errorStatus
) {
  const length = message.headers.get(
    "content-length"
  );

  if (
    length !== null &&
    Number(length) > maximumBytes
  ) {
    await message.body?.cancel().catch(() => {});

    throw requestError(
      "Image data exceeds the permitted size.",
      errorStatus
    );
  }

  const reader = message.body?.getReader();

  if (!reader) {
    throw requestError(
      "Image data is required.",
      errorStatus === 413 ? 400 : errorStatus
    );
  }

  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      total += value.byteLength;

      if (total > maximumBytes) {
        await reader.cancel().catch(() => {});

        throw requestError(
          "Image data exceeds the permitted size.",
          errorStatus
        );
      }

      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks);
}

export async function GET(request, { params }) {
  try {
    const { userId } = await params;

    if (
      typeof userId !== "string" ||
      !/^[1-9][0-9]{0,18}$/.test(userId) ||
      BigInt(userId) > 9223372036854775807n ||
      new URL(request.url).searchParams.size > 0
    ) {
      return fail("Invalid image request.", 400);
    }

    const cookieStore = await cookies();

    const token =
      cookieStore.get("tulinkup_token")?.value;

    if (!token) {
      return fail("Authentication required.", 401);
    }

    const response = await fetch(
      `${API_URL.replace(/[/]+$/, "")}/api/media/community/student-profile-image/${userId}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "image/webp"
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});

      if (response.status === 429) {
        return fail(
          "Too many Community requests.",
          429,
          { "Retry-After": "60" }
        );
      }

      const status = [400, 401, 403, 404, 409]
        .includes(response.status)
        ? response.status
        : 502;

      return fail(
        "Profile picture unavailable.",
        status
      );
    }

    const contentType =
      response.headers.get("content-type") || "";

    if (
      contentType.split(";")[0].trim().toLowerCase()
      !== "image/webp"
    ) {
      await response.body?.cancel().catch(() => {});

      return fail("Invalid image response.", 502);
    }

    const buffer = await readLimitedBody(
      response,
      MAX_IMAGE_BYTES,
      502
    );

    if (
      buffer.length < 12 ||
      buffer.toString("ascii", 0, 4) !== "RIFF" ||
      buffer.toString("ascii", 8, 12) !== "WEBP"
    ) {
      return fail("Invalid image response.", 502);
    }

    return new Response(buffer, {
      status: 200,
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": "image/webp",
        "Content-Length": String(buffer.length)
      }
    });

  } catch {
    return fail(
      "Profile picture unavailable.",
      502
    );
  }
}

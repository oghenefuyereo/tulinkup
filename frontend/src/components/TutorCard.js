// Import Image to display tutor profile pictures.
import { TutorPresenceBadge } from "@/components/TutorPresenceBadge";

import Image from "next/image";

// Import Link to navigate to tutor profile pages.
import Link from "next/link";

// Import the reusable icons used in the tutor card.
import { Icon } from "./Icons";
import MessageTutorButton from "./messaging/MessageTutorButton";

// Define the maximum hourly teaching rate in cents.
const MAX_HOURLY_RATE_CENTS = 10000;

// Validate and convert the tutor's hourly rate into cents.
function getHourlyRateCents(value) {
  if (
    value == null ||
    !["number", "string"].includes(typeof value) ||
    String(value).trim() === ""
  ) {
    return null;
  }

  const rate = Number(value);

  if (
    !Number.isFinite(rate) ||
    rate < 0 ||
    rate > MAX_HOURLY_RATE_CENTS / 100
  ) {
    return null;
  }

  const cents = Math.round(rate * 100);

  if (Math.abs(rate * 100 - cents) > 0.000001) {
    return null;
  }

  return cents;
}

// Format the hourly rate in Canadian dollars.
function formatCurrency(cents) {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

// Create a reusable card to display a tutor's information.
export function TutorCard({
  tutor,
  showQuickActions = false,
  compact = false,
}) {
  // Get the tutor's name or use a default value.
  const name = tutor.name || tutor.full_name || "Tutor";

  // Get the tutor's professional title.
  const title = tutor.title || "Tutor";

  // Get the tutor's biography or use an empty string.
  const biography = tutor.biography || tutor.bio || "";

  // Prepare the list of subjects taught by the tutor.
  const subjects = Array.isArray(tutor.subjects)
    ? tutor.subjects
    : String(tutor.subject || "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => ({ id: name, name }));

  // Get the tutor's profile image if one is available.
  const image = tutor.image?.url
    ? tutor.image
    : tutor.profile_image_url
      ? {
          url: tutor.profile_image_url,
          alt: `${name}, tutor profile`,
        }
      : null;

  // Get and validate the tutor's hourly teaching rate.
  const hourlyRateCents = getHourlyRateCents(
    tutor.hourlyRate ?? tutor.hourly_rate
  );

  // Check whether the tutor has valid pricing.
  const hasValidRate = hourlyRateCents !== null;

  // Check whether the tutor offers free tutoring.
  const isFree =
    hasValidRate && hourlyRateCents === 0;

  // Get the tutor's rating if one exists.
  const rating =
    tutor.rating == null ? null : Number(tutor.rating);

  // Get the number of reviews received by the tutor.
  const reviewCount = Number(
    tutor.reviewCount ?? tutor.review_count ?? 0
  );

  // Check whether the tutor has been verified.
  const verified = tutor.verified === true;

  // Use the actual tutor user ID for private messaging.
  const tutorUserId =
    typeof tutor.userId === "string"
      ? tutor.userId
      : Number.isSafeInteger(tutor.userId)
        ? String(tutor.userId)
        : "";

  const hasValidTutorUserId =
    /^[1-9]\d{0,18}$/.test(tutorUserId) &&
    BigInt(tutorUserId) <= 9223372036854775807n;

  // Compact card for Learning Feed recommendations only.
  if (compact) {
    const profileHref =
      `/tutors/${encodeURIComponent(tutor.slug)}`;

    const subjectNames = subjects
      .map(subject =>
        typeof subject === "string"
          ? subject
          : subject?.name
      )
      .filter(subject =>
        typeof subject === "string" && subject.trim()
      );

    const mainSubject = subjectNames[0] || title;

    return (
      <article className="flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-[#e5e9f0] bg-white shadow-sm transition hover:shadow-md">
        <Link
          href={profileHref}
          aria-label={`View ${name}'s tutor profile`}
          className="relative block aspect-[4/3] overflow-hidden bg-[#eef2f8]"
        >
          {image ? (
            <Image
              src={image.url}
              alt={image.alt || name}
              fill
              className="object-cover object-top"
              sizes="(max-width: 640px) 45vw, 190px"
            />
          ) : (
            <div className="grid h-full place-items-center text-4xl font-bold text-[#9aa6bd]">
              {name.charAt(0).toUpperCase()}
            </div>
          )}
        </Link>

        <div className="flex min-w-0 flex-1 flex-col p-2.5 sm:p-3">
          <div className="min-h-5 min-w-0 [&>*]:static! [&>*]:max-w-full! [&>*]:px-1.5! [&>*]:py-0.5! [&>*]:text-[10px]! [&>*]:shadow-none!">
            <TutorPresenceBadge
              tutorUserId={tutorUserId}
              initialStatus={tutor.presenceStatus}
              variant="card"
            />
          </div>

          <Link
            href={profileHref}
            className="mt-1.5 block min-w-0 hover:text-[#26469b]"
          >
            <h3 className="line-clamp-2 min-h-10 text-sm font-extrabold leading-5 text-[#17233d]">
              {name}
            </h3>
          </Link>

          <p
            title={mainSubject}
            className="mt-0.5 truncate text-xs font-medium text-[#68758c]"
          >
            {mainSubject}
          </p>

          {verified && (
            <span className="mt-1 text-[10px] font-semibold text-[#26469b]">
              ✓ Verified tutor
            </span>
          )}

          <div className="mt-auto pt-2.5">
            {!hasValidRate ? (
              <p className="text-xs font-bold text-[#68758c]">
                Rate unavailable
              </p>
            ) : isFree ? (
              <p className="text-base font-extrabold text-[#118447]">
                Free
              </p>
            ) : (
              <p className="text-sm font-extrabold text-[#173472]">
                {formatCurrency(hourlyRateCents)}
                <span className="ml-0.5 text-[10px] font-medium text-[#68758c]">
                  CAD/hr
                </span>
              </p>
            )}

            {hasValidRate && !isFree && (
              <p className="mt-1 text-[10px] font-medium text-[#9f7500]">
                Paid bookings soon
              </p>
            )}

            <Link
              href={
                isFree && showQuickActions
                  ? `${profileHref}/book`
                  : profileHref
              }
              className="mt-2 flex w-full items-center justify-center rounded-lg bg-[#26469b] px-2 py-2 text-center text-xs font-bold text-white transition hover:bg-[#173472]"
              aria-label={
                isFree && showQuickActions
                  ? `LinkUp with ${name}`
                  : `View ${name}'s profile`
              }
            >
              {isFree && showQuickActions
                ? "LinkUp"
                : "View profile"}
            </Link>
          </div>
        </div>
      </article>
    );
  }

  // Display the full tutor card on marketplace pages.
  return (
    <article className="group overflow-hidden rounded-[22px] border border-[#e5e9f0] bg-white shadow-[0_12px_35px_rgba(33,52,91,.07)] transition hover:-translate-y-1 hover:shadow-[0_18px_45px_rgba(33,52,91,.12)]">
      {/* Display the tutor's profile image and availability status. */}
      <div className="relative aspect-square overflow-hidden bg-[#eef2f8]">
        {/* Show the profile image if one is available. */}
        {image ? (
          <Image
            src={image.url}
            alt={image.alt || name}
            fill
            className="object-cover object-top"
            sizes="(max-width: 768px) 100vw, 33vw"
          />
        ) : (
          // Show the first letter of the tutor's name if no image exists.
          <div className="grid h-full place-items-center text-5xl font-bold text-[#9aa6bd]">
            {name.charAt(0).toUpperCase()}
          </div>
        )}

        {/* Display automatic tutor presence. */}
        <TutorPresenceBadge
          tutorUserId={tutorUserId}
          initialStatus={tutor.presenceStatus}
          variant="card"
        />
      </div>

      {/* Display the tutor's details below the image. */}
      <div className="p-5">
        {/* Display the tutor's name, title, and verification status. */}
        <div className="flex items-start justify-between gap-3">
          <div>
            {/* Display the tutor's full name. */}
            <h3 className="text-xl font-bold text-[#17233d]">
              {name}
            </h3>

            {/* Display the tutor's professional title. */}
            <p className="mt-1 text-sm font-medium text-[#66728a]">
              {title}
            </p>
          </div>

          {/* Show a verification badge for verified tutors. */}
          {verified && (
            <span
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#26469b] text-xs font-black text-white"
              title="Verified tutor"
            >
              ✓
            </span>
          )}
        </div>

        {/* Display the subjects offered by the tutor. */}
        <div className="mt-4 flex flex-wrap gap-2">
          {subjects.map((subject, index) => {
            // Get the subject name from a string or object.
            const subjectName =
              typeof subject === "string"
                ? subject
                : subject.name;

            return (
              // Display each subject inside a styled label.
              <span
                key={
                  typeof subject === "string"
                    ? `${subject}-${index}`
                    : subject.id ?? `${subjectName}-${index}`
                }
                className="subject-pill"
              >
                {subjectName}
              </span>
            );
          })}
        </div>

        {/* Display a short preview of the tutor's biography. */}
        <p className="mt-4 line-clamp-2 text-sm leading-6 text-[#69758c]">
          {biography || "Explore this tutor's profile to learn more."}
        </p>

        {/* Display the tutor's rating and hourly rate. */}
        <div className="mt-5 flex items-center justify-between gap-3 border-t border-[#edf0f5] pt-4">
          {/* Display the tutor's rating and number of reviews. */}
          <div className="flex items-center gap-1.5 text-sm">
            {/* Show rating information only when a valid rating exists. */}
            {rating !== null && Number.isFinite(rating) ? (
              <>
                {/* Display a star icon beside the rating. */}
                <Icon
                  name="star"
                  className="h-4 w-4 fill-[#f5c518] stroke-[#f5c518]"
                />

                {/* Display the tutor's rating to one decimal place. */}
                <span className="font-bold text-[#202c45]">
                  {rating.toFixed(1)}
                </span>

                {/* Display the total number of reviews. */}
                <span className="text-[#7c879b]">
                  ({reviewCount})
                </span>
              </>
            ) : (
              // Display a message when the tutor has no rating.
              <span className="text-[#7c879b]">
                No reviews yet
              </span>
            )}
          </div>

          {/* Display the tutor's hourly teaching rate. */}
          <div className="text-right">
            {!hasValidRate ? (
              <span className="text-sm font-bold text-[#7c879b]">
                Rate unavailable
              </span>
            ) : isFree ? (
              <>
                <span className="text-xl font-extrabold text-[#118447]">
                  Free
                </span>

                <p className="mt-1 text-xs text-[#7c879b]">
                  No payment required
                </p>
              </>
            ) : (
              <>
                <span className="text-xl font-extrabold text-[#173472]">
                  {formatCurrency(hourlyRateCents)}
                </span>

                <span className="text-sm text-[#7c879b]">
                  {" "}CAD /hr
                </span>
              </>
            )}
          </div>
        </div>

        {/* Display the tutoring session type. */}
        <p className="mt-3 text-xs text-[#7c879b]">
          One-on-one tutoring
        </p>

        {/* Inform students when paid bookings are unavailable. */}
        {hasValidRate && !isFree && (
          <p className="mt-3 rounded-lg bg-[#fff7dc] p-2.5 text-xs font-medium text-[#9f7500]">
            Paid bookings are coming soon.
          </p>
        )}

        {/* Inform students when the tutor has no valid pricing. */}
        {!hasValidRate && (
          <p className="mt-3 rounded-lg bg-[#fff7dc] p-2.5 text-xs font-medium text-[#9f7500]">
            This tutor has not configured a valid hourly rate.
          </p>
        )}

        {/* Quick actions for Learning Feed tutor recommendations. */}
        {showQuickActions && (
          <div className="mt-5 flex flex-wrap items-start gap-2">
            {isFree && (
              <Link
                href={`/tutors/${encodeURIComponent(tutor.slug)}/book`}
                className="btn-primary flex min-w-0 flex-1 basis-36 items-center justify-center py-4 text-center"
                aria-label="LinkUp — book a tutoring session"
                title="Book a tutoring session"
              >
                LinkUp
              </Link>
            )}

            {hasValidTutorUserId && (
              <MessageTutorButton
                tutorUserId={tutorUserId}
                wrapperClassName="min-w-0 flex-1 basis-36"
              />
            )}
          </div>
        )}

        {/* Link to the tutor's full profile page. */}
        <Link
          href={`/tutors/${encodeURIComponent(tutor.slug)}`}
          className="btn-secondary mt-5 flex w-full items-center justify-center gap-2"
        >
          View profile

          {/* Display an arrow icon beside the link. */}
          <Icon name="arrow" className="h-4 w-4" />
        </Link>
      </div>
    </article>
  );
}
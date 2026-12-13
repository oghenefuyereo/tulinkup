// Enable client-side interactions in this component.
"use client";

// Import React hooks to manage filters and search results.
import { useMemo, useState } from "react";

// Import the reusable icon component.
import { Icon } from "./Icons";

// Import TutorCard to display each tutor's information.
import { TutorCard } from "./TutorCard";

// Define the maximum hourly teaching rate in cents.
const MAX_HOURLY_RATE_CENTS = 10000;

// Define the available hourly price filters.
const priceRanges = {
  "Free tutoring": [0, 0],
  "$0.01–$5": [1, 500],
  "Over $5–$10": [501, 1000],
  "Over $10–$15": [1001, 1500],
  "Over $15–$20": [1501, 2000],
  "Over $20–$25": [2001, 2500],
  "Over $25": [2501, 10000],
};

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

// Check whether a tutor matches the selected price range.
function matchesPriceRange(rateCents, price) {
  if (price === "Any price") {
    return true;
  }

  if (rateCents === null) {
    return false;
  }

  const range = priceRanges[price];

  if (!range) {
    return false;
  }

  const [minimum, maximum] = range;

  return (
    rateCents >= minimum &&
    rateCents <= maximum
  );
}

// Compare tutor prices while keeping unavailable rates at the bottom.
function comparePrices(a, b, descending = false) {
  const first = a.hourlyRateCents;
  const second = b.hourlyRateCents;

  if (first === null && second === null) {
    return 0;
  }

  if (first === null) {
    return 1;
  }

  if (second === null) {
    return -1;
  }

  return descending
    ? second - first
    : first - second;
}

// Prepare tutor information in a consistent format.
function normalizeTutor(tutor) {
  // Get the subjects associated with the tutor.
  const rawSubjects = Array.isArray(tutor.subjects)
    ? tutor.subjects
    : String(tutor.subject || "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);

  // Convert subjects into objects with an ID and name.
  const subjects = rawSubjects
    .map((subject) =>
      typeof subject === "string"
        ? { id: subject, name: subject }
        : subject
    )
    // Remove subjects that do not have a name.
    .filter((subject) => subject?.name);

  // Validate the tutor's hourly teaching rate.
  const hourlyRateCents = getHourlyRateCents(
    tutor.hourlyRate ?? tutor.hourly_rate
  );

  // Convert valid rates into Canadian dollars.
  const hourlyRate =
    hourlyRateCents === null
      ? null
      : hourlyRateCents / 100;

  // Get the tutor's original rating value.
  const rawRating = tutor.rating;

  // Convert the rating into a number if one exists.
  const rating =
    rawRating == null || rawRating === ""
      ? null
      : Number(rawRating);

  // Return the tutor's information in a consistent format.
  return {
    ...tutor,

    // Use default values when the tutor's name or title is missing.
    name: tutor.name || tutor.full_name || "Tutor",
    title: tutor.title || "Tutor",

    // Store the prepared list of subjects.
    subjects,

    // Store validated rates without treating missing prices as free.
    hourlyRate,
    hourly_rate: hourlyRate,
    hourlyRateCents,

    // Keep valid ratings or use null when unavailable.
    rating:
      rating !== null && Number.isFinite(rating)
        ? rating
        : null,

    // Get the number of reviews received by the tutor.
    reviewCount: Number(
      tutor.reviewCount ?? tutor.review_count ?? 0
    ),

    // Use appointment-based availability as the default.
    availabilityStatus:
      tutor.availabilityStatus ||
      tutor.availability_status ||
      "appointment",
  };
}

// Create the tutor discovery page with search and filtering options.
export function TutorDiscovery({ tutors = [] }) {
  // Store the student's search text.
  const [search, setSearch] = useState("");

  // Store the selected subject filter.
  const [subject, setSubject] = useState("All subjects");

  // Store the selected price filter.
  const [price, setPrice] = useState("Any price");

  // Store the selected rating filter.
  const [rating, setRating] = useState("Any rating");

  // Store the selected availability filter.
  const [availability, setAvailability] = useState(
    "Any availability"
  );

  // Store the selected sorting option.
  const [sort, setSort] = useState("Recommended");

  // Prepare the tutor data whenever the tutor list changes.
  const normalizedTutors = useMemo(
    () =>
      (Array.isArray(tutors) ? tutors : []).map(
        normalizeTutor
      ),
    [tutors]
  );

  // Create a unique list of subjects offered by all tutors.
  const subjects = useMemo(
    () =>
      Array.from(
        new Set(
          normalizedTutors.flatMap((tutor) =>
            tutor.subjects.map((subject) => subject.name)
          )
        )
      ).sort(),
    [normalizedTutors]
  );

  // Check whether any tutors have ratings.
  const hasRatings = normalizedTutors.some(
    (tutor) => tutor.rating !== null
  );

  // Check whether any tutors are marked as available now.
  const hasAvailableNow = normalizedTutors.some(
    (tutor) =>
      tutor.availabilityStatus === "available"
  );

  // Filter and sort tutors based on the selected options.
  const results = useMemo(() => {
    // Find tutors who match all active filters.
    const filtered = normalizedTutors.filter((tutor) => {
      // Combine searchable tutor information into one string.
      const haystack = [
        tutor.name,
        tutor.title,
        tutor.subjects
          .map((subject) => subject.name)
          .join(" "),
      ]
        .join(" ")
        .toLowerCase();

      // Check whether the tutor matches the search text.
      const matchesSearch = haystack.includes(
        search.trim().toLowerCase()
      );

      // Check whether the tutor teaches the selected subject.
      const matchesSubject =
        subject === "All subjects" ||
        tutor.subjects.some(
          (item) => item.name === subject
        );

      // Check whether the tutor matches the selected price range.
      const matchesPrice = matchesPriceRange(
        tutor.hourlyRateCents,
        price
      );

      // Check whether the tutor meets the selected minimum rating.
      const matchesRating =
        rating === "Any rating" ||
        (tutor.rating !== null &&
          tutor.rating >= Number(rating));

      // Check whether the tutor matches the availability filter.
      const matchesAvailability =
        availability === "Any availability" ||
        tutor.availabilityStatus === availability;

      // Include only tutors who match every selected filter.
      return (
        matchesSearch &&
        matchesSubject &&
        matchesPrice &&
        matchesRating &&
        matchesAvailability
      );
    });

    // Sort the filtered tutors based on the selected sorting option.
    return [...filtered].sort((a, b) => {
      // Sort tutors from the lowest hourly rate to the highest.
      if (sort === "Price: low to high") {
        return comparePrices(a, b);
      }

      // Sort tutors from the highest hourly rate to the lowest.
      if (sort === "Price: high to low") {
        return comparePrices(a, b, true);
      }

      // Sort tutors from the highest rating to the lowest.
      if (sort === "Rating") {
        return (
          (b.rating ?? -1) -
          (a.rating ?? -1)
        );
      }

      // Until a recommendation ranking system exists,
      // keep the order returned by the backend.
      return 0;
    });
  }, [
    normalizedTutors,
    search,
    subject,
    price,
    rating,
    availability,
    sort,
  ]);

  // Reset all search and filtering options to their defaults.
  function clearFilters() {
    setSearch("");
    setSubject("All subjects");
    setPrice("Any price");
    setRating("Any rating");
    setAvailability("Any availability");
    setSort("Recommended");
  }

  // Display the tutor search interface and matching results.
  return (
    <div>
      {/* Display the search bar and filtering controls. */}
      <div className="panel p-4 sm:p-5">
        {/* Create the search input for finding tutors. */}
        <label className="relative block">
          {/* Display a search icon inside the input field. */}
          <Icon
            name="search"
            className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#71809b]"
          />

          {/* Allow students to search by name, subject, or expertise. */}
          <input
            type="search"
            value={search}
            onChange={(event) =>
              setSearch(event.target.value)
            }
            className="form-input h-14 pl-12 text-base"
            placeholder="Search by tutor, subject or expertise"
            aria-label="Search tutors"
          />
        </label>

        {/* Display the subject, price, rating, availability, and sorting filters. */}
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {/* Filter tutors by the subjects they teach. */}
          <Filter
            value={subject}
            onChange={setSubject}
            options={[
              "All subjects",
              ...subjects,
            ]}
            ariaLabel="Filter by subject"
          />

          {/* Filter tutors by their hourly teaching rate. */}
          <Filter
            value={price}
            onChange={setPrice}
            options={[
              "Any price",
              ...Object.keys(priceRanges),
            ]}
            ariaLabel="Filter by hourly price in Canadian dollars"
          />

          {/* Filter tutors by their minimum rating. */}
          <Filter
            value={rating}
            onChange={setRating}
            options={
              hasRatings
                ? ["Any rating", "4.5", "4.8"]
                : ["Any rating"]
            }
            ariaLabel="Filter by rating"
          />

          {/* Filter tutors by their availability status. */}
          <Filter
            value={availability}
            onChange={setAvailability}
            options={[
              "Any availability",
              ...(hasAvailableNow
                ? ["available"]
                : []),
              "appointment",
            ]}
            labels={{
              available: "Available now",
              appointment: "By appointment",
            }}
            ariaLabel="Filter by availability"
          />

          {/* Allow students to choose how tutors are sorted. */}
          <Filter
            value={sort}
            onChange={setSort}
            options={[
              "Recommended",
              ...(hasRatings ? ["Rating"] : []),
              "Price: low to high",
              "Price: high to low",
            ]}
            ariaLabel="Sort tutors"
          />
        </div>

        {/* Explain the platform's hourly pricing. */}
        <div className="mt-4 rounded-xl bg-[#f7f9fd] p-4">
          <p className="text-sm font-bold text-[#17233d]">
            Affordable one-on-one tutoring
          </p>

          <p className="mt-1 text-xs leading-5 text-[#68758c]">
            Tutors can offer free sessions or set a paid hourly rate within current platform limits. Your total session price
            depends on the selected duration.
          </p>
        </div>

        {/* Inform students about the current payment availability. */}
        <div className="mt-3 rounded-xl bg-[#fff7dc] p-3">
          <p className="text-xs font-medium leading-5 text-[#9f7500]">
            Free tutoring sessions are available for
            booking. Paid bookings will become available
            once payment integration is complete.
          </p>
        </div>
      </div>

      {/* Display the number of matching tutors and reset option. */}
      <div className="mt-8 flex items-center justify-between gap-4">
        {/* Show how many tutors match the selected filters. */}
        <p
          className="text-sm font-semibold text-[#68758c]"
          aria-live="polite"
        >
          <span className="font-extrabold text-[#17233d]">
            {results.length}
          </span>{" "}
          {results.length === 1
            ? "tutor matches your search"
            : "tutors match your search"}
        </p>

        {/* Allow students to clear all active filters. */}
        <button
          type="button"
          onClick={clearFilters}
          className="text-sm font-bold text-[#26469b]"
        >
          Clear filters
        </button>
      </div>

      {/* Display matching tutors or a message when none are found. */}
      {results.length > 0 ? (
        // Display tutor cards in a responsive grid.
        <div className="mt-5 grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {results.map((tutor) => (
            <TutorCard
              key={tutor.id}
              tutor={tutor}
              showQuickActions
            />
          ))}
        </div>
      ) : (
        // Display a message when no tutors match the filters.
        <div className="panel mt-5 p-12 text-center">
          {/* Display a search icon. */}
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#edf1fa] text-[#26469b]">
            <Icon
              name="search"
              className="h-7 w-7"
            />
          </span>

          {/* Display the no-results heading. */}
          <h2 className="mt-5 text-xl font-bold text-[#17233d]">
            No tutors found
          </h2>

          {/* Suggest adjusting the filters to find more tutors. */}
          <p className="mt-2 text-[#68758c]">
            Try broadening your subject, price, or
            availability filters.
          </p>
        </div>
      )}
    </div>
  );
}

// Create a reusable dropdown for filtering and sorting tutors.
function Filter({
  value,
  onChange,
  options,
  labels = {},
  ariaLabel,
}) {
  return (
    <select
      // Store the currently selected filter value.
      value={value}

      // Update the filter when the user selects another option.
      onChange={(event) =>
        onChange(event.target.value)
      }

      // Apply the standard styling for dropdown inputs.
      className="form-input cursor-pointer bg-white"

      // Provide an accessible label for the dropdown.
      aria-label={ariaLabel}
    >
      {/* Display all available options in the dropdown. */}
      {options.map((option) => (
        <option
          key={option}
          value={option}
        >
          {/* Use a custom label when available. */}
          {labels[option] ?? option}
        </option>
      ))}
    </select>
  );
}


import Link from "next/link";


import { notFound } from "next/navigation";


import { BookingForm } from "@/components/BookingForm";
import { MobileNav } from "@/components/MobileNav";

// Render fresh data for each request.
export const dynamic = "force-dynamic";

// Set the Express backend URL for tutor and availability requests.
const API_URL =
  process.env.API_URL || "http://localhost:5001";

// Tutor booking page.
export default async function BookingPage({ params }) {
  // Read the tutor slug from the URL.
  const { slug } = await params;

  // Load the selected tutor's profile.
  const tutorResponse = await fetch(
    `${API_URL}/api/tutors/${encodeURIComponent(slug)}`,
    {
      cache: "no-store",
    }
  );

  // Return 404 for an unknown tutor.
  if (tutorResponse.status === 404) {
    notFound();
  }

  // Stop loading if the backend cannot retrieve the tutor's profile.
  if (!tutorResponse.ok) {
    throw new Error(
      `Unable to load tutor profile (HTTP ${tutorResponse.status}).`
    );
  }


  const tutorData = await tutorResponse.json();
  const tutor = tutorData.tutor;

  // Display a 404 page if no tutor information is available.
  if (!tutor) {
    notFound();
  }

  // Availability is associated with the tutor's user ID.
  // Get the tutor's user ID to retrieve their available teaching times.
  const tutorId = tutor.user_id ?? tutor.userId;

  // Stop loading if the tutor's user ID is missing.
  if (!tutorId) {
    throw new Error(
      "Tutor user ID is missing from the tutor API response."
    );
  }

  // Load the tutor's available time slots.
  const availabilityResponse = await fetch(
    `${API_URL}/api/availability/tutor/${encodeURIComponent(tutorId)}`,
    {
      cache: "no-store",
    }
  );

  // Handle errors if the tutor's availability cannot be retrieved.
  if (!availabilityResponse.ok) {
    // Read the error information returned by the backend.
    const errorBody = await availabilityResponse.text();

    // Log the error details to help with troubleshooting.
    console.error("Tutor availability API error:", {
      status: availabilityResponse.status,
      response: errorBody,
    });

    // Stop loading if the availability request fails.
    throw new Error(
      `Unable to load tutor availability (HTTP ${availabilityResponse.status}).`
    );
  }


  const availabilityData = await availabilityResponse.json();

  // Default to an empty availability list.
  const slots = Array.isArray(availabilityData.slots)
    ? availabilityData.slots
    : Array.isArray(availabilityData.availability)
      ? availabilityData.availability
      : [];

  // Get the tutor's name from the available profile fields.
  const tutorName =
    tutor.name ??
    tutor.display_name ??
    tutor.displayName ??
    tutor.full_name ??
    "your tutor";

  // Display the booking page with the tutor's available sessions.
  return (
    <>
      {/* Booking layout */}
      <main className="min-h-screen bg-[#f7f9fd] py-8 sm:py-12">
        <div className="page-wrap">
          {/* Back to tutor profile */}
          <Link
            href={`/tutors/${encodeURIComponent(slug)}`}
            className="text-sm font-bold text-[#52617b]"
          >
            ← Back to profile
          </Link>

          {/* Booking heading */}
          <p className="eyebrow mt-7">
            Book a session
          </p>

          {/* Show the selected tutor's name in the page heading. */}
          <h1 className="mt-3 text-3xl font-extrabold tracking-[-.04em] sm:text-4xl">
            Choose a time with {tutorName}
          </h1>

          {/* Explain how students can request a tutoring session. */}
          <p className="mt-3 text-[#68758c]">
            Select an available slot and tell your tutor
            what you want to achieve.
          </p>

          {/* Booking form */}
          <div className="mt-8">
            <BookingForm
              tutor={tutor}
              slots={slots}
            />
          </div>
        </div>
      </main>

      {/* Mobile navigation */}
      <MobileNav />
    </>
  );
}

// Import the database connection to update student and tutor profiles.
const pool = require("../config/db");

// Import the platform pricing rules.
const {
  getPricingConfig,
  validatePrivatePricing,
} = require("../utils/pricing");

// Validate the tutor's hourly rate and convert it to cents.
function validateHourlyRate(hourlyRate, pricing) {
  if (
    typeof hourlyRate !== "number" ||
    !Number.isFinite(hourlyRate) ||
    hourlyRate < 0
  ) {
    throw new Error("Enter a valid hourly rate.");
  }

  const hourlyRateCents = Math.round(hourlyRate * 100);

  if (
    Math.abs(hourlyRate * 100 - hourlyRateCents) > 0.000001
  ) {
    throw new Error(
      "The hourly rate must have no more than two decimal places."
    );
  }

  try {
    validatePrivatePricing(hourlyRateCents, pricing);
  } catch {
    throw new Error(
      `The hourly rate must be between $${pricing.MIN_PRIVATE_HOURLY_RATE_CENTS / 100} and $${pricing.MAX_PRIVATE_HOURLY_RATE_CENTS / 100} ${pricing.CURRENCY}.`
    );
  }

  return hourlyRateCents;
}

// Allow authenticated users to update their own profile information.
async function updateProfile(req, res) {
  // Get the user's ID and role from their authentication details.
  const userId = req.user?.userId;
  const role = req.user?.role;

  if (!userId || !["student", "tutor", "admin"].includes(role)) {
    return res.status(403).json({
      error: "Access denied.",
    });
  }

  // Account-only requests must not modify tutor
  // professional information.
  const accountOnly = req.body?.scope === "account";

  const professionalOnly =
    req.body?.scope === "professional";
  const educatorProfessional = professionalOnly && role === "student" && Boolean(req.user.educatorApplicationStatus);
  const teachingProfile = (role === "tutor" && !accountOnly) || educatorProfessional;

  if (
    Object.hasOwn(req.body || {}, "scope") &&
    !accountOnly &&
    !professionalOnly
  ) {
    return res.status(400).json({
      error: "Invalid update scope.",
    });
  }

  if (role === "admin" && !accountOnly) {
    return res.status(403).json({
      error: "Access denied.",
    });
  }

  if (accountOnly) {
    if (role === "student") {
      return res.status(403).json({
        error: "Access denied.",
      });
    }

    const allowed = new Set([
      "scope", "fullName", "phone",
    ]);

    if (
      !Object.hasOwn(req.body, "fullName") ||
      !Object.hasOwn(req.body, "phone") ||
      Object.keys(req.body).some(
        (key) => !allowed.has(key)
      )
    ) {
      return res.status(400).json({
        error: "Invalid account information.",
      });
    }
  }

  if (professionalOnly) {
    if (role !== "tutor" && !educatorProfessional) {
      return res.status(403).json({
        error: "Access denied.",
      });
    }

    const allowed = new Set([
      "scope",
      "title",
      "location",
      "biography",
      "qualifications",
      "experience",
      "hourlyRate",
      "subjects",
    ]);

    if (
      Object.keys(req.body).some(
        (key) => !allowed.has(key)
      ) ||
      [...allowed].some(
        (key) => !Object.hasOwn(req.body, key)
      )
    ) {
      return res.status(400).json({
        error: "Invalid professional information.",
      });
    }
  }

  // Get the profile information submitted by the user.
  const {
    fullName,
    phone = "",
    title,
    location,
    biography,
    qualifications,
    experience,
    hourlyRate,
    subjects,
  } = req.body || {};

  // Make sure the user's name and phone number meet the requirements.
  if (
    !professionalOnly &&
    (
      typeof fullName !== "string" ||
      fullName.trim().length < 2 ||
      fullName.trim().length > 100 ||
      typeof phone !== "string" ||
      phone.length > 30
    )
  ) {
    return res.status(400).json({
      error: "Enter valid personal information.",
    });
  }

  if (educatorProfessional && hourlyRate !== 0) return res.status(400).json({error:"Private tutoring pricing is not available for course educators."});

  // Store the validated subjects and hourly rate.
  let normalizedSubjects = [];
  let hourlyRateCents = null;

  // Tutors need to provide additional information about their services.
  if (teachingProfile) {
    // Check that all required tutor details are complete and valid.
    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 120 ||
      typeof location !== "string" ||
      !location.trim() ||
      location.length > 120 ||
      typeof biography !== "string" ||
      biography.trim().length < 20 ||
      biography.length > 1500 ||
      typeof qualifications !== "string" ||
      !qualifications.trim() ||
      qualifications.length > 1000 ||
      typeof experience !== "string" ||
      !experience.trim() ||
      experience.length > 1000 ||
      !Array.isArray(subjects) ||
      subjects.length < 1
    ) {
      return res.status(400).json({
        error:
          "Complete all tutor fields and choose at least one subject.",
      });
    }

    // Remove empty subjects and extra spaces from the selected subjects.
    normalizedSubjects = subjects
      .filter(
        (subject) =>
          typeof subject === "string" &&
          subject.trim().length > 0
      )
      .map((subject) => subject.trim());

    // Remove duplicate subjects.
    normalizedSubjects = [
      ...new Set(normalizedSubjects),
    ];

    // Make sure the tutor has selected at least one valid subject.
    if (
      normalizedSubjects.length === 0 ||
      normalizedSubjects.join(", ").length > 150
    ) {
      return res.status(400).json({
        error: "Choose valid subjects.",
      });
    }
  }

  let client;

  try {
    // Get a database connection to save the profile changes.
    client = await pool.connect();

    // Start a transaction so the profile updates are saved together.
    await client.query("BEGIN");

    // Retrieve the current pricing rules and validate the tutor's hourly rate.
    if (teachingProfile) {
      const pricing = await getPricingConfig(client, { lock: true });

      try {
        hourlyRateCents = validateHourlyRate(
          hourlyRate,
          pricing
        );
      } catch (error) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          error: error.message,
        });
      }
    }

    // Update the user's name and phone number in the users table.
    const updatedUser = professionalOnly
      ? educatorProfessional
        ? await client.query(
            `SELECT id, full_name, email, phone, role FROM public.users
             WHERE id=$1 AND role='student' AND account_status='active'
             AND email_verified_at IS NOT NULL AND public.personal_educator_application_status(id) IS NOT NULL
             FOR UPDATE`, [userId])
        : await client.query(
          `SELECT id, full_name, email, phone, role
           FROM public.users
           WHERE id = $1
             AND role = 'tutor'
             AND account_status = 'active'
           FOR UPDATE`,
          [userId]
        )
      : await client.query(
      `UPDATE public.users
       SET full_name = $1, phone = $2
       WHERE id = $3 AND role = $4
         AND account_status = 'active'
       RETURNING id, full_name, email, phone, role`,
      [fullName.trim(), phone.trim(), userId, role]
    );

    // Stop if the user's account cannot be found.
    if (updatedUser.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        error: "Account not found.",
      });
    }

    // Recheck after acquiring the account lock, in a new statement snapshot.
    // Concurrent admin decisions take the same account lock before the profile lock.
    if (educatorProfessional) {
      const check=await client.query("SELECT public.personal_educator_course_access($1) AS approved, public.personal_educator_application_status($1) AS status",[userId]);
      if (check.rows[0]?.approved !== false || !check.rows[0]?.status) {
        await client.query("ROLLBACK");
        return res.status(409).json({error:"The reviewed educator profile is locked. Contact support for changes."});
      }
    }

    // Save the tutor's professional information if the user is a tutor.
    if (teachingProfile) {
      await client.query(
        `INSERT INTO public.tutor_profiles
          (
            user_id,
            title,
            location,
            bio,
            qualifications,
            experience,
            hourly_rate,
            subject
          )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (user_id)
         DO UPDATE SET
           title = EXCLUDED.title,
           location = EXCLUDED.location,
           bio = EXCLUDED.bio,
           qualifications = EXCLUDED.qualifications,
           experience = EXCLUDED.experience,
           hourly_rate = EXCLUDED.hourly_rate,
           subject = EXCLUDED.subject`,
        [
          userId,
          title.trim(),
          location.trim(),
          biography.trim(),
          qualifications.trim(),
          experience.trim(),
          (hourlyRateCents / 100).toFixed(2),
          normalizedSubjects.join(", "),
        ]
      );
    }

    // Save all changes once the updates are successful.
    await client.query("COMMIT");

    // Let the frontend know the profile was updated successfully.
    return res.json({
      success: true,
      ...(role !== "admin" ? { user: updatedUser.rows[0] } : {}),
      message: "Profile updated successfully.",
    });
  } catch (error) {
    // Undo the changes if an error happens during the update.
    if (client) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error(
          "Profile rollback error:",
          rollbackError
        );
      }
    }

    // Log the error to help identify what went wrong.
    console.error("Profile update error:", error);

    return res.status(500).json({
      error: "Unable to update profile.",
    });
  } finally {
    // Release the database connection after the request is finished.
    if (client) {
      client.release();
    }
  }
}

// Expose only the authenticated learner's own educator application profile.
async function getEducatorProfile(req, res) {
  res.set("Cache-Control","private, no-store");
  if (req.user?.role !== "student" || !req.user.educatorApplicationStatus) return res.status(403).json({error:"Educator application required."});
  try {
    const result=await pool.query(`SELECT title, location, bio, qualifications, experience, hourly_rate, subject
      FROM public.tutor_profiles WHERE user_id=$1 AND public.personal_educator_application_status(user_id) IS NOT NULL`,[req.user.userId]);
    return res.json({profile:result.rows[0] ?? null});
  } catch { return res.status(503).json({error:"Educator profile unavailable."}); }
}

// Export the function so it can be used in the profile routes.
module.exports = {
  getEducatorProfile,
  updateProfile,
};

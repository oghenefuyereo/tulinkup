"use strict";

const express = require("express");
const pool = require("../config/db");

const { protect } = require("../middleware/authMiddleware");

const {
  createCampusDirectoryService,
  validId
} = require("../services/campusDirectoryService");

const {
  createCampusVerificationService
} = require("../services/campusVerificationService");

const { sendEmail } = require("../services/emailService");

const {
  leaveCampusMembership
} = require("../services/campusMembershipService");

const {
  createCampusInstitutionRequestService
} = require("../services/campusInstitutionRequestService");

const institutionRequests =
  createCampusInstitutionRequestService({
    database: pool
  });

const {
  GUIDELINES_VERSION,
  VOLUNTEER_GUIDELINES,
  createCampusVolunteerApplicationService
} = require("../services/campusVolunteerApplicationService");

const volunteerApplications =
  createCampusVolunteerApplicationService({
    database: pool
  });

const {
  createCampusVolunteerDirectoryService
} = require("../services/campusVolunteerDirectoryService");

const volunteerDirectory =
  createCampusVolunteerDirectoryService({
    database: pool
  });

const {
  createCampusVolunteerScheduleService
} = require("../services/campusVolunteerScheduleService");

const volunteerSchedule =
  createCampusVolunteerScheduleService({
    database: pool
  });

const {
  createCampusVolunteerBookingService
} = require("../services/campusVolunteerBookingService");

const volunteerBookings =
  createCampusVolunteerBookingService({
    database: pool
  });

const {
  createCampusVolunteerClassroomService
} = require("../services/campusVolunteerClassroomService");

const {
  campusRoomNamespace,
  classroomEnabled
} = require("../services/campusClassroomLifecycle");

const volunteerClassrooms =
  createCampusVolunteerClassroomService({
    database: pool
  });

function requireClassroomEnabled(req, res, next) {
  if (!classroomEnabled() || !campusRoomNamespace()) {
    return res.status(503).json({
      success: false,
      message: "Campus classrooms are not enabled."
    });
  }

  next();
}

const {
  campusAttendanceEnabled,
  createCampusVolunteerActivityService
} = require("../services/campusVolunteerAttendanceService");

const volunteerActivity =
  createCampusVolunteerActivityService({
    database: pool
  });

function requireVolunteerEnabled(req, res, next) {
  if (process.env.CAMPUS_VOLUNTEER_ENABLED !== "true") {
    return res.status(503).json({
      success: false,
      message: "Volunteer tutoring applications are coming soon."
    });
  }

  next();
}

const router = express.Router();

const directory = createCampusDirectoryService({
  database: pool
});

router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

router.use(protect);

router.use((req, res, next) => {
  if (
    req.user?.role !== "student" ||
    !validId(req.user.userId)
  ) {
    return res.status(403).json({
      success: false,
      message: "Student account required."
    });
  }

  if (process.env.CAMPUS_MEMBERSHIP_ENABLED !== "true") {
    return res.status(503).json({
      success: false,
      message: "Campus membership is coming soon."
    });
  }

  next();
});

function verificationService() {
  return createCampusVerificationService({
    database: pool,
    deliver: sendEmail,
    directory
  });
}

function handle(work) {
  return async (req, res) => {
    try {
      const result = await work(req);

      return res.json({
        success: true,
        ...result
      });
    } catch (error) {
      const allowed = [400, 403, 404, 409, 429, 503];

      if (allowed.includes(error.status)) {
        return res.status(error.status).json({
          success: false,
          message: error.message
        });
      }

      console.error("Campus request failed.");

      return res.status(500).json({
        success: false,
        message: "Unable to complete your Campus request."
      });
    }
  };
}

function requireJson(req, res, next) {
  if (!req.is("application/json")) {
    return res.status(415).json({
      success: false,
      message: "JSON request required."
    });
  }

  next();
}

router.get("/institutions", handle(async req => ({
  institutions: await directory.listInstitutions(
    req.query.search ?? ""
  )
})));

router.get("/institutions/:id", handle(async req => ({
  institution: await directory.getInstitution(req.params.id)
})));

router.get("/institution-requests", handle(async req => ({
  requests: await institutionRequests.listRequests(
    req.user.userId
  )
})));

router.post(
  "/institution-requests",
  requireJson,
  handle(async req => ({
    request: await institutionRequests.submitRequest(
      req.user.userId,
      req.body
    )
  }))
);

router.get(
  "/volunteer-booking-slots",
  requireVolunteerEnabled,
  handle(req => volunteerBookings.listSlots(
    req.user.userId, req.query
  ))
);

router.get(
  "/volunteer-bookings",
  requireVolunteerEnabled,
  handle(async req => ({
    ...await volunteerBookings.listBookings(
      req.user.userId, req.query
    ),
    classroomsEnabled:
      classroomEnabled() && Boolean(campusRoomNamespace())
  }))
);

router.post(
  "/volunteer-bookings",
  requireVolunteerEnabled,
  requireJson,
  handle(req => volunteerBookings.createBooking(
    req.user.userId, req.body
  ))
);

router.post(
  "/volunteer-bookings/:id/respond",
  requireVolunteerEnabled,
  requireJson,
  handle(req => volunteerBookings.respond(
    req.user.userId, req.params.id, req.body
  ))
);

router.get(
  "/volunteer-classrooms/:id",
  requireVolunteerEnabled,
  requireClassroomEnabled,
  handle(req => volunteerClassrooms.readStatus(
    req.user.userId,
    req.params.id
  ))
);

router.post(
  "/volunteer-classrooms/:id/:action",
  requireVolunteerEnabled,
  requireClassroomEnabled,
  requireJson,
  handle(req => volunteerClassrooms.perform(
    req.user.userId,
    req.params.id,
    req.params.action,
    req.body
  ))
);

router.get(
  "/volunteer-activity",
  requireVolunteerEnabled,
  handle(req => {
    if (!campusAttendanceEnabled()) {
      return { enabled: false };
    }

    return volunteerActivity.getActivity(
      req.user.userId,
      req.query
    );
  })
);

router.get(
  "/volunteer-schedule",
  requireVolunteerEnabled,
  handle(req => volunteerSchedule.getSchedule(
    req.user.userId
  ))
);

router.post(
  "/volunteer-schedule",
  requireVolunteerEnabled,
  requireJson,
  handle(req => volunteerSchedule.saveSchedule(
    req.user.userId,
    req.body
  ))
);

router.get(
  "/volunteer-directory",
  requireVolunteerEnabled,
  handle(req => volunteerDirectory.listVolunteers(
    req.user.userId,
    req.query
  ))
);

router.get(
  "/volunteer-applications",
  requireVolunteerEnabled,
  handle(async req => ({
    applications: await volunteerApplications.listApplications(
      req.user.userId
    ),
    guidelinesVersion: GUIDELINES_VERSION,
    guidelines: VOLUNTEER_GUIDELINES
  }))
);

router.post(
  "/volunteer-applications",
  requireVolunteerEnabled,
  requireJson,
  handle(async req => ({
    application: await volunteerApplications.submitApplication(
      req.user.userId,
      req.body
    )
  }))
);

router.post(
  "/volunteer-applications/:id/withdraw",
  requireVolunteerEnabled,
  requireJson,
  handle(async req => {
    if (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length !== 0
    ) {
      throw Object.assign(
        new Error("Invalid volunteer withdrawal."),
        { status: 400 }
      );
    }

    return volunteerApplications.withdrawApplication(
      req.user.userId,
      req.params.id
    );
  })
);

router.get("/memberships", handle(async req => {
  const { rows } = await pool.query(
    `SELECT
       m.institution_id,
       m.program_id,
       m.affiliation_type,
       m.verified_at,
       i.name AS institution_name,
       i.enabled AS institution_enabled,
       i.peer_tutoring_partner,
       p.name AS program_name

     FROM public.campus_memberships m

     JOIN public.campus_institutions i
       ON i.id = m.institution_id

     LEFT JOIN public.campus_programs p
       ON p.id = m.program_id
       AND p.institution_id = m.institution_id

     WHERE m.user_id = $1
       AND m.status = 'active'

     ORDER BY i.name`,
    [req.user.userId]
  );

  return {
    memberships: rows.map(row => ({
      institutionId: String(row.institution_id),
      institutionName: row.institution_name,

      programId: row.program_id === null
        ? null
        : String(row.program_id),

      programName: row.program_name,
      affiliationType: row.affiliation_type,
      verifiedAt: row.verified_at,
      institutionEnabled: row.institution_enabled === true,
      peerTutoringPartner:
        row.institution_enabled === true &&
        row.peer_tutoring_partner === true
    }))
  };
}));

router.post(
  "/memberships/:id/leave",
  requireJson,
  handle(async req => {
    if (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length !== 0
    ) {
      throw Object.assign(
        new Error("Invalid Campus request."),
        { status: 400 }
      );
    }

    return leaveCampusMembership(
      pool,
      req.user.userId,
      req.params.id
    );
  })
);

router.post(
  "/verification/request",
  requireJson,
  handle(async req => {
    if (process.env.EMAIL_ENABLED !== "true") {
      throw Object.assign(
        new Error("Campus email verification is unavailable."),
        { status: 503 }
      );
    }

    return verificationService().requestCode(
      req.user.userId,
      req.body
    );
  })
);

router.post(
  "/verification/confirm",
  requireJson,
  handle(async req => ({
    membership: await verificationService().verifyCode(
      req.user.userId,
      req.body
    )
  }))
);

module.exports = router;

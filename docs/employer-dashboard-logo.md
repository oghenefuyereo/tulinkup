# Employer dashboard company logo

Baseline: author-sharing update (migration 139, commit ca3fe0b on staging in the supplied deployment log).

The employer sidebar previously displayed an initial regardless of the saved company logo. The approved employer dashboard now loads the existing authenticated brand response once and shares its state across the sidebar, company profile and jobs views. The logo displays outside the edit panel as well as in it. The same state refreshes after saving, replacing or removing the logo, or using Refresh account. Initials remain the fallback for missing or failed images. The profile editor displays feedback if a selected image cannot be rendered.

The existing brand endpoint returns normalized WebP base64 bytes. The dashboard uses those bytes directly in an unoptimized image, even if the profile is private, and never calls the public company-logo route for private branding. Upload size/type limits, server-side normalization, the employer approval gate, publishing and visibility rules remain unchanged. No database, backend or public company-logo route changes.

Validation: 551 frontend tests passed; production Next.js build passed; targeted lint passed. Live authenticated staging verification is still required. After deploying, confirm saved logo displays when opening Overview and Company profile, replace and save it, remove and save it (initial fallback), and confirm private profile logo remains visible only through the authorized dashboard while the public page remains unavailable. No migration or Render redeployment is required for the fix; only the frontend needs deployment.

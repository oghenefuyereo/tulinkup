# Overview

I am a software product engineer and the founder of Inovenatic Group, a digital solutions company registered in Ontario, Canada.

TuLinkUp is an educational technology product under Inovenatic Group designed to connect students with tutors and make academic support more accessible.

For this module, I continued developing TuLinkUp to improve my understanding of networking, client-server communication, real-time messaging, video conferencing, network security, and cloud deployment.

During this module, I implemented and worked with the following networking concepts:

- **Client-server communication:** Using Next.js and React for the frontend and Node.js and Express.js for the backend.
- **Network requests and responses:** Using REST APIs to send and receive data for messaging, bookings, user profiles, and tutoring sessions.
- **TCP and WebSocket communication:** Using Socket.IO for real-time messaging, conversation updates, and unread message notifications.
- **Video conferencing:** Using LiveKit and WebRTC to support audio, video, and screen sharing during private tutoring sessions and group live classes.
- **Database communication:** Using Supabase PostgreSQL to store and retrieve user information, conversations, messages, bookings, and session information.
- **Network security:** Implementing authentication, authorization, role-based access control, administrator multi-factor authentication, and access restrictions for private conversations and classrooms.
- **External service integration:** Integrating Google and GitHub authentication, Didit sandbox identity verification, manual background verification in sandbox, booking and cancellation emails, email verification, and secure password recovery.
- **Cloud deployment:** Deploying the frontend to Vercel and the backend to Render, with a cloud-hosted Supabase PostgreSQL database.

I also continued improving the student, tutor, and administrator dashboards, message reporting, tutor approval management, and application privacy and safety features.

My purpose for developing this software is to deepen my understanding of networking, improve my problem-solving skills, and gain practical experience building secure, maintainable, and connected software that solves real-world problems.

[Software Demo Video](https://youtu.be/NNiWus8NXgo)

[TuLinkUp Staging Application](https://tulinkup-staging.vercel.app)

# Development Environment

I developed TuLinkUp using Visual Studio Code on macOS, with Git and GitHub for version control and source code management.

I used JavaScript (ES6+), Node.js, Express.js, Next.js, React, and Tailwind CSS. Socket.IO supports real-time communication, while LiveKit and WebRTC support video conferencing and screen sharing.

Supabase provides a cloud-hosted PostgreSQL database. OAuth 2.0, JWT, bcryptjs, and administrator multi-factor authentication support account security. I used npm to manage project dependencies.

The frontend is deployed on Vercel, and the backend is hosted on Render. The application is currently maintained in a staging environment for testing and demonstration before public launch.

# Useful Websites

- [MDN Web Docs – JavaScript](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
- [MDN Web Docs – WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)
- [JavaScript.info](https://javascript.info/)
- [Node.js Documentation](https://nodejs.org/en/docs)
- [Express.js Documentation](https://expressjs.com/)
- [Next.js Documentation](https://nextjs.org/docs)
- [React Documentation](https://react.dev/)
- [Socket.IO Documentation](https://socket.io/docs/v4/)
- [LiveKit Documentation](https://docs.livekit.io/)
- [Supabase Documentation](https://supabase.com/docs)
- [Google OAuth Documentation](https://developers.google.com/identity/protocols/oauth2)
- [GitHub OAuth Documentation](https://docs.github.com/en/apps/oauth-apps)
- [Vercel Documentation](https://vercel.com/docs)
- [Render Documentation](https://render.com/docs)

# Session notifications

For Step 18, apply `015_session_reminders.sql` followed by `016_session_notifications_upgrade.sql`. Hosted Supabase already has both migrations, and the delivery owner is `https://tulinkup-staging.vercel.app`. Keep `SESSION_REMINDER_SCHEDULER_ENABLED` and `LIVEKIT_ATTENDANCE_ENABLED` off pending rollout approval.

# Future Work

- Complete the secure online payment system, including tutor payouts, platform commissions, refunds, and financial management.
- Activate live tutor identity verification through Didit and operationalize the existing manual background verification system.
- Enhance the tutor rating and review experience.
- Enable live administrator invitation email delivery after appropriate security validation.
- Develop additional social learning features, including followers, educational posts, student portfolios, and community engagement.
- Expand the platform to support online courses, bootcamps, and educational job opportunities.
- Continue improving application security, scalability, performance, accessibility, and mobile responsiveness.
- Complete the final production readiness review and connect the production application to the tulinkup.com domain when ready for public launch.

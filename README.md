
# Overview

I am a software product engineer and the founder of Inovenatic Group, a digital solutions company registered in Ontario, Canada.

TuLinkUp is an educational technology product under Inovenatic Group designed to connect students with tutors and make academic support more accessible.

For this module, I continued developing TuLinkUp by integrating Google and GitHub authentication and developing an administrator dashboard for managing students, tutors, tutor approvals, account statuses, bookings, and group classes.

During this module, I applied the following JavaScript programming concepts:

- **Displaying output:** Displaying platform statistics and user information using JavaScript and React.
- **Array functions:** Using `map()`, `filter()`, and `flatMap()` to process application data.
- **Recursion:** Using a recursive function to process nested administrator navigation items.
- **External libraries:** Using JavaScript libraries and npm packages for authentication and application functionality.
- **Exception handling:** Using `try`, `catch`, and `throw` to handle errors and invalid inputs.

My purpose for developing this software is to deepen my understanding of JavaScript, improve my problem-solving skills, and gain practical experience building secure and maintainable software that solves real-world problems.

[Software Demo Video](VIDEO_LINK)

# Development Environment

I developed TuLinkUp using Visual Studio Code on macOS, with Git and GitHub for version control and source code management.

I used JavaScript (ES6+), Node.js, Express.js, Next.js, React, and Tailwind CSS. Supabase provides a cloud-hosted PostgreSQL database, while OAuth 2.0, JWT, and bcryptjs support authentication and security. I used npm to manage project dependencies.

# Useful Websites

- [MDN Web Docs – JavaScript](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
- [JavaScript.info](https://javascript.info/)
- [Node.js Documentation](https://nodejs.org/en/docs)
- [Next.js Documentation](https://nextjs.org/docs)
- [React Documentation](https://react.dev/)
- [Supabase Documentation](https://supabase.com/docs)
- [Google OAuth Documentation](https://developers.google.com/identity/protocols/oauth2)
- [GitHub OAuth Documentation](https://docs.github.com/en/apps/oauth-apps)

# Session notifications

For Step 18, apply `015_session_reminders.sql` followed by `016_session_notifications_upgrade.sql`. Hosted Supabase already has both migrations, and the delivery owner is `https://tulinkup-staging.vercel.app`. Keep `SESSION_REMINDER_SCHEDULER_ENABLED` and `LIVEKIT_ATTENDANCE_ENABLED` off pending rollout approval.

See the [Step 18 session notification guide](docs/session-notifications.md) for configuration, local validation, and rollout.

# Future Work

- Complete the secure online payment system.
- Implement tutor identity and background verification.
- Develop a tutor rating and review system.
- Improve application security, performance, and mobile responsiveness.
- Prepare TuLinkUp for public use.

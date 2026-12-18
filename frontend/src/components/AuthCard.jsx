const messages = {
  login: [
    "Learn. Practice. Build. Connect. Grow.",
    "Welcome back to your next breakthrough.",
    "Discover expert support, organise your sessions, and keep moving toward your goals.",
  ],
  student: [
    "Discover. Learn. Connect. Achieve.",
    "Your learning journey starts here.",
    "Find expert tutors, connect with your campus, build new skills and unlock opportunities for your future.",
  ],
  tutor: [
    "Teach. Inspire. Empower. Earn.",
    "Turn your knowledge into impact.",
    "Share your expertise, reach more students and build a rewarding teaching career on your own terms.",
  ],
  partnership: [
    "Educate. Engage. Empower.",
    "Bring your campus together.",
    "Connect students with academic support, strengthen campus engagement and create pathways to career success.",
  ],
  campus: [
    "Manage. Support. Transform.",
    "Welcome back to your campus.",
    "Manage peer tutoring, learning resources, student engagement and career opportunities from one place.",
  ],
  employerSignup: [
    "Discover. Recruit. Empower.",
    "Find the talent of tomorrow.",
    "Connect with ambitious students and emerging professionals, showcase your organisation and build your future workforce.",
  ],
  employerLogin: [
    "Connect. Recruit. Hire.",
    "Your next great hire awaits.",
    "Manage job postings, review applications and connect with candidates ready to make an impact.",
  ],
  recovery: [
    "Recover. Reconnect. Continue.",
    "Let’s get you back on track.",
    "Reset your password securely and pick up where you left off.",
  ],
  verify: [
    "Verify. Connect. Get started.",
    "You’re one step closer.",
    "Confirm your email address to secure your account and continue your TuLinkUp journey.",
  ],
};

function WelcomePanel({ message }) {
  const [tagline, headline, description] = messages[message];
  return (
    <aside className="hidden bg-[#173472] text-white lg:block">
      <div className="sticky top-0 flex min-h-[calc(100dvh-128px)] flex-col justify-center gap-12 p-12">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[.2em] text-[#f5c518]">{tagline}</p>
          <p className="mt-5 max-w-lg text-5xl font-extrabold leading-[1.07] tracking-[-.05em]">{headline}</p>
          <p className="mt-5 max-w-md leading-7 text-blue-100/80">{description}</p>
        </div>
        <p className="text-sm text-blue-100/80">TuLinkUp by Inovenatic Group</p>
      </div>
    </aside>
  );
}

export default function AuthCard({ title, description, wide = false, message, children }) {
  const form = (
    <main className="flex min-h-[calc(100dvh-128px)] items-start justify-center bg-[#f7f9fd] px-4 py-6 sm:px-8 sm:py-10">
      <div className={`my-auto w-full min-w-0 ${wide ? "max-w-[600px]" : "max-w-[470px]"} rounded-[26px] border border-[#e2e7ef] bg-white p-5 text-[#17233d] shadow-[0_18px_60px_rgba(28,45,78,.08)] [overflow-wrap:anywhere] sm:p-9`}>
        <h1 className={`font-extrabold tracking-[-.04em] text-[#173472] ${wide ? "text-2xl sm:text-3xl" : "text-3xl"}`}>{title}</h1>
        {description && <p className="mt-2 text-sm leading-6 text-[#566680]">{description}</p>}
        <div className={`space-y-5 text-sm leading-6 ${wide ? "mt-4" : "mt-7"}`}>{children}</div>
      </div>
    </main>
  );
  if (!message) return form;
  return (
    <div className="lg:grid lg:grid-cols-[44%_minmax(0,1fr)]">
      <WelcomePanel message={message} />
      {form}
    </div>
  );
}

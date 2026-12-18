import Link from "next/link";
import { Icon } from "./Icons";

export function InstitutionPartnership({ compact = false }) {
  if (compact) return <Link href="/institutions/partner">Partner with TuLinkUp</Link>;

  return (
    <section
      aria-label="Institutional partnerships"
      className="mt-6 border-t border-[#e2e7ef] pt-6 text-center"
    >
      <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-xl bg-[#edf1fa] text-[#26469b]">
        <Icon name="courses" className="h-6 w-6" />
      </div>

      <h2 className="text-sm font-extrabold text-[#173472]">
        Representing a school or institution?
      </h2>

      <p className="mt-2 text-sm leading-6 text-[#68758c]">
        Explore peer tutoring, courses, live classrooms and recruitment for your learning community.
      </p>

      <Link href="/institutions/partner" className="btn-secondary mt-4 inline-flex">
        Partner with TuLinkUp →
      </Link>
      <Link className="mt-3 block text-sm font-bold text-[#26469b]" href="/institutions/dashboard">Institution administrator sign-in</Link>
      <div className="mt-6 border-t pt-5">
        <h2 className="text-sm font-extrabold text-[#173472]">Looking to hire students?</h2>
        <p className="mt-2 mb-4 text-sm leading-6 text-[#68758c]">Post jobs and internships and review applicants on TuLinkUp.</p>
        <Link className="btn-secondary" href="/employers?mode=register">Join as an employer</Link>
        <Link className="mt-3 block text-sm font-bold text-[#26469b]" href="/employers">Employer sign-in</Link>
      </div>
    </section>
  );
}

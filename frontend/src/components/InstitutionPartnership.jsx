import { Icon } from "./Icons";

// Informational preview of future institutional partnerships.
export function InstitutionPartnership({ compact = false }) {
  if (compact) {
    return (
      <div>
        <span>Partner with TuLinkUp</span>
        <span className="mt-1 block text-xs text-blue-100/60">
          Coming soon
        </span>
      </div>
    );
  }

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
        Bring TuLinkUp to your learning community.
      </p>

      <p className="mt-3 text-sm font-bold text-[#26469b]">
        Partner with TuLinkUp
      </p>

      <p className="mt-1 text-xs text-[#68758c]">
        Coming soon
      </p>
    </section>
  );
}

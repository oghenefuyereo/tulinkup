"use client";

import { useEffect, useState } from "react";

const countryCodes = `
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
DE DJ DK DM DO DZ EC EE EG EH ER ES ET
FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT
JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
LA LB LC LI LK LR LS LT LU LV LY
MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
NA NC NE NF NG NI NL NO NP NR NU NZ OM
PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA
RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ
UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
`.trim().split(/\s+/);

const countryNames = new Intl.DisplayNames(
  ["en"],
  { type: "region" }
);

const countries = countryCodes
  .map(code => ({
    code,
    name: countryNames.of(code),
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

const initialForm = {
  institutionName: "",
  institutionType: "college",
  countryCode: "",
  officialWebsite: "",
  schoolDomain: "",
  programName: "",
};

const fieldClass =
  "w-full rounded-xl border border-[#dce2ec] bg-white px-4 py-3 text-sm outline-none focus:border-[#26469b] focus:ring-2 focus:ring-[#26469b]/15";

export default function CampusInstitutionRequest({
  request,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const result = await request(
          "institution-requests",
          { signal: controller.signal }
        );

        if (!controller.signal.aborted) {
          setRequests(result.requests);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err.message);
        }
      }
    }

    void load();

    return () => controller.abort();
  }, [request]);

  function update(field, value) {
    setForm(previous => ({
      ...previous,
      [field]: value,
    }));
  }

  async function submit(event) {
    event.preventDefault();

    if (busy || disabled) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const result = await request(
        "institution-requests",
        {
          method: "POST",
          body: JSON.stringify({
            ...form,
            programName: form.programName.trim() || null,
          }),
        }
      );

      setRequests(previous => [
        result.request,
        ...previous,
      ]);

      setForm(initialForm);
      setOpen(false);

      setNotice(
        "Institution submitted for review. You can track its status below."
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-[#e3e7ef] bg-slate-50 p-4">
      <div>
        <h3 className="text-sm font-bold text-[#173472]">
          Can&apos;t find your institution?
        </h3>

        <p className="mt-1 text-xs leading-5 text-slate-600">
          Your school does not need to partner with TuLinkUp
          for you to join its academic community.
        </p>
      </div>

      {!open && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setOpen(true);
            setError("");
            setNotice("");
          }}
          className="rounded-xl border border-[#26469b] bg-white px-4 py-2 text-sm font-bold text-[#26469b] disabled:opacity-50"
        >
          + Add your institution
        </button>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-xl bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}

      {open && (
        <form onSubmit={submit} className="space-y-4">
          <fieldset
            disabled={busy || disabled}
            className="space-y-4"
          >
            <label className="block space-y-2 text-sm font-semibold">
              <span>Institution name</span>
              <input
                required
                maxLength={180}
                className={fieldClass}
                placeholder="College or university name"
                value={form.institutionName}
                onChange={event =>
                  update("institutionName", event.target.value)
                }
              />
            </label>

            <label className="block space-y-2 text-sm font-semibold">
              <span>Institution type</span>

              <select
                className={fieldClass}
                value={form.institutionType}
                onChange={event =>
                  update("institutionType", event.target.value)
                }
              >
                <option value="college">College</option>
                <option value="university">University</option>
              </select>
            </label>

            <label className="block space-y-2 text-sm font-semibold">
              <span>Country</span>

              <select
                required
                className={fieldClass}
                value={form.countryCode}
                onChange={event =>
                  update("countryCode", event.target.value)
                }
              >
                <option value="">Select country</option>

                {countries.map(country => (
                  <option
                    key={country.code}
                    value={country.code}
                  >
                    {country.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-2 text-sm font-semibold">
              <span>Official institution website</span>

              <input
                type="url"
                required
                maxLength={2048}
                className={fieldClass}
                placeholder="https://www.yourschool.edu"
                value={form.officialWebsite}
                onChange={event =>
                  update("officialWebsite", event.target.value)
                }
              />
            </label>

            <label className="block space-y-2 text-sm font-semibold">
              <span>School email domain</span>

              <input
                required
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                maxLength={254}
                className={fieldClass}
                placeholder="students.yourschool.edu"
                value={form.schoolDomain}
                onChange={event =>
                  update("schoolDomain", event.target.value)
                }
              />

              <span className="block text-xs font-normal leading-5 text-slate-500">
                Enter only the part after @ in your school email.
                Do not enter your full email address.
              </span>
            </label>

            <label className="block space-y-2 text-sm font-semibold">
              <span>Academic program (optional)</span>

              <input
                maxLength={150}
                className={fieldClass}
                placeholder="e.g. Graphic Design"
                value={form.programName}
                onChange={event =>
                  update("programName", event.target.value)
                }
              />
            </label>

            <p className="text-xs leading-5 text-slate-600">
              TuLinkUp will review the institution and email
              domain before enabling school email verification.
              Submitting this request does not create a partnership.
            </p>

            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                className="rounded-xl bg-[#26469b] px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
              >
                {busy ? "Submitting..." : "Submit institution"}
              </button>

              <button
                type="button"
                className="px-3 py-2 text-sm font-semibold text-slate-600"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}

      {requests.length > 0 && (
        <div className="space-y-3 border-t border-slate-200 pt-4">
          <h4 className="text-sm font-bold text-[#173472]">
            Your institution requests
          </h4>

          {requests.map(item => (
            <article
              key={item.requestId}
              className="rounded-xl border border-[#e3e7ef] bg-white p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold">
                  {item.institutionName}
                </p>

                <span
                  className={`rounded-full px-2 py-1 text-xs font-semibold ${
                    item.status === "approved"
                      ? "bg-emerald-50 text-emerald-800"
                      : item.status === "declined"
                        ? "bg-red-50 text-red-800"
                        : "bg-amber-50 text-amber-800"
                  }`}
                >
                  {item.status === "approved"
                    ? "Approved"
                    : item.status === "declined"
                      ? "Declined"
                      : "Pending review"}
                </span>
              </div>

              <p className="mt-1 text-xs text-slate-500">
                {item.schoolDomain}
              </p>

              {item.status === "approved" && (
                <p className="mt-2 text-xs text-emerald-700">
                  Search for this institution above to verify your
                  school email and join.
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

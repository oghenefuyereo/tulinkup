"use client";

import { useState } from "react";
import { confirmAdministratorAction } from "@/lib/adminMfaClient";
import { PRICING_FIELDS, makePricingDraft, readPricingDraft, pricingBody, verifyPricingSave } from "@/lib/adminPricingForm.mjs";

export default function AdminPricingEditor({ settings, onSaved, onBusy }) {
  const [open,setOpen]=useState(false);
  const [draft,setDraft]=useState(()=>makePricingDraft(settings));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [uncertain,setUncertain]=useState(false);
  const enabled=settings.pricingEditingEnabled===true && Number.isSafeInteger(settings.pricingVersion)
    && !settings.paidTutoringEnabled && !settings.tutorTransfersEnabled;
  let values=null;
  let validation="";
  try { values=readPricingDraft(draft,settings); }
  catch (err) { validation=err.message; }
  const changed=values && PRICING_FIELDS.some(field=>values[field.key]!==settings[field.key]);
  const share=values ? 100-values.platformCommissionPercent : null;

  function cancel() {
    if (busy) return;
    setOpen(false);
    setDraft(makePricingDraft(settings));
    setError("");
  }

  async function save(event) {
    event.preventDefault();
    if (!enabled || busy || uncertain || !changed || !values) return;
    setBusy(true);
    onBusy(true);
    setError("");
    let attempted=false;
    try {
      const body=pricingBody(values,settings.pricingVersion);
      const proof=await confirmAdministratorAction("platform_pricing_update","1",body);
      attempted=true;
      const response=await fetch("/api/admin/settings",{
        method:"PATCH",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(45000),
        headers:{"Content-Type":"application/json","X-Admin-Step-Up":proof},
        body:JSON.stringify(body),
      });
      if (!response.ok) {
        if (response.status===409) {
          setUncertain(true);
          setError("Settings changed. Refresh before editing again.");
          return;
        }
        if (response.status>=500) throw new Error("Save outcome not confirmed.");
        setError(response.status===401 ? "Your session expired. Sign in again." :
          "Pricing was not saved. Confirm your administrator access and try again.");
        return;
      }
      verifyPricingSave(await response.json(),body);
      onSaved();
    } catch {
      if (attempted) {
        setUncertain(true);
        setError("Save outcome was not confirmed. Refresh before retrying.");
      } else setError("Security key confirmation was not completed. No pricing update was sent.");
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  if (!open) return (
    <button type="button" onClick={()=>setOpen(true)}
      className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
      {enabled ? "Edit pricing" : "Preview pricing changes"}
    </button>
  );

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6">
      <h2 className="text-lg font-semibold text-gray-900">{enabled ? "Edit pricing" : "Preview pricing changes"}</h2>
      <p className="mt-1 text-sm text-gray-600">
        {enabled ? "Changes affect future pricing only. Existing agreements retain their stored terms." :
          "Editing is not enabled yet. You can preview pricing changes, but they will not be saved."}
      </p>
      <form onSubmit={save} className="mt-5 space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {PRICING_FIELDS.map(field=>(
            <label key={field.key} className="block text-sm font-medium text-gray-700">
              {field.label}
              <input type="text" inputMode={field.money ? "decimal" : "numeric"}
                maxLength={12} required value={draft[field.key]} disabled={busy || uncertain}
                onChange={event=>{setDraft(old=>({...old,[field.key]:event.target.value}));setError("");}}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 disabled:opacity-60" />
            </label>
          ))}
          <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
            <p className="text-sm text-gray-600">Tutor revenue share</p>
            <p className="mt-1 text-xl font-semibold text-gray-900">{share===null ? "—" : share+"%"}</p>
          </div>
        </div>
        {validation && <p role="status" className="text-sm text-red-700">{validation}</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <button type="button" onClick={cancel} disabled={busy}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50">Cancel</button>
          <button type="submit" disabled={!enabled || busy || uncertain || !changed || !values}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? "Confirming..." : "Save pricing changes"}
          </button>
        </div>
      </form>
    </section>
  );
}

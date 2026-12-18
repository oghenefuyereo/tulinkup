"use client";
import {useState} from "react";
import Link from "next/link";
import {partnershipRequest} from "@/lib/partnershipRequest";

const field="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-3 text-base font-normal text-slate-900";
const plain="text-sm font-semibold text-[#26469b] underline";
export default function InstitutionSignIn({token,onReady,initialError}){
 const [stage,setStage]=useState(token?"link":"email"),[challenge,setChallenge]=useState(null);
 const [notice,say]=useState(""),[error,warn]=useState(initialError),[busy,wait]=useState(false);
 function acceptChallenge(result){
  const validTicket=typeof result.ticket==="string"&&/^[a-f0-9]{64}$/.test(result.ticket);
  const validSetup=result.setup===true&&typeof result.seed==="string"&&/^[A-Z2-7]{32}$/.test(result.seed)&&typeof result.recovery==="string"&&/^[a-f0-9]{32}$/.test(result.recovery);
  const validExisting=result.setup===false&&!result.seed&&!result.recovery;
  if(!validTicket||!(validSetup||validExisting)){
   change("email");warn("Security setup could not be confirmed. Request a fresh email link or contact support.");return;
  }
  setChallenge(result);setStage("factor");
 }
 function change(next){setStage(next);say("");warn("");setChallenge(null);}
 async function submit(e){
  e.preventDefault();
  if(busy)return;
  const values=Object.fromEntries(new FormData(e.currentTarget));
  wait(true);say("");warn("");
  try{
   if(stage==="factor"){
    await partnershipRequest("portal",{op:"factor",ticket:challenge.ticket,code:values.code,remember:values.remember==="on"});
    await onReady();return;
   }
   if(stage==="link"){
    if(values.password!==values.repeat){warn("Passwords must match.");return;}
    const result=await partnershipRequest("portal",{op:"begin",token,password:values.password,recovery:values.recovery.trim().toLowerCase()});
    acceptChallenge(result);return;
   }
   const address={email:values.email.trim(),domain:values.domain.trim()};
   if(stage==="password"){
    const result=await partnershipRequest("portal",{op:"password",...address,password:values.password});
    acceptChallenge(result);return;
   }
   await partnershipRequest("portal",{op:"request",...address});
   say("If you have active access, check your work inbox. Open the link within 10 minutes to sign in or set a password.");
  }catch(err){
   if(err.status===429)warn("Too many attempts. Wait before trying again or request a new link.");
   else if(![400,401,403].includes(err.status))warn("Sign-in is unavailable. Refresh and try again.");
   else if(stage==="factor")warn("Use a fresh code from your authenticator app, not your email. If you never set up an authenticator, start again with a secure email link.");
   else if(stage==="link")warn("Check your password and recovery code, or request a new link.");
   else warn("Check your work email and sign-in details, or request a private link.");
  }finally{wait(false);}
 }
 const byPassword=stage==="password";
 return <section className="mx-auto my-12 max-w-lg px-4 text-[#173472]">
  <header className="rounded-t-2xl border-b-4 border-yellow-400 bg-[#173472] p-7 text-white">
   <p className="font-bold text-yellow-300">TuLinkUp for institutions</p>
   <h1 className="mt-2 text-3xl font-extrabold">{stage==="factor"?(challenge.setup?"Set up two-factor sign-in":"Verify your sign-in"):stage==="link"?"Confirm your sign-in":byPassword?"Welcome back":"Work email verification"}</h1>
  </header>
  <form key={stage} onSubmit={submit}>
   <fieldset disabled={busy} className="min-w-0 space-y-4 rounded-b-2xl bg-white p-6 shadow-sm">
    {stage==="factor"?<>
     {challenge.setup&&<>
      <p>Open Google Authenticator or Microsoft Authenticator. Add a time-based account named TuLinkUp using the manual setup key below. Your app generates the six-digit code; it is not sent by email.</p>
      <code className="block break-all rounded-lg bg-slate-100 p-3">{challenge.seed}</code>
      <p className="font-bold">Save your recovery code</p>
      <code className="block break-all rounded-lg bg-amber-50 p-3">{challenge.recovery}</code>
      <p>Keep this code separate from your phone. You’ll need it and a fresh email link to replace a lost authenticator.</p>
      <label className="block"><input type="checkbox" required/> I saved my private recovery code.</label>
     </>}
     <label className="block font-bold">Authenticator code<input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required className={field}/></label>
     <p className="text-sm">Enter the current six-digit code from your authenticator app within five minutes. You have five attempts.</p>
     <label className="block"><input name="remember" type="checkbox"/> Remember me for 7 days on this private device</label>
     <button className="btn-primary w-full">Verify and open dashboard</button>
     <button type="button" className={plain} onClick={()=>change("email")}>Start again</button>
    </>:stage==="link"?<>
     <p>Continue with your email link. To set or reset your password, complete both password fields before continuing.</p>
     <label className="block font-bold">New password (optional)<input type="password" name="password" minLength={15} maxLength={128} autoComplete="new-password" className={field}/></label>
     <p className="text-sm">Use 15 to 128 characters. Your password changes only after two-factor verification.</p>
     <label className="block font-bold">Confirm new password<input type="password" name="repeat" minLength={15} maxLength={128} autoComplete="new-password" className={field}/></label>
     <details><summary className="cursor-pointer font-semibold">Lost your authenticator?</summary>
      <label className="block">Recovery code<input name="recovery" autoComplete="off" maxLength={32} pattern="[a-fA-F0-9]{32}" className={field}/></label>
      <p>Enter your saved recovery code to set up a replacement authenticator.</p>
     </details>
     <button className="btn-primary w-full">Continue to verification</button>
     <button type="button" className={plain} onClick={()=>change("email")}>Request another link</button>
    </>:<>
     <p>{byPassword?"Sign in to manage your institution and campus services.":"First time here or lost access? Enter your accepted administrator email. Open the secure link to set up your password and authenticator, or recover access."}</p>
     <label className="block font-bold">Institutional email<input name="email" type="email" autoComplete="username" maxLength={254} required className={field}/></label>
     {byPassword&&<>
      <label className="block font-bold">Password<input name="password" type="password" minLength={15} maxLength={128} autoComplete="current-password" required className={field}/></label>
      <button type="button" className={plain} onClick={()=>change("email")}>Forgot password?</button>
     </>}
     <details><summary className="cursor-pointer text-sm font-semibold">School domain differs from your email?</summary>
      <label className="block">Verified school domain<input name="domain" placeholder="example.edu" maxLength={240} className={field}/></label>
     </details>
     <button className="btn-primary w-full">{byPassword?"Sign in":"Send secure link"}</button>
     {byPassword&&<p className="text-sm">First time here? Use a sign-in link to set up your authenticator and password.</p>}
     <button type="button" className="btn-secondary w-full" onClick={()=>change(byPassword?"email":"password")}>{byPassword?"Email me a sign-in link":"Sign in with password"}</button>
    </>}
    {busy&&<p role="status">Please wait…</p>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert" className="text-red-800">{error}</p>}
    <p className="border-t pt-4 text-sm">Not yet a partner? <Link href="/institutions/partner" className={plain}>Request a partnership</Link></p>
   </fieldset>
  </form>
 </section>;
}

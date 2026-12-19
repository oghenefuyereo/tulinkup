"use client";

import Link from "next/link";
import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { Icon } from "./Icons";
import { ACCOUNT_MODES, accountModePath, isPersonalRole } from "@/lib/accountModes.mjs";
import { useAccountMode } from "@/context/useAccountMode";

export function AccountModeSwitcher({ user, close, currentMode }) {
  const { active, select } = useAccountMode(user);
  const { refreshUser } = useAuth();
  const router = useRouter();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const lock=useRef(false);
  async function change(event,mode) {
    if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");
    try {
      const response=await fetch("/api/auth/workspace-mode",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({mode}),credentials:"same-origin",signal:AbortSignal.timeout(20000)});
      const data=await response.json();
      if(!response.ok||data.success!==true||data.mode!==mode)throw Error("Save failed");
      select(mode);
      await refreshUser();
      close?.();
      router.push(accountModePath(mode));
    } catch {setError("Could not save your account mode. Please try again.");}
    finally {lock.current=false;setBusy(false);}
  }
  if (!isPersonalRole(user?.role)) return null;
  return <nav aria-label="Account modes" className="space-y-1">
    <h2 className="px-3 pb-1 pt-2 text-xs font-bold uppercase tracking-wider text-[#566680]">Switch account mode</h2>
    {ACCOUNT_MODES.map(mode => {
      const selected = (currentMode ?? active) === mode.id;
      return <Link key={mode.id} href={accountModePath(mode.id)}
        aria-current={selected ? "page" : undefined}
        aria-disabled={busy || undefined}
        onClick={event => change(event,mode.id)}
        className={"flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 focus-visible:ring-2 focus-visible:ring-[#26469b] " + (selected ? "bg-[#edf1fa] text-[#173472]" : "text-[#26334f] hover:bg-[#f3f6fc]")}>
        <Icon name={mode.icon} className="h-5 w-5 shrink-0 text-[#173472]"/>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold">{mode.label}</span>
          <span className="block text-xs text-[#566680]">{mode.description}</span>
        </span>
        {selected && <span aria-label="Selected" className="shrink-0 text-sm font-bold text-[#26469b]">✓</span>}
      </Link>;
    })}
    {busy && <p role="status" className="px-3 text-xs text-[#566680]">Switching account mode…</p>}
    {error && <p role="alert" className="px-3 text-xs text-red-700">{error}</p>}
  </nav>;
}

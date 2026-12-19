"use client";

import Link from "next/link";
import { Icon } from "./Icons";
import { ACCOUNT_MODES, accountModePath, isPersonalRole } from "@/lib/accountModes.mjs";
import { useAccountMode } from "@/context/useAccountMode";

export function AccountModeSwitcher({ user, close, currentMode }) {
  const { active, select } = useAccountMode(user);
  if (!isPersonalRole(user?.role)) return null;
  return <nav aria-label="Account modes" className="space-y-1">
    <h2 className="px-3 pb-1 pt-2 text-xs font-bold uppercase tracking-wider text-[#566680]">Switch account mode</h2>
    {ACCOUNT_MODES.map(mode => {
      const selected = (currentMode ?? active) === mode.id;
      return <Link key={mode.id} href={accountModePath(mode.id)}
        aria-current={selected ? "page" : undefined}
        onClick={() => { select(mode.id); close?.(); }}
        className={"flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 focus-visible:ring-2 focus-visible:ring-[#26469b] " + (selected ? "bg-[#edf1fa] text-[#173472]" : "text-[#26334f] hover:bg-[#f3f6fc]")}>
        <Icon name={mode.icon} className="h-5 w-5 shrink-0 text-[#173472]"/>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold">{mode.label}</span>
          <span className="block text-xs text-[#566680]">{mode.description}</span>
        </span>
        {selected && <span aria-label="Selected" className="shrink-0 text-sm font-bold text-[#26469b]">✓</span>}
      </Link>;
    })}
  </nav>;
}

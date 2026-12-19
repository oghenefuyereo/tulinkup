"use client";

import { useCallback, useSyncExternalStore } from "react";
import { defaultAccountMode, preferenceKey, readAccountMode, writeAccountMode, isAccountMode } from "@/lib/accountModes.mjs";

const EVENT = "tulinkup:account-mode-change";
// Only a presentation preference is stored; no token, identity or permissions.
const temporary = new Map();

function subscribe(notify) {
  window.addEventListener(EVENT, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(EVENT, notify);
    window.removeEventListener("storage", notify);
  };
}

export function useAccountMode(user) {
  const key = preferenceKey(user);
  const role = user?.role;
  const id = user?.id;
  const savedMode = user?.accountMode;
  const getSnapshot = useCallback(() => {
    if (!key) return null;
    if (isAccountMode(savedMode)) return savedMode;
    if (temporary.has(key)) return temporary.get(key);
    try { return readAccountMode(window.localStorage, {id, role}); }
    catch { return defaultAccountMode(role); }
  }, [key, id, role, savedMode]);
  const getServerSnapshot = useCallback(() => key && isAccountMode(savedMode) ? savedMode : defaultAccountMode(role), [key, savedMode, role]);
  const active = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const select = useCallback(mode => {
    if (!key || !isAccountMode(mode)) return;
    try {
      if (writeAccountMode(window.localStorage, {id, role}, mode)) temporary.delete(key);
      else temporary.set(key, mode);
    } catch { temporary.set(key, mode); }
    window.dispatchEvent(new Event(EVENT));
  }, [key, id, role]);
  return { active, select };
}

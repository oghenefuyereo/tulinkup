// Account modes select a workspace, never an authorization role.
export const ACCOUNT_MODES = Object.freeze([
  { id: "learner", label: "Learner", icon: "courses", description: "Learn and develop skills" },
  { id: "educator", label: "Educator", icon: "book", description: "Teach and share knowledge" },
  { id: "professional", label: "Professional", icon: "briefcase", description: "Meet, collaborate and grow" },
]);
export const isPersonalRole = role => role === "student" || role === "tutor";
export const isAccountMode = mode => ACCOUNT_MODES.some(entry => entry.id === mode);
export const defaultAccountMode = role => role === "tutor" ? "educator" : role === "student" ? "learner" : null;
export const accountModePath = mode => isAccountMode(mode) ? "/dashboard/workspace/" + mode : null;
export const accountModeFromPath = path => ACCOUNT_MODES.find(mode => accountModePath(mode.id) === path)?.id ?? null;
export const preferenceKey = user => isPersonalRole(user?.role) && user?.id != null
  ? "tulinkup:account-mode:v1:" + String(user.id) : null;
export function resolveAccountMode(role, preferred) {
  return isPersonalRole(role) ? (isAccountMode(preferred) ? preferred : defaultAccountMode(role)) : null;
}
export function readAccountMode(storage, user) {
  const key = preferenceKey(user);
  let saved = null;
  try { if (key) saved = storage?.getItem(key); } catch { /* storage unavailable */ }
  return resolveAccountMode(user?.role, saved);
}
export function writeAccountMode(storage, user, mode) {
  const key = preferenceKey(user);
  if (!key || !isAccountMode(mode)) return false;
  try { storage.setItem(key, mode); return true; } catch { return false; }
}

export function fetchSessionUser(token) {
  const apiBase = (process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");

  return fetch(`${apiBase}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
}

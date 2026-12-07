export function isSameOriginAuthRequest(request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  return Boolean(origin) && site !== "cross-site" &&
    origin === new URL(process.env.APP_ORIGIN || request.url).origin;
}

export function isJsonAuthRequest(request) {
  return request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() === "application/json";
}

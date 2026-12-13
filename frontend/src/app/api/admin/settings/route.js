import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isTrustedAdminOrigin } from "@/lib/adminMutationSecurity";
import { validatePricingBody, verifyPricingSave } from "@/lib/adminPricingForm.mjs";
import {
  validateAdminSettingsResponse,
} from "@/lib/adminSettingsResponse";

export const dynamic = "force-dynamic";

const API_URL =
  (process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");

// Keep administrator settings out of response caches.
function respond(data, status) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

// Retrieve settings through the protected backend API.
export async function GET(request) {
  const cookieStore = await cookies();
  const token = cookieStore.get("tulinkup_token")?.value;

  if (!token) {
    return respond(
      {
        success: false,
        error: "Authentication required.",
      },
      401
    );
  }

  const query = new URL(request.url).searchParams;

  if (query.size !== 0) {
    return respond(
      {
        success: false,
        error: "Unsupported settings query.",
      },
      400
    );
  }

  let response;

  try {
    response = await fetch(
      `${API_URL}/api/admin/settings`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      }
    );
  } catch {
    return respond(
      {
        success: false,
        error: "Platform settings are temporarily unavailable.",
      },
      503
    );
  }

  if (!response.ok) {
    const errors = {
      400: "Invalid settings request.",
      401: "Authentication required.",
      403: "Administrator access required.",
      429: "Too many requests. Please try again later.",
    };

    const status = Object.hasOwn(errors, response.status)
      ? response.status
      : 503;

    return respond(
      {
        success: false,
        error: errors[status] ||
          "Platform settings are temporarily unavailable.",
      },
      status
    );
  }

  try {
    const data = await response.json();
    const validated = validateAdminSettingsResponse(data);

    return respond(validated, 200);
  } catch {
    return respond(
      {
        success: false,
        error: "Invalid platform settings response.",
      },
      502
    );
  }
}

// Forward only validated, same-origin pricing mutations; the backend independently
// checks Super Admin status, current session, step-up proof and version.
export async function PATCH(request) {
  if (!isTrustedAdminOrigin(request)) return respond({success:false,error:"Invalid request origin."},403);
  if (new URL(request.url).search) return respond({success:false,error:"Unsupported query."},400);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return respond({success:false,error:"JSON required."},415);
  }
  const token = (await cookies()).get("tulinkup_token")?.value;
  if (!token) return respond({success:false,error:"Sign in required."},401);
  const proof=request.headers.get("X-Admin-Step-Up");
  if (!/^[a-f0-9]{64}$/.test(proof??"")) {
    return respond({success:false,error:"Confirmation required.",code:"ADMIN_STEP_UP_REQUIRED"},403);
  }
  let body;
  try {
    const raw=await request.text();
    if(raw.length>4096) return respond({success:false,error:"Invalid pricing request."},400);
    body=validatePricingBody(JSON.parse(raw));
  } catch {
    return respond({success:false,error:"Invalid pricing request."},400);
  }
  try {
    const response=await fetch(API_URL+"/api/admin/settings",{
      method:"PATCH",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Admin-Step-Up":proof},
      body:JSON.stringify(body),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(40000)
    });
    if (!response.ok) {
      const status=[400,401,403,409,415,429].includes(response.status) ? response.status : 503;
      return respond({success:false,error:status===409 ? "Refresh settings before retrying." : "Pricing request not confirmed."},status);
    }
    return respond(verifyPricingSave(await response.json(),body),200);
  } catch {
    return respond({success:false,error:"Save outcome requires verification."},503);
  }
}

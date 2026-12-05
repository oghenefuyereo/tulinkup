import { forwardAccountEmail } from "../accountEmailProxy";
export async function POST(request) {
  return forwardAccountEmail(request, "forgot-password");
}

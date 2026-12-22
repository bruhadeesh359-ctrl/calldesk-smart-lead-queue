import { clearSessionCookie } from "@/lib/auth/session";
import { jsonNoStore } from "@/lib/http/errors";
import { validateSameOriginRequest } from "@/lib/http/request-security";

export function POST(request: Request) {
  const originCheck = validateSameOriginRequest(request);
  if (!originCheck.ok) {
    return originCheck.response;
  }

  const response = jsonNoStore({ ok: true });
  clearSessionCookie(response);
  return response;
}

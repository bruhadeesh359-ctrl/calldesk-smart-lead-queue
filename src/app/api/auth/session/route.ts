import { requireSession } from "@/lib/auth/session";
import { jsonNoStore } from "@/lib/http/errors";

export function GET(request: Request) {
  const auth = requireSession(request);
  if (!auth.ok) {
    return auth.response;
  }

  return jsonNoStore({
    authenticated: true,
    expiresAt: new Date(auth.session.exp * 1000).toISOString(),
  });
}

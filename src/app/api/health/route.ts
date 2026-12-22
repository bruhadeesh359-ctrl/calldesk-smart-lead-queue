import { jsonNoStore } from "@/lib/http/errors";

export function GET() {
  return jsonNoStore({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
}

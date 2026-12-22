import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { filterRankedLeads } from "@/lib/db/dto";
import { fetchWorkspaceSnapshot } from "@/lib/db/queries";
import { getSupabaseAdminClient } from "@/lib/db/supabase";
import {
  InterestLevelSchema,
  LeadSourceSchema,
  LeadStatusSchema,
} from "@/lib/domain/schemas";
import {
  flattenZodFieldErrors,
  jsonError,
  jsonNoStore,
} from "@/lib/http/errors";

const WorkspaceQuerySchema = z.object({
  search: z.string().max(120).optional(),
  bucket: z
    .enum(["all", "actionable", "overdue", "upcoming", "due_today", "excluded"])
    .optional(),
  status: z.union([LeadStatusSchema, z.literal("all")]).optional(),
  source: z.union([LeadSourceSchema, z.literal("all")]).optional(),
  interest: z
    .union([InterestLevelSchema, z.literal("all"), z.literal("none")])
    .optional(),
});

export async function GET(request: Request) {
  const auth = requireSession(request);
  if (!auth.ok) {
    return auth.response;
  }

  const url = new URL(request.url);
  const parsedQuery = WorkspaceQuerySchema.safeParse({
    search: url.searchParams.get("search") ?? undefined,
    bucket: url.searchParams.get("bucket") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    source: url.searchParams.get("source") ?? undefined,
    interest: url.searchParams.get("interest") ?? undefined,
  });

  if (!parsedQuery.success) {
    return jsonError(400, "INVALID_QUERY", "Invalid filter parameters.", {
      fieldErrors: flattenZodFieldErrors(parsedQuery.error.issues),
    });
  }

  try {
    const client = getSupabaseAdminClient();
    const snapshot = await fetchWorkspaceSnapshot(client, new Date());

    const hasFilters =
      Boolean(parsedQuery.data.search?.trim()) ||
      (parsedQuery.data.bucket !== undefined &&
        parsedQuery.data.bucket !== "all") ||
      (parsedQuery.data.status !== undefined &&
        parsedQuery.data.status !== "all") ||
      (parsedQuery.data.source !== undefined &&
        parsedQuery.data.source !== "all") ||
      (parsedQuery.data.interest !== undefined &&
        parsedQuery.data.interest !== "all");

    if (!hasFilters) {
      return jsonNoStore(snapshot);
    }

    const allRanked = [
      ...snapshot.queue.actionable,
      ...snapshot.queue.upcoming,
      ...snapshot.queue.excluded,
    ];
    const filteredItems = filterRankedLeads(
      allRanked,
      {
        search: parsedQuery.data.search ?? "",
        bucket: parsedQuery.data.bucket ?? "all",
        status: parsedQuery.data.status ?? "all",
        source: parsedQuery.data.source ?? "all",
        interest: parsedQuery.data.interest ?? "all",
      },
      snapshot.asOfUtc,
    );

    return jsonNoStore({
      ...snapshot,
      filteredLeads: filteredItems,
    });
  } catch {
    return jsonError(
      500,
      "DATABASE_ERROR",
      "Unable to load leads from the database right now. Please retry.",
      { retryable: true },
    );
  }
}

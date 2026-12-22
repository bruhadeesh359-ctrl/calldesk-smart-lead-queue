import { redirect } from "next/navigation";
import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";
import { getSessionFromCookies } from "@/lib/auth/session";
import type { WorkspaceSnapshotDto } from "@/lib/db/dto";
import { fetchWorkspaceSnapshot } from "@/lib/db/queries";
import { getSupabaseAdminClient } from "@/lib/db/supabase";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let session = null;
  try {
    session = await getSessionFromCookies();
  } catch {
    redirect("/login");
  }

  if (!session) {
    redirect("/login");
  }

  let initialData: WorkspaceSnapshotDto | null = null;
  let initialError: string | null = null;

  try {
    initialData = await fetchWorkspaceSnapshot(
      getSupabaseAdminClient(),
      new Date(),
    );
  } catch {
    initialError =
      "Unable to load leads from Supabase right now. Please retry.";
  }

  return (
    <WorkspaceShell initialData={initialData} initialError={initialError} />
  );
}

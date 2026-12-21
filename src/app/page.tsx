import { WorkspaceShell } from "@/components/workspace/WorkspaceShell";

// Compute one preview timestamp per request on the server so SSR and client
// hydration always match without displaying a stale hardcoded build date.
export const dynamic = "force-dynamic";

export default function HomePage() {
  const initialAsOfUtc = new Date().toISOString();
  return <WorkspaceShell initialAsOfUtc={initialAsOfUtc} />;
}

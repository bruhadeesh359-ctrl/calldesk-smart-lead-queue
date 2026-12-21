import { existsSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  buildSeedDataset,
  runSeed,
  summarizeSeedDataset,
  type SeedStoreAdapter,
} from "../src/lib/db/seed-data";

function loadLocalEnvIfPresent(): void {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) {
    return;
  }
  if (typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

function readSupabaseCliConfig(): { url: string; secretKey: string } {
  const url = process.env.SUPABASE_URL?.trim() ?? "";
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() ?? "";

  const problems: string[] = [];
  if (!url) {
    problems.push("SUPABASE_URL is missing");
  } else {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        problems.push("SUPABASE_URL must use http or https protocol");
      }
    } catch {
      problems.push("SUPABASE_URL is not a valid URL");
    }
  }
  if (!secretKey) {
    problems.push("SUPABASE_SECRET_KEY is missing");
  }
  if (problems.length > 0) {
    throw new Error(`Invalid seed environment: ${problems.join("; ")}`);
  }
  return { url, secretKey };
}

async function main(): Promise<void> {
  loadLocalEnvIfPresent();

  const isDryRun = process.argv.includes("--dry-run");
  const dataset = buildSeedDataset(new Date());
  const summary = summarizeSeedDataset(dataset);

  if (isDryRun) {
    console.log("CallDesk seed dry-run validated (no database calls made):");
    console.log(JSON.stringify({ asOfUtc: dataset.asOfUtc, ...summary }, null, 2));
    return;
  }

  const { url, secretKey } = readSupabaseCliConfig();
  const supabase = createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const adapter: SeedStoreAdapter = {
    async upsertLeadsIgnoreDuplicates(rows) {
      const { error } = await supabase
        .from("leads")
        .upsert(rows, { onConflict: "seed_key", ignoreDuplicates: true });
      return { error };
    },
    async fetchLeadIdsBySeedKeys(seedKeys) {
      const { data, error } = await supabase
        .from("leads")
        .select("id, seed_key")
        .in("seed_key", seedKeys);
      return {
        data: data as Array<{ id: string; seed_key: string }> | null,
        error,
      };
    },
    async upsertCallLogsIgnoreDuplicates(rows) {
      const { error } = await supabase
        .from("call_logs")
        .upsert(rows, {
          onConflict: "client_request_id",
          ignoreDuplicates: true,
        });
      return { error };
    },
    async fetchCallLogRefsByRequestIds(requestIds) {
      const { data, error } = await supabase
        .from("call_logs")
        .select("id, lead_id, client_request_id")
        .in("client_request_id", requestIds);
      return {
        data: data as Array<{
          id: string;
          lead_id: string;
          client_request_id: string;
        }> | null,
        error,
      };
    },
    async upsertAiSuggestionsIgnoreDuplicates(rows) {
      const { error } = await supabase
        .from("ai_suggestions")
        .upsert(rows, {
          onConflict: "call_log_id,attempt_number",
          ignoreDuplicates: true,
        });
      return { error };
    },
  };

  const result = await runSeed(adapter, dataset);
  console.log("CallDesk idempotent seed completed:");
  console.log(
    JSON.stringify({ asOfUtc: dataset.asOfUtc, ...summary, ...result }, null, 2),
  );
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : "Unknown seed error";
  console.error(message);
  process.exitCode = 1;
});

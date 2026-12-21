import "server-only";
import { z } from "zod";

const ServerEnvSchema = z.object({
  APP_PIN: z.string().min(1, "APP_PIN is required"),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(8),
  SUPABASE_URL: z.string().url("SUPABASE_URL must be a valid URL"),
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(1, "SUPABASE_SERVICE_ROLE_KEY is required"),
  AI_MODE: z.enum(["gemini", "mock"]).default("gemini"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().trim().min(1).optional(),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(3000).max(25000).default(12000),
  ENABLE_AI_FAILURE_SIMULATION: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  APP_TIMEZONE: z.string().trim().min(1).default("Asia/Kolkata"),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cachedEnv: ServerEnv | null = null;

/**
 * Validates and returns server-only environment variables lazily at runtime.
 * Never throws at module import time so `next build` can succeed without secrets.
 */
export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv;
  }
  const parsed = ServerEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid server environment configuration: ${missing}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function isFailureSimulationAllowed(): boolean {
  return (
    process.env.ENABLE_AI_FAILURE_SIMULATION === "true" &&
    process.env.NODE_ENV !== "production" &&
    !process.env.VERCEL
  );
}

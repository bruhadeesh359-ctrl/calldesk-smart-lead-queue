import "server-only";
import { z } from "zod";

const SupabaseEnvSchema = z.object({
  SUPABASE_URL: z.url({ message: "SUPABASE_URL must be a valid URL" }),
  SUPABASE_SECRET_KEY: z
    .string()
    .trim()
    .min(1, "SUPABASE_SECRET_KEY is required"),
});

const AuthEnvSchema = z.object({
  APP_PIN: z.string().min(1, "APP_PIN is required"),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(8),
});

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

const AiEnvSchema = z.object({
  AI_MODE: z.enum(["gemini", "mock"]).default("gemini"),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().min(1).optional(),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(3000).max(25000).default(12000),
  ENABLE_AI_FAILURE_SIMULATION: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  APP_TIMEZONE: z.string().trim().min(1).default("Asia/Kolkata"),
});

const ServerEnvSchema = SupabaseEnvSchema.extend(AuthEnvSchema.shape).extend(
  AiEnvSchema.shape,
);

export type AiEnv = z.infer<typeof AiEnvSchema>;
export type AuthEnv = z.infer<typeof AuthEnvSchema>;
export type SupabaseEnv = z.infer<typeof SupabaseEnvSchema>;
export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cachedEnv: ServerEnv | null = null;
let cachedSupabaseEnv: SupabaseEnv | null = null;
let cachedAuthEnv: AuthEnv | null = null;
let cachedAiEnv: AiEnv | null = null;

function formatSafeEnvIssues(error: z.ZodError): string {
  // Emit ONLY variable names and generic validation messages — never raw values.
  return error.issues
    .map((issue) => {
      const key = issue.path.join(".") || "env";
      return `${key}: ${issue.message}`;
    })
    .join("; ");
}

/**
 * Validates and returns authentication-only server environment variables lazily.
 * Fails closed if APP_PIN or SESSION_SECRET is missing or too short.
 */
export function getAuthEnv(source: NodeJS.ProcessEnv = process.env): AuthEnv {
  if (source === process.env && cachedAuthEnv) {
    return cachedAuthEnv;
  }
  const parsed = AuthEnvSchema.safeParse({
    APP_PIN: source.APP_PIN,
    SESSION_SECRET: source.SESSION_SECRET,
    SESSION_TTL_HOURS: source.SESSION_TTL_HOURS,
  });
  if (!parsed.success) {
    throw new Error(
      `Invalid auth environment configuration: ${formatSafeEnvIssues(parsed.error)}`,
    );
  }
  if (source === process.env) {
    cachedAuthEnv = parsed.data;
  }
  return parsed.data;
}

/**
 * Validates and returns Supabase-only server environment variables lazily.
 * Safe for routes/modules that only need database configuration without leaking
 * or echoing secret values.
 */
export function getSupabaseEnv(
  source: NodeJS.ProcessEnv = process.env,
): SupabaseEnv {
  if (source === process.env && cachedSupabaseEnv) {
    return cachedSupabaseEnv;
  }
  const parsed = SupabaseEnvSchema.safeParse({
    SUPABASE_URL: source.SUPABASE_URL,
    SUPABASE_SECRET_KEY: source.SUPABASE_SECRET_KEY,
  });
  if (!parsed.success) {
    throw new Error(
      `Invalid Supabase environment configuration: ${formatSafeEnvIssues(parsed.error)}`,
    );
  }
  const protocol = new URL(parsed.data.SUPABASE_URL).protocol;
  if (protocol !== "https:" && protocol !== "http:") {
    throw new Error(
      "Invalid Supabase environment configuration: SUPABASE_URL must use http or https protocol",
    );
  }
  if (source === process.env) {
    cachedSupabaseEnv = parsed.data;
  }
  return parsed.data;
}

/**
 * Validates and returns AI-only server environment variables lazily.
 * Never echoes GEMINI_API_KEY or other secret values in errors.
 */
export function getAiEnv(source: NodeJS.ProcessEnv = process.env): AiEnv {
  if (source === process.env && cachedAiEnv) {
    return cachedAiEnv;
  }
  const parsed = AiEnvSchema.safeParse({
    AI_MODE: source.AI_MODE,
    GEMINI_API_KEY: source.GEMINI_API_KEY,
    GEMINI_MODEL: source.GEMINI_MODEL,
    GEMINI_TIMEOUT_MS: source.GEMINI_TIMEOUT_MS,
    ENABLE_AI_FAILURE_SIMULATION: source.ENABLE_AI_FAILURE_SIMULATION,
    APP_TIMEZONE: source.APP_TIMEZONE,
  });
  if (!parsed.success) {
    throw new Error(
      `Invalid AI environment configuration: ${formatSafeEnvIssues(parsed.error)}`,
    );
  }
  if (source === process.env) {
    cachedAiEnv = parsed.data;
  }
  return parsed.data;
}

/**
 * Validates and returns all server-only environment variables lazily at runtime.
 * Never throws at module import time so `next build` can succeed without secrets.
 */
export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv;
  }
  const parsed = ServerEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      `Invalid server environment configuration: ${formatSafeEnvIssues(parsed.error)}`,
    );
  }
  const protocol = new URL(parsed.data.SUPABASE_URL).protocol;
  if (protocol !== "https:" && protocol !== "http:") {
    throw new Error(
      "Invalid server environment configuration: SUPABASE_URL must use http or https protocol",
    );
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

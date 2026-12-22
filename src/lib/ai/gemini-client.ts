import "server-only";
import { ApiError, GoogleGenAI, type GenerateContentConfig } from "@google/genai";
import { CALLDESK_AI_SYSTEM_INSTRUCTION, buildCallAnalysisUserPrompt } from "./prompt";
import {
  AiAnalysisOutputSchema,
  AiPreviewJsonSchema,
  type AiAnalysisInput,
  type AiAnalysisOutput,
} from "./schemas";

export type AiErrorCode =
  | "AI_EMPTY_NOTES"
  | "AI_NO_CALL_HISTORY"
  | "AI_NOT_CONFIGURED"
  | "AI_AUTH_ERROR"
  | "AI_MODEL_UNAVAILABLE"
  | "AI_QUOTA_EXCEEDED"
  | "AI_PROVIDER_UNAVAILABLE"
  | "AI_TIMEOUT"
  | "AI_INVALID_OUTPUT";

export class AiServiceError extends Error {
  readonly code: AiErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;

  constructor(
    code: AiErrorCode,
    httpStatus: number,
    message: string,
    retryable = false,
  ) {
    super(message);
    this.name = "AiServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config?: GenerateContentConfig;
    }): Promise<{ text?: string }>;
  };
}

let cachedClient: { apiKey: string; client: GoogleGenAI } | null = null;

export function getGeminiClient(apiKey: string): GoogleGenAI {
  if (cachedClient && cachedClient.apiKey === apiKey) {
    return cachedClient.client;
  }
  const client = new GoogleGenAI({ apiKey });
  cachedClient = { apiKey, client };
  return client;
}

function readStatusCode(error: unknown): number | null {
  if (error instanceof ApiError && typeof error.status === "number") {
    return error.status;
  }
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number"
  ) {
    return (error as { status: number }).status;
  }
  return null;
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof Error) {
    const name = error.name.toLowerCase();
    const message = error.message.toLowerCase();
    if (
      name.includes("abort") ||
      name.includes("timeout") ||
      message.includes("aborted") ||
      message.includes("timed out")
    ) {
      return true;
    }
  }
  return false;
}

export function mapProviderErrorToAiError(error: unknown): AiServiceError {
  if (error instanceof AiServiceError) {
    return error;
  }

  if (isTimeoutError(error)) {
    return new AiServiceError(
      "AI_TIMEOUT",
      504,
      "Gemini request timed out. Your saved call notes are safe — please retry.",
      true,
    );
  }

  const status = readStatusCode(error);
  if (status === 429) {
    return new AiServiceError(
      "AI_QUOTA_EXCEEDED",
      429,
      "Gemini API quota has been exceeded. Your saved call notes are safe — wait before retrying.",
      false,
    );
  }
  if (status === 401 || status === 403) {
    return new AiServiceError(
      "AI_AUTH_ERROR",
      502,
      "Gemini API authentication failed. Check server API key configuration.",
      false,
    );
  }
  if (status === 404) {
    return new AiServiceError(
      "AI_MODEL_UNAVAILABLE",
      502,
      "Configured Gemini model is unavailable or unsupported for this project.",
      false,
    );
  }
  if (status === 400) {
    return new AiServiceError(
      "AI_MODEL_UNAVAILABLE",
      502,
      "Gemini rejected the request configuration or model parameters.",
      false,
    );
  }
  if (status !== null && status >= 500) {
    return new AiServiceError(
      "AI_PROVIDER_UNAVAILABLE",
      503,
      "Gemini is temporarily unavailable. Your saved call notes are safe — please retry.",
      true,
    );
  }

  return new AiServiceError(
    "AI_PROVIDER_UNAVAILABLE",
    503,
    "Unable to reach Gemini right now. Your saved call notes are safe — please retry.",
    true,
  );
}

/**
 * Safe operational metadata logger.
 * Never logs API keys, borrower notes, phone numbers, or session tokens.
 */
export function logAiOperation(metadata: {
  sourceMode: "gemini" | "mock";
  modelName: string | null;
  status: "succeeded" | "failed";
  category: string;
  validationPassed: boolean;
  latencyMs: number;
  downgradedFieldsCount: number;
}): void {
  const payload = JSON.stringify({
    event: "calldesk_ai_preview",
    ...metadata,
  });
  if (metadata.status === "succeeded") {
    console.info(payload);
  } else {
    console.warn(payload);
  }
}

export async function invokeGeminiStructuredAnalysis(params: {
  client: GeminiClientLike;
  model: string;
  timeoutMs: number;
  input: AiAnalysisInput;
}): Promise<AiAnalysisOutput> {
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => {
    controller.abort(new Error("Gemini request timed out"));
  }, params.timeoutMs);

  let rawText: string | undefined;
  try {
    const response = await params.client.models.generateContent({
      model: params.model,
      contents: buildCallAnalysisUserPrompt(params.input),
      config: {
        systemInstruction: CALLDESK_AI_SYSTEM_INSTRUCTION,
        temperature: 0.1,
        maxOutputTokens: 1024,
        responseMimeType: "application/json",
        responseJsonSchema: AiPreviewJsonSchema,
        abortSignal: controller.signal,
        httpOptions: {
          timeout: params.timeoutMs,
          // Bounded retry for transient 5xx ONLY — explicitly excludes 429 quota failures.
          retryOptions: {
            attempts: 2,
            initialDelay: 0.5,
            maxDelay: 2,
            httpStatusCodes: [500, 502, 503, 504],
          },
        },
      },
    });
    rawText = response.text;
  } catch (error) {
    throw mapProviderErrorToAiError(error);
  } finally {
    clearTimeout(timeoutHandle);
  }

  if (!rawText || rawText.trim().length === 0) {
    throw new AiServiceError(
      "AI_INVALID_OUTPUT",
      502,
      "Gemini returned an empty response. Your saved call notes are safe — please retry.",
      true,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new AiServiceError(
      "AI_INVALID_OUTPUT",
      502,
      "Gemini returned invalid JSON. Your saved call notes are safe — please retry.",
      true,
    );
  }

  const validated = AiAnalysisOutputSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new AiServiceError(
      "AI_INVALID_OUTPUT",
      502,
      "Gemini returned an invalid structured response. Your saved call notes are safe — please retry.",
      true,
    );
  }

  return validated.data;
}

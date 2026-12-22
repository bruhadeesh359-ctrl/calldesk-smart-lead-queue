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
  | "AI_BLOCKED"
  | "AI_TRUNCATED"
  | "AI_EMPTY_RESPONSE"
  | "AI_INVALID_OUTPUT";

/**
 * Strictly non-sensitive operational diagnostics extracted from a Gemini response.
 * Never includes generated text, thought text, borrower notes, or prompts.
 */
export interface GeminiResponseDiagnostics {
  modelVersion: string | null;
  candidateCount: number;
  finishReason: string | null;
  promptBlockReason: string | null;
  contentPartCount: number;
  textPartCount: number;
  thoughtPartCount: number;
  hasUsableText: boolean;
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  thoughtsTokenCount: number | null;
  totalTokenCount: number | null;
}

export class AiServiceError extends Error {
  readonly code: AiErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly diagnostics?: GeminiResponseDiagnostics;

  constructor(
    code: AiErrorCode,
    httpStatus: number,
    message: string,
    retryable = false,
    diagnostics?: GeminiResponseDiagnostics,
  ) {
    super(message);
    this.name = "AiServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
    this.diagnostics = diagnostics;
  }
}

export interface GeminiResponsePartLike {
  text?: string;
  thought?: boolean;
}

export interface GeminiCandidateLike {
  content?: {
    parts?: GeminiResponsePartLike[];
  };
  finishReason?: string;
}

export interface GeminiResponseLike {
  text?: string;
  candidates?: GeminiCandidateLike[];
  promptFeedback?: {
    blockReason?: string;
  };
  modelVersion?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config?: GenerateContentConfig;
    }): Promise<GeminiResponseLike>;
  };
}

const BLOCKED_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "IMAGE_RECITATION",
]);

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

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Inspects the official `@google/genai` response structure without logging or
 * leaking any generated content or thought text.
 *
 * Extracts usable non-thought text from `candidates[0].content.parts` first
 * (matching SDK `get text()` semantics while keeping full part counts), falling
 * back to `response.text` only when `candidates[0].content.parts` is absent.
 */
export function inspectGeminiResponse(response: GeminiResponseLike): {
  extractedText: string | null;
  diagnostics: GeminiResponseDiagnostics;
} {
  const candidates = Array.isArray(response.candidates) ? response.candidates : [];
  const firstCandidate = candidates[0];
  const parts = Array.isArray(firstCandidate?.content?.parts)
    ? firstCandidate.content.parts
    : null;

  let textPartCount = 0;
  let thoughtPartCount = 0;
  let partsText = "";

  if (parts !== null) {
    for (const part of parts) {
      if (part && typeof part === "object") {
        if (part.thought === true) {
          thoughtPartCount += 1;
          continue;
        }
        if (typeof part.text === "string") {
          textPartCount += 1;
          partsText += part.text;
        }
      }
    }
  }

  let rawText: string | undefined;
  if (parts !== null) {
    rawText = textPartCount > 0 ? partsText : undefined;
  } else if (typeof response.text === "string") {
    rawText = response.text;
    textPartCount = response.text.length > 0 ? 1 : 0;
  }

  const trimmed = typeof rawText === "string" ? rawText.trim() : "";
  const hasUsableText = trimmed.length > 0;
  const finishReason =
    typeof firstCandidate?.finishReason === "string" &&
    firstCandidate.finishReason.length > 0
      ? firstCandidate.finishReason
      : null;
  const promptBlockReason =
    typeof response.promptFeedback?.blockReason === "string" &&
    response.promptFeedback.blockReason.length > 0 &&
    response.promptFeedback.blockReason !== "BLOCKED_REASON_UNSPECIFIED"
      ? response.promptFeedback.blockReason
      : null;
  const usage = response.usageMetadata;

  return {
    extractedText: hasUsableText ? trimmed : null,
    diagnostics: {
      modelVersion:
        typeof response.modelVersion === "string" &&
        response.modelVersion.length > 0
          ? response.modelVersion
          : null,
      candidateCount: candidates.length,
      finishReason,
      promptBlockReason,
      contentPartCount: parts?.length ?? 0,
      textPartCount,
      thoughtPartCount,
      hasUsableText,
      promptTokenCount: finiteNumberOrNull(usage?.promptTokenCount),
      candidatesTokenCount: finiteNumberOrNull(usage?.candidatesTokenCount),
      thoughtsTokenCount: finiteNumberOrNull(usage?.thoughtsTokenCount),
      totalTokenCount: finiteNumberOrNull(usage?.totalTokenCount),
    },
  };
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
 * Never logs API keys, borrower notes, generated content, thoughts, phone numbers,
 * or session tokens.
 */
export function logAiOperation(metadata: {
  sourceMode: "gemini" | "mock";
  modelName: string | null;
  status: "succeeded" | "failed";
  category: string;
  validationPassed: boolean;
  latencyMs: number;
  downgradedFieldsCount: number;
  diagnostics?: GeminiResponseDiagnostics;
}): void {
  const payload = JSON.stringify({
    event: "calldesk_ai_preview",
    sourceMode: metadata.sourceMode,
    modelName: metadata.modelName,
    status: metadata.status,
    category: metadata.category,
    validationPassed: metadata.validationPassed,
    latencyMs: metadata.latencyMs,
    downgradedFieldsCount: metadata.downgradedFieldsCount,
    ...(metadata.diagnostics
      ? {
          modelVersion: metadata.diagnostics.modelVersion,
          candidateCount: metadata.diagnostics.candidateCount,
          finishReason: metadata.diagnostics.finishReason,
          promptBlockReason: metadata.diagnostics.promptBlockReason,
          contentPartCount: metadata.diagnostics.contentPartCount,
          textPartCount: metadata.diagnostics.textPartCount,
          thoughtPartCount: metadata.diagnostics.thoughtPartCount,
          hasUsableText: metadata.diagnostics.hasUsableText,
          promptTokenCount: metadata.diagnostics.promptTokenCount,
          candidatesTokenCount: metadata.diagnostics.candidatesTokenCount,
          thoughtsTokenCount: metadata.diagnostics.thoughtsTokenCount,
          totalTokenCount: metadata.diagnostics.totalTokenCount,
        }
      : {}),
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
}): Promise<{ output: AiAnalysisOutput; diagnostics: GeminiResponseDiagnostics }> {
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => {
    controller.abort(new Error("Gemini request timed out"));
  }, params.timeoutMs);

  let response: GeminiResponseLike;
  try {
    response = await params.client.models.generateContent({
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
  } catch (error) {
    throw mapProviderErrorToAiError(error);
  } finally {
    clearTimeout(timeoutHandle);
  }

  const { extractedText, diagnostics } = inspectGeminiResponse(response);

  // Inspect block/finish reasons BEFORE treating missing or partial text as generic empty/invalid JSON.
  if (diagnostics.promptBlockReason !== null) {
    throw new AiServiceError(
      "AI_BLOCKED",
      422,
      "No usable AI suggestion was generated because this request was blocked by safety filters. Your saved call notes are safe.",
      false,
      diagnostics,
    );
  }

  if (
    diagnostics.finishReason !== null &&
    BLOCKED_FINISH_REASONS.has(diagnostics.finishReason)
  ) {
    throw new AiServiceError(
      "AI_BLOCKED",
      422,
      "No usable AI suggestion was generated because the response was blocked by safety filters. Your saved call notes are safe.",
      false,
      diagnostics,
    );
  }

  if (diagnostics.finishReason === "MAX_TOKENS" && extractedText === null) {
    throw new AiServiceError(
      "AI_TRUNCATED",
      502,
      "No usable AI suggestion was generated because the model reached its output limit before returning text. Your saved call notes are safe — please retry.",
      true,
      diagnostics,
    );
  }

  if (extractedText === null) {
    throw new AiServiceError(
      "AI_EMPTY_RESPONSE",
      502,
      "No usable AI suggestion was generated by Gemini. Your saved call notes are safe — please retry.",
      true,
      diagnostics,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(extractedText);
  } catch {
    if (diagnostics.finishReason === "MAX_TOKENS") {
      throw new AiServiceError(
        "AI_TRUNCATED",
        502,
        "No usable AI suggestion was generated because the output was cut off before completion. Your saved call notes are safe — please retry.",
        true,
        diagnostics,
      );
    }
    throw new AiServiceError(
      "AI_INVALID_OUTPUT",
      502,
      "No usable AI suggestion was generated because Gemini returned invalid JSON. Your saved call notes are safe — please retry.",
      true,
      diagnostics,
    );
  }

  const validated = AiAnalysisOutputSchema.safeParse(parsedJson);
  if (!validated.success) {
    if (diagnostics.finishReason === "MAX_TOKENS") {
      throw new AiServiceError(
        "AI_TRUNCATED",
        502,
        "No usable AI suggestion was generated because the output was cut off before completion. Your saved call notes are safe — please retry.",
        true,
        diagnostics,
      );
    }
    throw new AiServiceError(
      "AI_INVALID_OUTPUT",
      502,
      "No usable AI suggestion was generated because Gemini returned an unexpected format. Your saved call notes are safe — please retry.",
      true,
      diagnostics,
    );
  }

  return { output: validated.data, diagnostics };
}

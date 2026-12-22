import "server-only";
import { formatCallOutcome } from "@/lib/domain/format";
import { DEFAULT_GEMINI_MODEL, getAiEnv, type AiEnv } from "@/lib/env";
import {
  AiServiceError,
  getGeminiClient,
  invokeGeminiStructuredAnalysis,
  logAiOperation,
  type GeminiClientLike,
} from "./gemini-client";
import { verifyAndNormalizeAiOutput } from "./grounding";
import {
  AiAnalysisInputSchema,
  AiAnalysisOutputSchema,
  CALLDESK_AI_PROMPT_VERSION,
  type AiAnalysisInput,
  type AiAnalysisOutput,
  type AiPreviewResponseDto,
} from "./schemas";

function buildHonestMockSuggestion(input: AiAnalysisInput): AiAnalysisOutput {
  const collapsed = input.notes.replace(/\s+/g, " ").trim();
  const excerpt =
    collapsed.length > 90 ? `${collapsed.slice(0, 87).trimEnd()}...` : collapsed;
  const summaryCandidate = `[Mock] ${formatCallOutcome(input.outcome)}: ${excerpt}`;
  const summary =
    summaryCandidate.length > 160
      ? `${summaryCandidate.slice(0, 157).trimEnd()}...`
      : summaryCandidate;

  return AiAnalysisOutputSchema.parse({
    summary,
    interestLevel: "insufficient_evidence",
    interestEvidence: null,
    suggestedNextAction:
      "Review call notes manually and decide the next step (mock AI mode active).",
    suggestedFollowUpAt: null,
    followUpEvidence: null,
    reasoning:
      "Explicit AI_MODE=mock is active; no Gemini model analyzed these notes and no facts or dates were inferred.",
  });
}

export interface GeneratePreviewDeps {
  env?: AiEnv;
  client?: GeminiClientLike;
  nowMs?: () => number;
}

/**
 * Generates a grounded, non-persisted call-note analysis preview.
 * - Never falls back to mock output when `AI_MODE=gemini` fails.
 * - Never updates lead status or schedules callbacks.
 */
export async function generateCallSuggestionPreview(
  meta: { leadId: string; callLogId: string },
  rawInput: AiAnalysisInput,
  deps: GeneratePreviewDeps = {},
): Promise<AiPreviewResponseDto> {
  const clock = deps.nowMs ?? (() => Date.now());
  const startedAt = clock();

  const parsedInput = AiAnalysisInputSchema.safeParse(rawInput);
  if (!parsedInput.success) {
    throw new AiServiceError(
      "AI_INVALID_OUTPUT",
      400,
      "Invalid call context supplied for AI analysis.",
      false,
    );
  }

  const input = parsedInput.data;
  if (input.notes.trim().length === 0) {
    throw new AiServiceError(
      "AI_EMPTY_NOTES",
      400,
      "AI analysis is unavailable when call notes are empty.",
      false,
    );
  }

  let env: AiEnv;
  try {
    env = deps.env ?? getAiEnv();
  } catch {
    throw new AiServiceError(
      "AI_NOT_CONFIGURED",
      503,
      "AI environment configuration is invalid or incomplete.",
      false,
    );
  }

  if (env.AI_MODE === "mock") {
    const rawMock = buildHonestMockSuggestion(input);
    const verified = verifyAndNormalizeAiOutput(rawMock, input);
    const latencyMs = Math.max(0, Math.round(clock() - startedAt));

    logAiOperation({
      sourceMode: "mock",
      modelName: null,
      status: "succeeded",
      category: "mock_preview",
      validationPassed: true,
      latencyMs,
      downgradedFieldsCount: verified.grounding.downgradedFields.length,
    });

    return {
      leadId: meta.leadId,
      callLogId: meta.callLogId,
      sourceMode: "mock",
      modelName: null,
      promptVersion: CALLDESK_AI_PROMPT_VERSION,
      latencyMs,
      persisted: false,
      suggestion: verified.suggestion,
      grounding: verified.grounding,
    };
  }

  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    logAiOperation({
      sourceMode: "gemini",
      modelName: env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL,
      status: "failed",
      category: "AI_NOT_CONFIGURED",
      validationPassed: false,
      latencyMs: Math.max(0, Math.round(clock() - startedAt)),
      downgradedFieldsCount: 0,
    });
    throw new AiServiceError(
      "AI_NOT_CONFIGURED",
      503,
      "GEMINI_API_KEY is not configured on the server.",
      false,
    );
  }

  const model = env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
  const client = deps.client ?? getGeminiClient(apiKey);

  try {
    const { output: rawOutput, diagnostics } =
      await invokeGeminiStructuredAnalysis({
        client,
        model,
        timeoutMs: env.GEMINI_TIMEOUT_MS,
        input,
      });
    const verified = verifyAndNormalizeAiOutput(rawOutput, input);
    const latencyMs = Math.max(0, Math.round(clock() - startedAt));

    logAiOperation({
      sourceMode: "gemini",
      modelName: model,
      status: "succeeded",
      category: "ok",
      validationPassed: true,
      latencyMs,
      downgradedFieldsCount: verified.grounding.downgradedFields.length,
      diagnostics,
    });

    return {
      leadId: meta.leadId,
      callLogId: meta.callLogId,
      sourceMode: "gemini",
      modelName: model,
      promptVersion: CALLDESK_AI_PROMPT_VERSION,
      latencyMs,
      persisted: false,
      suggestion: verified.suggestion,
      grounding: verified.grounding,
    };
  } catch (error) {
    const mapped =
      error instanceof AiServiceError
        ? error
        : new AiServiceError(
            "AI_PROVIDER_UNAVAILABLE",
            503,
            "Unable to generate AI suggestion right now.",
            true,
          );

    const validationFailed =
      mapped.code === "AI_INVALID_OUTPUT" ||
      mapped.code === "AI_EMPTY_RESPONSE" ||
      mapped.code === "AI_TRUNCATED" ||
      mapped.code === "AI_BLOCKED";

    logAiOperation({
      sourceMode: "gemini",
      modelName: model,
      status: "failed",
      category: mapped.code,
      validationPassed: !validationFailed,
      latencyMs: Math.max(0, Math.round(clock() - startedAt)),
      downgradedFieldsCount: 0,
      diagnostics: mapped.diagnostics,
    });

    throw mapped;
  }
}

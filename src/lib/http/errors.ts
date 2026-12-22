import { NextResponse } from "next/server";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string>;
    retryable?: boolean;
  };
}

export function jsonNoStore<T>(
  body: T,
  status = 200,
  headers?: Record<string, string>,
): NextResponse<T> {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  options?: {
    fieldErrors?: Record<string, string>;
    retryable?: boolean;
    headers?: Record<string, string>;
  },
): NextResponse<ApiErrorBody> {
  const payload: ApiErrorBody = {
    error: {
      code,
      message,
      ...(options?.fieldErrors ? { fieldErrors: options.fieldErrors } : {}),
      ...(options?.retryable !== undefined
        ? { retryable: options.retryable }
        : {}),
    },
  };
  return jsonNoStore(payload, status, options?.headers);
}

export function flattenZodFieldErrors(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path.join(".") || "_root";
    if (!fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  return fieldErrors;
}

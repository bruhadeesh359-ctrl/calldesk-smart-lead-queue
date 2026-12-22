"use client";

import { AlertCircle, Eye, EyeOff, Lock, PhoneCall } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface LoginCardProps {
  configError?: boolean;
}

export function LoginCard({ configError = false }: LoginCardProps) {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(
    configError
      ? "Workspace authentication is not configured on this server. Contact the administrator."
      : null,
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (configError || isSubmitting) return;

    const submittedPin = pin;
    if (submittedPin.length === 0) {
      setError("Enter your workspace PIN to continue.");
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: submittedPin }),
      });

      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        const message =
          body &&
          typeof body === "object" &&
          "error" in body &&
          typeof (body as { error?: { message?: unknown } }).error?.message ===
            "string"
            ? (body as { error: { message: string } }).error.message
            : "Unable to sign in right now. Please try again.";
        setError(message);
        setIsSubmitting(false);
        return;
      }

      setPin("");
      router.replace("/");
      router.refresh();
    } catch {
      setError("Network error while signing in. Please try again.");
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[380px] rounded-2xl border border-border bg-surface p-7 shadow-card">
        <div className="flex items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy text-surface"
          >
            <PhoneCall className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-navy">
              CallDesk
            </h1>
            <p className="text-xs font-medium text-ink-secondary">
              Smart Lead Queue · Finequs
            </p>
          </div>
        </div>

        <div className="mt-6 border-t border-border pt-5">
          <h2 className="text-sm font-semibold text-navy">
            Sign in with workspace PIN
          </h2>
          <p className="mt-1 text-xs leading-5 text-ink-secondary">
            Protected telecaller workspace. Sessions expire automatically after
            your shift window.
          </p>

          <form
            onSubmit={handleSubmit}
            className="mt-4 space-y-4"
            noValidate
          >
            <div>
              <label
                htmlFor="workspace-pin"
                className="flex items-center gap-1.5 text-xs font-medium text-navy"
              >
                <Lock className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                <span>Workspace PIN</span>
              </label>
              <div className="relative mt-1.5">
                <input
                  id="workspace-pin"
                  name="pin"
                  type={showPin ? "text" : "password"}
                  autoComplete="current-password"
                  autoFocus
                  disabled={configError || isSubmitting}
                  value={pin}
                  onChange={(event) => {
                    setPin(event.target.value);
                    if (error && !configError) setError(null);
                  }}
                  placeholder="Enter shared workspace PIN"
                  className="h-10 w-full rounded-lg border border-border bg-surface pr-10 pl-3 text-sm text-navy placeholder:text-ink-muted transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-muted"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((prev) => !prev)}
                  disabled={configError || isSubmitting}
                  aria-label={showPin ? "Hide PIN" : "Show PIN"}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-ink-muted transition-colors hover:bg-surface-muted hover:text-navy focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:opacity-50"
                >
                  {showPin ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {error ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-overdue-border bg-overdue-bg px-3 py-2.5 text-xs leading-4 text-overdue-fg"
              >
                <AlertCircle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
            ) : null}

            <button
              type="submit"
              disabled={configError || isSubmitting}
              className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-surface transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Verifying PIN..." : "Unlock Workspace"}
            </button>
          </form>
        </div>
      </div>

      <p className="mt-5 text-center text-[11px] text-ink-muted">
        Server-verified HTTP-only session · No registration required
      </p>
    </main>
  );
}

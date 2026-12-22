"use client";

import { Clock, LogOut, PhoneCall, RefreshCw } from "lucide-react";
import { TABULAR_NUMS_CLASS } from "@/lib/domain/format";
import { formatUtcToIstDateTime } from "@/lib/domain/time";
import { cn } from "@/lib/utils";

interface WorkspaceHeaderProps {
  asOfUtc: string | null;
  isRefreshing: boolean;
  isSigningOut: boolean;
  onRefresh: () => void;
  onSignOutClick: () => void;
}

const IST_WEEKDAY_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
});

export function WorkspaceHeader({
  asOfUtc,
  isRefreshing,
  isSigningOut,
  onRefresh,
  onSignOutClick,
}: WorkspaceHeaderProps) {
  const snapshotLabel = asOfUtc
    ? `${IST_WEEKDAY_FORMATTER.format(new Date(asOfUtc))}, ${formatUtcToIstDateTime(asOfUtc)}`
    : null;

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-navy text-surface"
          >
            <PhoneCall className="h-4 w-4" strokeWidth={2} />
          </div>
          <div className="flex min-w-0 items-baseline gap-2.5">
            <span className="truncate text-[15px] font-semibold tracking-tight text-navy">
              CallDesk
            </span>
            <span
              aria-hidden="true"
              className="hidden h-3.5 w-px self-center bg-border-strong sm:block"
            />
            <span className="hidden truncate text-[13px] font-medium text-ink-secondary sm:block">
              Smart Lead Queue
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {snapshotLabel ? (
            <div
              className={cn(
                "hidden items-center gap-1.5 text-xs text-ink-secondary lg:flex",
                TABULAR_NUMS_CLASS,
              )}
              title="Last synchronized queue timestamp (IST)"
            >
              <Clock className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              <span>Updated · {snapshotLabel}</span>
            </div>
          ) : null}

          <span className="inline-flex items-center gap-1.5 rounded-full border border-interested-border/80 bg-interested-bg px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-interested-fg">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-interested-fg"
            />
            Live · Supabase
          </span>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label="Refresh workspace leads"
            title="Fetch latest leads and queue order from Supabase"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-surface-muted hover:text-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={onSignOutClick}
            disabled={isSigningOut}
            aria-label="Sign out of CallDesk"
            title="End current session and return to PIN login"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-muted hover:text-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">
              {isSigningOut ? "Signing out..." : "Sign out"}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}

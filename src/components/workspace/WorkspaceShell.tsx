"use client";

import { AlertCircle, CheckCircle2, Info, RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import type { SaveAiReviewResponseDto } from "@/lib/ai/schemas";
import {
  filterRankedLeads,
  type LeadDetailDto,
  type LogCallResponseDto,
  type WorkspaceSnapshotDto,
} from "@/lib/db/dto";
import type { RankedLead } from "@/lib/domain/schemas";
import { LeadDrawer } from "@/components/drawer/LeadDrawer";
import {
  DailyOverviewStrip,
  type OverviewFilterKey,
} from "./DailyOverviewStrip";
import { LeadTable } from "./LeadTable";
import {
  LeadTableToolbar,
  type LeadFilterState,
} from "./LeadTableToolbar";
import { NextCallQueue } from "./NextCallQueue";
import { WorkspaceHeader } from "./WorkspaceHeader";

const DEFAULT_FILTERS: LeadFilterState = {
  search: "",
  bucket: "all",
  status: "all",
  source: "all",
  interest: "all",
};

interface WorkspaceShellProps {
  initialData: WorkspaceSnapshotDto | null;
  initialError: string | null;
}

interface NoticeState {
  tone: "info" | "success" | "error";
  message: string;
}

function readApiErrorMessage(body: unknown, fallback: string): string {
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    typeof (body as { error?: { message?: unknown } }).error?.message ===
      "string"
  ) {
    return (body as { error: { message: string } }).error.message;
  }
  return fallback;
}

export function WorkspaceShell({
  initialData,
  initialError,
}: WorkspaceShellProps) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshotDto | null>(
    initialData,
  );
  const [workspaceError, setWorkspaceError] = useState<string | null>(
    initialError,
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const [filters, setFilters] = useState<LeadFilterState>(DEFAULT_FILTERS);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [detailState, setDetailState] = useState<{
    leadId: string | null;
    data: LeadDetailDto | null;
    isLoading: boolean;
    error: string | null;
  }>({
    leadId: null,
    data: null,
    isLoading: false,
    error: null,
  });
  const [isUpdatingOptOut, setIsUpdatingOptOut] = useState(false);
  const [optOutError, setOptOutError] = useState<string | null>(null);

  const detailRequestSeqRef = useRef(0);

  const redirectToLogin = useCallback(() => {
    router.replace("/login");
    router.refresh();
  }, [router]);

  const fetchWorkspace = useCallback(
    async (options?: { showSuccessNotice?: boolean }) => {
      setIsRefreshing(true);
      try {
        const response = await fetch("/api/workspace", {
          method: "GET",
          cache: "no-store",
        });

        if (response.status === 401) {
          redirectToLogin();
          return false;
        }

        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }

        if (!response.ok) {
          const message = readApiErrorMessage(
            body,
            "Unable to refresh leads from Supabase right now. Please retry.",
          );
          setWorkspaceError(message);
          setNotice({ tone: "error", message });
          return false;
        }

        setSnapshot(body as WorkspaceSnapshotDto);
        setWorkspaceError(null);
        if (options?.showSuccessNotice) {
          setNotice({
            tone: "info",
            message: "Queue and lead metrics refreshed from Supabase.",
          });
        }
        return true;
      } catch {
        const message =
          "Network error while refreshing workspace. Please retry.";
        setWorkspaceError(snapshot ? null : message);
        setNotice({ tone: "error", message });
        return false;
      } finally {
        setIsRefreshing(false);
      }
    },
    [redirectToLogin, snapshot],
  );

  const fetchLeadDetail = useCallback(
    async (leadId: string) => {
      const requestId = ++detailRequestSeqRef.current;
      setOptOutError(null);
      setDetailState((prev) => ({
        leadId,
        data: prev.leadId === leadId ? prev.data : null,
        isLoading: true,
        error: null,
      }));

      try {
        const response = await fetch(
          `/api/leads/${encodeURIComponent(leadId)}`,
          {
            method: "GET",
            cache: "no-store",
          },
        );

        if (requestId !== detailRequestSeqRef.current) return;

        if (response.status === 401) {
          redirectToLogin();
          return;
        }

        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }

        if (!response.ok) {
          setDetailState({
            leadId,
            data: null,
            isLoading: false,
            error: readApiErrorMessage(
              body,
              "Unable to load lead history right now. Please retry.",
            ),
          });
          return;
        }

        setDetailState({
          leadId,
          data: body as LeadDetailDto,
          isLoading: false,
          error: null,
        });
      } catch {
        if (requestId !== detailRequestSeqRef.current) return;
        setDetailState({
          leadId,
          data: null,
          isLoading: false,
          error: "Network error while loading lead history. Please retry.",
        });
      }
    },
    [redirectToLogin],
  );

  const allRanked = useMemo<RankedLead[]>(() => {
    if (!snapshot) return [];
    return [
      ...snapshot.queue.actionable,
      ...snapshot.queue.upcoming,
      ...snapshot.queue.excluded,
    ];
  }, [snapshot]);

  const rankedById = useMemo(() => {
    const map = new Map<string, RankedLead>();
    for (const item of allRanked) {
      map.set(item.lead.id, item);
    }
    return map;
  }, [allRanked]);

  const filteredItems = useMemo(() => {
    if (!snapshot) return [];
    return filterRankedLeads(allRanked, filters, snapshot.asOfUtc);
  }, [allRanked, filters, snapshot]);

  const hasActiveFilters =
    filters.search.trim().length > 0 ||
    filters.bucket !== "all" ||
    filters.status !== "all" ||
    filters.source !== "all" ||
    filters.interest !== "all";

  const activeMetricFilter: OverviewFilterKey | null =
    filters.bucket === "overdue"
      ? "overdue"
      : filters.bucket === "due_today"
        ? "due_today"
        : filters.bucket === "actionable"
          ? "actionable"
          : filters.bucket === "excluded"
            ? "excluded"
            : null;

  const selectedRankedLead = useMemo(() => {
    if (!selectedLeadId) return null;
    if (
      detailState.leadId === selectedLeadId &&
      detailState.data?.rankedLead
    ) {
      return detailState.data.rankedLead;
    }
    return rankedById.get(selectedLeadId) ?? null;
  }, [selectedLeadId, detailState, rankedById]);

  const activeDetail =
    selectedLeadId && detailState.leadId === selectedLeadId
      ? detailState
      : null;

  const handleCloseDrawer = useCallback(() => {
    detailRequestSeqRef.current += 1;
    setSelectedLeadId(null);
    setOptOutError(null);
  }, []);

  function handleSelectLead(leadId: string) {
    setSelectedLeadId(leadId);
    void fetchLeadDetail(leadId);
  }

  function handleSelectMetricFilter(key: OverviewFilterKey) {
    setFilters((prev) => ({
      ...prev,
      bucket: prev.bucket === key ? "all" : key,
    }));
  }

  function handleFilterChange(patch: Partial<LeadFilterState>) {
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  function handleResetFilters() {
    setFilters(DEFAULT_FILTERS);
  }

  async function handleRefresh() {
    const ok = await fetchWorkspace({ showSuccessNotice: true });
    if (ok && selectedLeadId) {
      void fetchLeadDetail(selectedLeadId);
    }
  }

  async function handleSignOut() {
    setIsSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      redirectToLogin();
    }
  }

  async function handleToggleOptOut(leadId: string, nextOptOut: boolean) {
    setIsUpdatingOptOut(true);
    setOptOutError(null);
    try {
      const response = await fetch(`/api/leads/${encodeURIComponent(leadId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isOptedOut: nextOptOut,
          optOutReason: nextOptOut ? "Opted out by telecaller" : null,
        }),
      });

      if (response.status === 401) {
        redirectToLogin();
        return;
      }

      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        setOptOutError(
          readApiErrorMessage(
            body,
            "Unable to update contact preference right now. Please retry.",
          ),
        );
        return;
      }

      await Promise.all([fetchWorkspace(), fetchLeadDetail(leadId)]);
      setNotice({
        tone: "success",
        message: nextOptOut
          ? "Lead marked opted out and removed from contact recommendations."
          : "Lead contact permission restored.",
      });
    } catch {
      setOptOutError(
        "Network error while updating contact preference. Please retry.",
      );
    } finally {
      setIsUpdatingOptOut(false);
    }
  }

  async function handleCallSaved(leadId: string, saved: LogCallResponseDto) {
    await Promise.all([fetchWorkspace(), fetchLeadDetail(leadId)]);
    setNotice({
      tone: "success",
      message: saved.idempotentReplay
        ? "Call was already saved earlier — no duplicate entry created."
        : "Call saved to Supabase. Queue order and history updated.",
    });
  }

  async function handleAiSuggestionSaved(
    leadId: string,
    saved: SaveAiReviewResponseDto,
  ) {
    await fetchLeadDetail(leadId);
    setNotice({
      tone: "success",
      message: saved.idempotentReplay
        ? "AI review was already saved earlier — no duplicate entry created."
        : saved.suggestion.reviewStatus === "dismissed"
          ? "AI suggestion dismissed and recorded in Supabase."
          : saved.suggestion.wasEdited
            ? "Edited AI suggestion approved and saved to Supabase."
            : "AI suggestion approved and saved to Supabase.",
    });
  }

  const noticeClass =
    notice?.tone === "error"
      ? "border-overdue-border bg-overdue-bg text-overdue-fg"
      : notice?.tone === "success"
        ? "border-interested-border bg-interested-bg text-interested-fg"
        : "border-accent-border bg-accent-soft text-accent";

  return (
    <div className="min-h-screen bg-canvas">
      <WorkspaceHeader
        asOfUtc={snapshot?.asOfUtc ?? null}
        isRefreshing={isRefreshing}
        isSigningOut={isSigningOut}
        onRefresh={() => void handleRefresh()}
        onSignOutClick={() => void handleSignOut()}
      />

      <main className="mx-auto max-w-[1440px] space-y-4 px-4 py-4 sm:px-5 min-[1360px]:px-6 sm:py-5">
        {notice ? (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs ${noticeClass}`}
          >
            <span className="flex items-center gap-2">
              {notice.tone === "error" ? (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : notice.tone === "success" ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              {notice.message}
            </span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss message"
              className="rounded p-0.5 hover:bg-black/5"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {!snapshot ? (
          <section
            aria-label="Database error"
            className="mx-auto mt-6 max-w-lg rounded-xl border border-overdue-border bg-surface p-8 text-center shadow-card"
          >
            <AlertCircle
              className="mx-auto h-8 w-8 text-overdue-fg"
              aria-hidden="true"
            />
            <h1 className="mt-3 text-base font-semibold text-navy">
              Unable to load workspace leads
            </h1>
            <p className="mt-1.5 text-xs leading-5 text-ink-secondary">
              {workspaceError ??
                "The database could not be reached. No static preview data is shown."}
            </p>
            <button
              type="button"
              onClick={() => void fetchWorkspace()}
              disabled={isRefreshing}
              className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-surface transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isRefreshing ? "Retrying..." : "Retry Loading Leads"}</span>
            </button>
          </section>
        ) : (
          <>
            <DailyOverviewStrip
              metrics={snapshot.summary}
              activeMetricFilter={activeMetricFilter}
              onSelectFilter={handleSelectMetricFilter}
            />

            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[304px_minmax(0,1fr)] min-[1360px]:grid-cols-[356px_minmax(0,1fr)] min-[1360px]:gap-5">
              <NextCallQueue
                actionable={snapshot.queue.actionable}
                upcoming={snapshot.queue.upcoming}
                asOfUtc={snapshot.asOfUtc}
                selectedLeadId={selectedLeadId}
                onSelectLead={handleSelectLead}
              />

              <section
                aria-label="Today's leads table"
                className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-card"
              >
                <LeadTableToolbar
                  filters={filters}
                  counts={{
                    all: allRanked.length,
                    actionable: snapshot.queue.actionable.length,
                    upcoming: snapshot.queue.upcoming.length,
                    excluded: snapshot.queue.excluded.length,
                  }}
                  visibleCount={filteredItems.length}
                  totalCount={allRanked.length}
                  hasActiveFilters={hasActiveFilters}
                  onChange={handleFilterChange}
                  onReset={handleResetFilters}
                />

                <LeadTable
                  items={filteredItems}
                  asOfUtc={snapshot.asOfUtc}
                  selectedLeadId={selectedLeadId}
                  onSelectLead={handleSelectLead}
                  onResetFilters={handleResetFilters}
                />
              </section>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 pt-1 pb-2 text-[11px] text-ink-muted">
              <span>
                Connected to Supabase PostgreSQL ({allRanked.length} synthetic
                leads · masked phone numbers only).
              </span>
              <span>
                Calls and caller-approved AI reviews persist in Supabase.
              </span>
            </footer>
          </>
        )}
      </main>

      <LeadDrawer
        rankedLead={selectedRankedLead}
        callLogs={activeDetail?.data?.callLogs ?? []}
        aiSuggestions={activeDetail?.data?.aiSuggestions ?? []}
        isLoadingDetail={Boolean(activeDetail?.isLoading)}
        detailError={activeDetail?.error ?? null}
        isUpdatingOptOut={isUpdatingOptOut}
        optOutError={optOutError}
        asOfUtc={snapshot ? new Date(snapshot.asOfUtc) : new Date(0)}
        onClose={handleCloseDrawer}
        onRetryDetail={() => {
          if (selectedLeadId) void fetchLeadDetail(selectedLeadId);
        }}
        onToggleOptOut={(leadId, next) => void handleToggleOptOut(leadId, next)}
        onCallSaved={(leadId, saved) => void handleCallSaved(leadId, saved)}
        onAiSuggestionSaved={(leadId, saved) =>
          void handleAiSuggestionSaved(leadId, saved)
        }
        onUnauthorized={redirectToLogin}
      />
    </div>
  );
}

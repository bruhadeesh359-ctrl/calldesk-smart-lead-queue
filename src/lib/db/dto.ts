import {
  formatLeadSource,
  getActiveDisplayInterest,
} from "@/lib/domain/format";
import { matchesMaskedPhoneQuery } from "@/lib/domain/phone";
import type {
  AiSuggestion,
  CallLog,
  InterestLevel,
  LeadRecord,
  LeadSource,
  LeadStatus,
  RankedLead,
  RankedLeadQueue,
} from "@/lib/domain/schemas";
import { isSameIstDay } from "@/lib/domain/time";

export interface DailyOverviewMetricsDto {
  overdueCallbacks: number;
  dueLaterToday: number;
  actionableLeads: number;
  callsLoggedToday: number;
  excludedLeads: number;
}

export interface WorkspaceSnapshotDto {
  asOfUtc: string;
  summary: DailyOverviewMetricsDto;
  queue: RankedLeadQueue;
  leads: LeadRecord[];
}

export interface LeadDetailDto {
  asOfUtc: string;
  rankedLead: RankedLead;
  callLogs: CallLog[];
  aiSuggestions: AiSuggestion[];
}

export interface LogCallResponseDto {
  idempotentReplay: boolean;
  callLog: CallLog;
  lead: LeadRecord;
}

export type WorkspaceBucketFilter =
  | "all"
  | "actionable"
  | "overdue"
  | "upcoming"
  | "due_today"
  | "excluded";

export interface WorkspaceLeadFilters {
  search: string;
  bucket: WorkspaceBucketFilter;
  status: LeadStatus | "all";
  source: LeadSource | "all";
  interest: InterestLevel | "all" | "none";
}

export function filterRankedLeads(
  items: readonly RankedLead[],
  filters: WorkspaceLeadFilters,
  asOfUtc: string,
): RankedLead[] {
  const query = filters.search.trim().toLowerCase();

  return items.filter((item) => {
    const { lead } = item;

    if (filters.bucket === "actionable" && item.bucket !== "actionable") {
      return false;
    }
    if (filters.bucket === "overdue" && item.tier !== "overdue_callback") {
      return false;
    }
    if (filters.bucket === "upcoming" && item.bucket !== "upcoming") {
      return false;
    }
    if (
      filters.bucket === "due_today" &&
      !(
        item.bucket === "upcoming" &&
        lead.nextFollowUpAt !== null &&
        isSameIstDay(lead.nextFollowUpAt, asOfUtc)
      )
    ) {
      return false;
    }
    if (filters.bucket === "excluded" && item.bucket !== "excluded") {
      return false;
    }

    if (filters.status !== "all" && lead.status !== filters.status) {
      return false;
    }
    if (filters.source !== "all" && lead.source !== filters.source) {
      return false;
    }

    if (filters.interest !== "all") {
      const activeInterest = lead.isOptedOut
        ? null
        : getActiveDisplayInterest(lead.status, lead.interestLevel);
      if (filters.interest === "none" && activeInterest !== null) {
        return false;
      }
      if (
        filters.interest !== "none" &&
        activeInterest !== filters.interest
      ) {
        return false;
      }
    }

    if (query.length > 0) {
      const nameMatch = lead.customerName.toLowerCase().includes(query);
      const sourceMatch = formatLeadSource(lead.source)
        .toLowerCase()
        .includes(query);
      const phoneMatch = matchesMaskedPhoneQuery(lead.phoneMasked, query);
      if (!nameMatch && !sourceMatch && !phoneMatch) {
        return false;
      }
    }

    return true;
  });
}

const ZONE_LABELS: Record<string, string> = {
  LECTURE_HALL_1: "Lecture Hall 1",
  LECTURE_HALL_2: "Lecture Hall 2",
  CENTRAL_LIBRARY: "Central Library",
  MESS_CANTEEN: "Mess & Canteen",
  HOSTEL_BLOCK_A: "Hostel Block A",
  STUDENT_ACTIVITY_CENTER: "Student Activity Center",
  ACADEMIC_GUARD_DESK: "Academic Guard Desk",
  MAIN_GATE_SECURITY: "Main Gate Security",
  MAIN_GATE_DESK: "Main Gate Security",
};

const CATEGORY_LABELS: Record<string, string> = {
  ELECTRONICS: "Electronics",
  ID_CARD: "ID Card",
  WALLET: "Wallet",
  KEYS: "Keys",
  ACCESSORIES: "Accessories",
  BOOKS: "Books",
  OTHER: "Other",
};

const STATUS_LABELS: Record<string, string> = {
  OPEN: "Open",
  MATCHED: "Matched",
  VERIFIED: "Verified",
  HANDOFF_SCHEDULED: "Handoff Scheduled",
  RECOVERED: "Recovered",
  ESCALATED_ADMIN: "Admin Review",
  IN_PROGRESS: "In Progress",
  REJECTED: "Rejected",
  SCHEDULED: "Scheduled",
  COMPLETED: "Completed",
  FLAGGED: "Flagged",
  SKIPPED: "Skipped",
  ERROR: "Error",
};

const AGENT_LABELS: Record<string, string> = {
  ForensicIntakeAgent: "Forensic Intake",
  SpatioTemporalMatcherAgent: "Spatio-Temporal Matcher",
  BlindVerifierAgent: "Blind Verifier",
  TriageNotifierAgent: "Triage & Notifier",
  RecoveryCoordinatorAgent: "Recovery Coordinator",
  Orchestrator: "Orchestrator",
};

const TRACE_ACTION_LABELS: Record<string, string> = {
  UNIFIED_VISION_AND_EMBEDDING: "Unified Vision & Embedding",
  UNIFIED_VISION_AND_PII_REDACTION: "Unified Vision & PII Redaction",
  CAUSAL_GRAPH_AND_MICRODEFECT_MATCH: "Causal Graph & Micro-Defect Match",
  OCR_AND_ALERT_ROUTING: "OCR & Alert Routing",
  PROACTIVE_OCR_DIRECTORY_MATCH: "Proactive OCR Directory Match",
  WHATSAPP_CHAOS_FILTER: "WhatsApp Chaos Filter",
  START_BLIND_CHALLENGE: "Start Blind Verification",
  EVALUATE_BLIND_RUBRIC: "Evaluate Blind Rubric",
  GRAY_ZONE_ESCALATION: "Gray-Zone Escalation",
  USER_MANAGEMENT_ESCALATION: "Campus Management Escalation",
  SCHEDULE_SAFE_HANDOVER: "Schedule Safe Handover",
  CONFIRM_OTP_AND_AWARD_KARMA: "Confirm OTP & Award Karma",
  AGING_ESCALATION_SIMULATION: "Aging Locker Escalation",
};

function toTitleCase(raw: string): string {
  return raw
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Formats an internal campus zone enum ID (e.g., `ACADEMIC_GUARD_DESK`) into a clean UI label.
 */
export function formatZoneName(zoneId: string): string {
  return ZONE_LABELS[zoneId] ?? toTitleCase(zoneId);
}

/**
 * Formats an internal item category enum (e.g., `ID_CARD`) into a clean UI label.
 */
export function formatCategory(category: string): string {
  return CATEGORY_LABELS[category] ?? toTitleCase(category);
}

/**
 * Formats an internal workflow status enum into a clean UI label.
 */
export function formatStatus(status: string): string {
  return STATUS_LABELS[status] ?? toTitleCase(status);
}

/**
 * Formats an internal agent trace action key into a clean UI label.
 */
export function formatTraceAction(action: string): string {
  return TRACE_ACTION_LABELS[action] ?? toTitleCase(action);
}

/**
 * Formats a report direction enum (`LOST` / `FOUND`) into title case.
 */
export function formatReportType(reportType: string): string {
  return reportType === "FOUND"
    ? "Found"
    : reportType === "LOST"
      ? "Lost"
      : toTitleCase(reportType);
}

/**
 * Formats an internal agent identifier into a concise display label.
 */
export function formatAgentName(agentName: string): string {
  return AGENT_LABELS[agentName] ?? agentName;
}

/**
 * Formats an ISO timestamp into a concise relative label (e.g., `18m ago`, `2h ago`, `3d ago`).
 */
export function formatRelativeTime(isoTimestamp: string): string {
  const tsMs = Date.parse(isoTimestamp);
  if (!Number.isFinite(tsMs)) {
    return "Just now";
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(tsMs).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

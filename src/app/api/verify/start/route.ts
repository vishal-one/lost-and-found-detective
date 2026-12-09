import { NextResponse } from "next/server";
import { processVerificationPipeline } from "@/agents/orchestrator";
import { scheduleHandover } from "@/agents/recoveryCoordinator";
import {
  VerifyStartRequestSchema,
  type HandoffRecord,
  type VerificationSession,
} from "@/schemas/detective";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";
import { getStore } from "@/services/store";

function sanitizeSessionForClient(
  session: VerificationSession,
): Omit<VerificationSession, "admin_comparison"> {
  const { admin_comparison: _omit, ...rest } = session;
  return rest;
}

function sanitizeHandoffForClient(handoff: HandoffRecord | undefined): HandoffRecord | undefined {
  if (!handoff) return undefined;
  const copy = { ...handoff };
  delete copy.otp_hash;
  return copy;
}

/**
 * Checks for an existing active/verified/escalated Blind Verification session and any issued
 * Safe Handoff Ticket so navigating to `/verify/[id]` or refreshing preserves state cleanly.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const foundItemId = url.searchParams.get("found_item_id")?.trim() ?? "";
    const claimantUid = url.searchParams.get("claimant_uid")?.trim() || "demo-claimant";

    if (!foundItemId) {
      return NextResponse.json({ error: "found_item_id is required." }, { status: 400 });
    }

    const store = getStore();
    const [sessions, handoffs, failedElectronics] = await Promise.all([
      store.listVerificationSessions(foundItemId),
      store.listHandoffs(),
      store.getFailedClaimsCount(claimantUid, "ELECTRONICS"),
    ]);

    const itemHandoffs = handoffs.filter((h) => h.found_item_id === foundItemId);
    const ownOrPriorityHandoff =
      itemHandoffs.find((h) => h.claimant_uid === claimantUid) ?? itemHandoffs[0];

    // Prefer claimant's own session, or a VERIFIED/USER_REQUESTED/flagged session linked to this item
    const matchingSessions = sessions.filter(
      (s) =>
        s.claimant_uid === claimantUid ||
        s.status === "VERIFIED" ||
        s.escalation_source === "USER_REQUESTED" ||
        s.escalation_source === "AI_GRAY_ZONE",
    );

    const priority = (s: VerificationSession): number => {
      const ownBoost = s.claimant_uid === claimantUid ? 10 : 0;
      if (s.status === "VERIFIED") return ownBoost + 5;
      if (s.status === "ESCALATED_ADMIN" && s.escalation_source === "USER_REQUESTED") {
        return ownBoost + 4;
      }
      if (s.status === "ESCALATED_ADMIN") return ownBoost + 3;
      if (s.status === "IN_PROGRESS") return ownBoost + 2;
      return ownBoost + 1;
    };

    const existing =
      [...matchingSessions].sort((a, b) => {
        const diff = priority(b) - priority(a);
        if (diff !== 0) return diff;
        return b.updated_at.localeCompare(a.updated_at);
      })[0] ?? null;

    if (!existing || existing.status === "REJECTED") {
      return NextResponse.json({ session: null, recovery_ticket: null });
    }

    let ticket = ownOrPriorityHandoff;
    if (existing.status === "VERIFIED" && !ticket) {
      try {
        ticket = await scheduleHandover(
          {
            verificationId: existing.id,
            foundItemId: existing.found_item_id,
            claimantUid: existing.claimant_uid,
            scheduledSlot: "Today, Next Available Security Desk Window",
          },
          { store },
        );
      } catch {
        // Safe fallback if item status prevents auto-scheduling
      }
    }

    const attemptsRemaining = existing.account_flagged
      ? 0
      : Math.max(0, 3 - failedElectronics);

    return NextResponse.json({
      session: sanitizeSessionForClient(existing),
      recovery_ticket: sanitizeHandoffForClient(ticket) ?? null,
      attempts_remaining: attemptsRemaining,
    });
  } catch {
    return NextResponse.json({ error: "Could not look up verification session." }, { status: 500 });
  }
}

/**
 * Initiates a spoiler-free Blind Verification session for a `found_item_id`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const rate = checkRateLimit(`verify-start:${getRateLimitIdentifier(request)}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded for verification requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = VerifyStartRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }

  try {
    const claimantUid = parsed.data.claimant_uid ?? "demo-claimant";
    const store = getStore();
    const result = await processVerificationPipeline({
      mode: "START",
      foundItemId: parsed.data.found_item_id,
      claimantUid,
      lostItemId: parsed.data.lost_item_id,
    });

    const failedElectronics = await store.getFailedClaimsCount(claimantUid, "ELECTRONICS");
    const attemptsRemaining = result.session.account_flagged
      ? 0
      : Math.max(0, 3 - failedElectronics);

    const safeSession = sanitizeSessionForClient(result.session);

    return NextResponse.json(
      {
        verification_id: safeSession.id,
        questions: safeSession.questions_asked,
        attempts_remaining: attemptsRemaining,
        confidence_score: safeSession.confidence_score,
        status: safeSession.status,
        account_flagged: safeSession.account_flagged ?? false,
        session: safeSession,
        agent_traces: result.traces,
      },
      {
        status: 201,
        headers: {
          "X-RateLimit-Remaining": String(rate.remaining),
        },
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not start verification.";
    const status = message.toLowerCase().includes("not found") ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

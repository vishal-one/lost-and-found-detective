import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { runAgingEscalation, scheduleHandover } from "@/agents/recoveryCoordinator";
import { formatCategory, formatZoneName } from "@/lib/formatters";
import { getStore } from "@/services/store";

const AdminActionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "SIMULATE_7_DAYS"]),
  target_id: z.string().trim().min(1).max(120).optional(),
  admin_note: z.string().trim().max(500).optional(),
});

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Lists `ESCALATED_ADMIN` verification claims, flagged anti-scam accounts, and aging locker items (>= 7 days).
 */
export async function GET(): Promise<NextResponse> {
  try {
    const store = getStore();
    const [sessions, items, failedUserUids] = await Promise.all([
      store.listVerificationSessions(),
      store.listPublicItems(false),
      store.listFlaggedUserUids("ELECTRONICS", 3),
    ]);

    const itemById = new Map(items.map((i) => [i.id, i]));

    const escalations = sessions
      .filter((s) => s.status === "ESCALATED_ADMIN")
      .sort((a, b) => {
        const aUser = a.escalation_source === "USER_REQUESTED" ? 1 : 0;
        const bUser = b.escalation_source === "USER_REQUESTED" ? 1 : 0;
        if (aUser !== bUser) return bUser - aUser;
        return Date.parse(b.updated_at) - Date.parse(a.updated_at);
      })
      .map((s) => {
        const linked = itemById.get(s.found_item_id);
        return {
          ...s,
          item_title: linked?.public_summary.title ?? null,
          item_category: linked ? formatCategory(linked.public_summary.category) : null,
          item_zone: linked ? formatZoneName(linked.zone_id) : null,
        };
      });

    const flaggedAccounts = Array.from(
      new Set([
        ...sessions.filter((s) => s.account_flagged).map((s) => s.claimant_uid),
        ...failedUserUids,
      ]),
    );

    const nowMs = Date.now();
    const agingItems = items.filter((item) => {
      if (item.report_type !== "FOUND" || item.status !== "OPEN") {
        return false;
      }
      const createdMs = Date.parse(item.created_at);
      return Number.isFinite(createdMs) && nowMs - createdMs >= SEVEN_DAYS_MS;
    });

    return NextResponse.json({
      escalations,
      flagged_accounts: flaggedAccounts,
      aging_items: agingItems,
    });
  } catch {
    return NextResponse.json({ error: "Failed to load admin escalations." }, { status: 500 });
  }
}

/**
 * Resolves escalated claims (`APPROVE` | `REJECT`) or triggers 7-day aging simulation (`SIMULATE_7_DAYS`).
 */
export async function PATCH(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = AdminActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }

  const { action, target_id, admin_note } = parsed.data;
  const store = getStore();

  try {
    if (action === "SIMULATE_7_DAYS") {
      const escalation = await runAgingEscalation(7, { store });
      await store.addAgentTrace({
        id: `trace-${crypto.randomUUID().slice(0, 8)}`,
        correlation_id: `corr-admin-${crypto.randomUUID().slice(0, 8)}`,
        agent_name: "RecoveryCoordinatorAgent",
        action: "AGING_ESCALATION_SIMULATION",
        summary: `Simulated +7 days: escalated ${escalation.agedItemsCount} item(s) at 55% threshold.`,
        duration_ms: 5,
        status: "COMPLETED",
        timestamp: new Date().toISOString(),
      });
      return NextResponse.json({ action, escalation });
    }

    if (!target_id) {
      return NextResponse.json(
        { error: "target_id is required for APPROVE or REJECT actions." },
        { status: 400 },
      );
    }

    const session = await store.getVerificationSession(target_id);
    if (!session) {
      return NextResponse.json({ error: "Escalated session not found." }, { status: 404 });
    }

    const now = new Date().toISOString();
    if (action === "APPROVE") {
      session.status = "VERIFIED";
      session.confidence_score = Math.max(0.85, session.confidence_score);
      session.admin_note = admin_note ?? null;
      session.updated_at = now;
      session.messages.push({
        id: `msg-${crypto.randomUUID().slice(0, 8)}`,
        role: "system",
        content: `Security Admin APPROVED claim${admin_note ? `: ${admin_note}` : "."}`,
        timestamp: now,
      });
      await store.saveVerificationSession(session);
      await store.updateItemStatus(session.found_item_id, "VERIFIED");

      const handoff = await scheduleHandover(
        {
          verificationId: session.id,
          foundItemId: session.found_item_id,
          claimantUid: session.claimant_uid,
          scheduledSlot: "Security Admin Approved Window",
        },
        { store },
      );

      return NextResponse.json({ action, session, recovery_ticket: handoff });
    }

    // REJECT
    session.status = "REJECTED";
    session.admin_note = admin_note ?? null;
    session.updated_at = now;
    session.messages.push({
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: "system",
      content: `Security Admin REJECTED claim${admin_note ? `: ${admin_note}` : "."}`,
      timestamp: now,
    });
    await store.saveVerificationSession(session);

    const item = await store.getPublicItem(session.found_item_id);
    if (item) {
      await store.incrementFailedClaims(session.claimant_uid, item.public_summary.category);
    }

    return NextResponse.json({ action, session });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Admin action failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

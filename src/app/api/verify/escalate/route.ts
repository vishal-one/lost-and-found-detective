import { NextResponse } from "next/server";
import { selectMutualSafeCheckpoint } from "@/agents/recoveryCoordinator";
import { formatZoneName } from "@/lib/formatters";
import { VerifyEscalateRequestSchema } from "@/schemas/detective";
import { checkRateLimit, getRateLimitIdentifier } from "@/services/rateLimit";
import { getStore } from "@/services/store";

function generateTicketCode(): string {
  const randomDigits = Math.floor(1000 + Math.random() * 9000);
  return `MGMT-${randomDigits}`;
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  try {
    const rate = checkRateLimit(`verify-escalate:${getRateLimitIdentifier(request)}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded. Please try again shortly." },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        },
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = VerifyEscalateRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid escalation request payload",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const { verification_id, found_item_id, reason, contact_info, in_person_proof_note } =
      parsed.data;

    const store = getStore();
    const session = await store.getVerificationSession(verification_id);
    if (!session) {
      return NextResponse.json({ error: "Verification session not found" }, { status: 404 });
    }

    if (session.found_item_id !== found_item_id) {
      return NextResponse.json(
        { error: "Verification session does not match the specified item" },
        { status: 400 },
      );
    }

    const foundItem = await store.getPublicItem(found_item_id);
    const safeCheckpointId = selectMutualSafeCheckpoint(
      foundItem?.zone_id ?? "ACADEMIC_GUARD_DESK",
    );
    const assignedDesk = formatZoneName(safeCheckpointId);
    const ticketCode = session.ticket_code || generateTicketCode();
    const now = new Date().toISOString();

    session.status = "ESCALATED_ADMIN";
    session.escalation_source = "USER_REQUESTED";
    session.ticket_code = ticketCode;
    session.user_escalation_reason = reason;
    session.user_contact_info = contact_info;
    session.in_person_proof_note = in_person_proof_note ?? null;
    session.assigned_desk = assignedDesk;
    session.admin_comparison = `User requested campus management review (${ticketCode}). Reason: ${reason}${
      in_person_proof_note ? ` | In-person proof: ${in_person_proof_note}` : ""
    }`;
    session.updated_at = now;

    await store.saveVerificationSession(session);

    await store.addAgentTrace({
      id: `trace-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      correlation_id: found_item_id,
      agent_name: "BlindVerifierAgent",
      action: "USER_MANAGEMENT_ESCALATION",
      summary: `User requested Campus Management review (${ticketCode}) assigned to ${assignedDesk}.`,
      duration_ms: Date.now() - startedAt,
      status: "FLAGGED",
      timestamp: now,
    });

    return NextResponse.json({
      ticket_code: ticketCode,
      status: "ESCALATED_ADMIN" as const,
      assigned_desk: assignedDesk,
      message: `Sent to Campus Management. Please bring student ID or secondary proof to ${assignedDesk} with ticket ${ticketCode}.`,
    });
  } catch (error) {
    console.error("[/api/verify/escalate] unexpected error:", error);
    return NextResponse.json(
      { error: "Unable to submit management escalation request right now." },
      { status: 500 },
    );
  }
}

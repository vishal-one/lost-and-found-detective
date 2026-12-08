import { NextResponse } from "next/server";
import { confirmHandover, scheduleHandover } from "@/agents/recoveryCoordinator";
import { RecoveryConfirmRequestSchema, RecoveryScheduleRequestSchema } from "@/schemas/detective";
import { getStore } from "@/services/store";

/**
 * Lists scheduled and completed recovery handoff plans.
 */
export async function GET(): Promise<NextResponse> {
  const store = getStore();
  const handoffs = await store.listHandoffs();
  return NextResponse.json({ handoffs });
}

/**
 * Schedules a coordinated campus recovery handoff once blind ownership verification passes.
 */
export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = RecoveryScheduleRequestSchema.safeParse(body);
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
    const handoff = await scheduleHandover({
      verificationId: parsed.data.verification_id,
      foundItemId: parsed.data.found_item_id,
      preferredZoneId: parsed.data.handoff_zone_id,
      scheduledSlot: parsed.data.scheduled_slot,
      claimantUid: parsed.data.claimant_uid ?? "demo-claimant",
    });
    return NextResponse.json({ handoff }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not schedule handoff.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

/**
 * Confirms physical pickup using the 4-digit OTP code.
 */
export async function PATCH(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = RecoveryConfirmRequestSchema.safeParse(body);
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
    const handoff = await confirmHandover(parsed.data.recovery_id, parsed.data.otp);
    return NextResponse.json({ handoff });
  } catch (err) {
    const message = err instanceof Error ? err.message : "OTP confirmation failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

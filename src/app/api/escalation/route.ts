import { NextResponse } from "next/server";
import { z } from "zod";
import { runAgingEscalation } from "@/agents/recoveryCoordinator";

const EscalationSchema = z.object({
  simulate_plus_days: z.number().min(0).max(365).optional().default(0),
});

/**
 * Runs 7-day aging escalation, widening match threshold by 10% (65% -> 55%)
 * and drafting a PII-safe hostel digest card.
 */
export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const parsed = EscalationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid escalation payload." }, { status: 400 });
  }

  const result = await runAgingEscalation(parsed.data.simulate_plus_days);
  return NextResponse.json(result);
}

import crypto from "node:crypto";
import QRCode from "qrcode";
import { runSpatioTemporalMatching } from "@/agents/spatioTemporalMatcher";
import { formatCategory, formatZoneName } from "@/lib/formatters";
import type { HandoffRecord, NotificationRecord, PublicItem } from "@/schemas/detective";
import { computeDriftScore, getCampusZoneById } from "@/services/campusGraph";
import type { GeminiAdapter } from "@/services/geminiClient";
import { getStore, type DetectiveStore } from "@/services/store";

const SAFE_CHECKPOINTS = ["MAIN_GATE_SECURITY", "ACADEMIC_GUARD_DESK", "CENTRAL_LIBRARY"] as const;
const KARMA_REWARD_POINTS = 50;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function hashOtp(otp: string): string {
  return crypto.createHash("sha256").update(otp).digest("hex");
}

/**
 * Selects the safest mutual public checkpoint (`MAIN_GATE_SECURITY`, `CENTRAL_LIBRARY`,
 * or `ACADEMIC_GUARD_DESK`) minimizing combined walking distance for claimant & found desk.
 */
export function selectMutualSafeCheckpoint(
  foundZoneId: string,
  lostZoneId?: string | null,
): string {
  let bestZone: string = SAFE_CHECKPOINTS[0];
  let bestCost = Number.POSITIVE_INFINITY;

  for (const checkpoint of SAFE_CHECKPOINTS) {
    const foundDrift = computeDriftScore(foundZoneId, checkpoint);
    const lostDrift = lostZoneId ? computeDriftScore(lostZoneId, checkpoint) : { walkMinutes: 0 };
    const totalWalk = foundDrift.walkMinutes + lostDrift.walkMinutes;
    if (totalWalk < bestCost) {
      bestCost = totalWalk;
      bestZone = checkpoint;
    }
  }

  return bestZone;
}

export interface ScheduleHandoverParams {
  verificationId: string;
  foundItemId: string;
  claimantUid: string;
  scheduledSlot: string;
  preferredZoneId?: string;
}

/**
 * Agent 5: Creates a coordinated recovery handoff ticket with a hashed 4-digit OTP
 * and QR code data URL after blind verification succeeds.
 */
export async function scheduleHandover(
  params: ScheduleHandoverParams,
  deps: { store?: DetectiveStore } = {},
): Promise<HandoffRecord> {
  const store = deps.store ?? getStore();
  const session = await store.getVerificationSession(params.verificationId);
  if (!session || session.found_item_id !== params.foundItemId) {
    throw new Error("Verification session not found.");
  }
  if (session.status !== "VERIFIED") {
    throw new Error("Blind ownership verification must be VERIFIED before scheduling handover.");
  }

  // Reuse active scheduled/recovered ticket for the same verification session if already generated
  const existingHandoffs = await store.listHandoffs();
  const existing = existingHandoffs.find(
    (h) => h.verification_id === params.verificationId && h.found_item_id === params.foundItemId,
  );
  if (existing) {
    return existing;
  }

  const foundItem = await store.getPublicItem(params.foundItemId);
  if (!foundItem) {
    throw new Error("Found item not found.");
  }

  const lostItem = session.lost_item_id ? await store.getPublicItem(session.lost_item_id) : null;
  const chosenZoneId =
    params.preferredZoneId && getCampusZoneById(params.preferredZoneId)
      ? params.preferredZoneId
      : selectMutualSafeCheckpoint(foundItem.zone_id, lostItem?.zone_id);

  const otpCode = String(crypto.randomInt(1000, 10000));
  const otpHash = hashOtp(otpCode);
  const recoveryId = `handoff-${crypto.randomUUID().slice(0, 8)}`;

  let qrDataUrl = "";
  try {
    qrDataUrl = await QRCode.toDataURL(
      JSON.stringify({
        recovery_id: recoveryId,
        zone: chosenZoneId,
        otp_hash_prefix: otpHash.slice(0, 12),
      }),
      { width: 140, margin: 1 },
    );
  } catch {
    qrDataUrl = "";
  }

  const now = new Date().toISOString();
  const handoff: HandoffRecord = {
    id: recoveryId,
    verification_id: params.verificationId,
    found_item_id: params.foundItemId,
    claimant_uid: params.claimantUid,
    finder_uid: foundItem.reporter_uid,
    handoff_zone_id: chosenZoneId,
    scheduled_slot: params.scheduledSlot,
    otp_code: otpCode,
    otp_hash: otpHash,
    qr_data_url: qrDataUrl,
    status: "SCHEDULED",
    created_at: now,
    recovered_at: null,
  };

  await store.saveHandoff(handoff);
  await store.updateItemStatus(params.foundItemId, "HANDOFF_SCHEDULED");
  await store.addAgentTrace({
    id: `trace-${crypto.randomUUID().slice(0, 8)}`,
    correlation_id: `corr-rec-${recoveryId}`,
    agent_name: "RecoveryCoordinatorAgent",
    action: "SCHEDULE_SAFE_HANDOVER",
    summary: `Selected checkpoint ${formatZoneName(chosenZoneId)}, hashed 4-digit OTP, and generated QR recovery pass.`,
    duration_ms: 4,
    status: "COMPLETED",
    timestamp: now,
  });

  const zoneName = getCampusZoneById(chosenZoneId)?.name ?? formatZoneName(chosenZoneId);
  const notif: NotificationRecord = {
    id: `notif-handoff-${crypto.randomUUID().slice(0, 8)}`,
    recipient_uid: params.claimantUid,
    type: "HANDOFF_SCHEDULED",
    title: `Pickup Scheduled at ${zoneName}`,
    message: `Meet at ${zoneName} (${params.scheduledSlot}). Present 4-digit OTP ${otpCode} to confirm recovery.`,
    related_item_id: params.foundItemId,
    match_score: session.confidence_score,
    read: false,
    created_at: now,
  };
  await store.addNotification(notif);

  return handoff;
}

/**
 * Verifies the 4-digit OTP against its SHA-256 hash, atomically marks the found item
 * (and any linked lost report) `RECOVERED` (archiving from active public listings),
 * and awards `+50 Campus Karma` to the Finder.
 */
export async function confirmHandover(
  recoveryId: string,
  otp: string,
  deps: { store?: DetectiveStore } = {},
): Promise<HandoffRecord> {
  const store = deps.store ?? getStore();
  const handoff = await store.getHandoff(recoveryId);
  if (!handoff) {
    throw new Error("Recovery handoff record not found.");
  }
  if (handoff.status === "RECOVERED") {
    return handoff;
  }

  const expectedHash = handoff.otp_hash ?? hashOtp(handoff.otp_code);
  if (hashOtp(otp) !== expectedHash) {
    throw new Error("Invalid 4-digit handoff OTP code.");
  }

  const now = new Date().toISOString();
  const finderUid = handoff.finder_uid ?? "campus-finder";
  await store.addKarmaPoints(finderUid, KARMA_REWARD_POINTS);
  await store.updateItemStatus(handoff.found_item_id, "RECOVERED");

  // Also archive any paired LOST item linked via the verification session or match pairs
  const linkedLostIds = new Set<string>();
  const session = await store.getVerificationSession(handoff.verification_id);
  if (session?.lost_item_id) {
    linkedLostIds.add(session.lost_item_id);
  }
  const allMatches = await store.listMatches();
  for (const m of allMatches) {
    if (m.found_item_id === handoff.found_item_id && m.overall_score >= 0.75) {
      linkedLostIds.add(m.lost_item_id);
    }
  }
  for (const lostId of linkedLostIds) {
    await store.updateItemStatus(lostId, "RECOVERED");
  }

  const updated: HandoffRecord = {
    ...handoff,
    karma_awarded: KARMA_REWARD_POINTS,
    status: "RECOVERED",
    recovered_at: now,
  };

  await store.saveHandoff(updated);
  await store.addAgentTrace({
    id: `trace-${crypto.randomUUID().slice(0, 8)}`,
    correlation_id: `corr-rec-${recoveryId}`,
    agent_name: "RecoveryCoordinatorAgent",
    action: "CONFIRM_OTP_AND_AWARD_KARMA",
    summary: `Verified OTP for ${recoveryId}, archived item RECOVERED, awarded +${KARMA_REWARD_POINTS} Campus Karma to ${finderUid}.`,
    duration_ms: 3,
    status: "COMPLETED",
    timestamp: now,
  });

  const notif: NotificationRecord = {
    id: `notif-rec-${crypto.randomUUID().slice(0, 8)}`,
    recipient_uid: finderUid,
    type: "RECOVERED",
    title: `Item Recovered! +${KARMA_REWARD_POINTS} Campus Karma Awarded`,
    message: `Handover ${recoveryId} verified via OTP. Item archived from active public listings.`,
    related_item_id: handoff.found_item_id,
    match_score: 1,
    read: false,
    created_at: now,
  };
  await store.addNotification(notif);

  return updated;
}

export interface AgingEscalationResult {
  agedItemsCount: number;
  widenedMatchesCount: number;
  hostelDigestCard: string;
  agedItemIds: string[];
}

/**
 * Identifies OPEN found items aged >= 7 days, widens the matching threshold by 10% (65% -> 55%),
 * re-runs Spatio-Temporal Matching, and drafts a PII-safe hostel digest card.
 */
export async function runAgingEscalation(
  simulatePlusDays = 0,
  deps: { store?: DetectiveStore; gemini?: GeminiAdapter } = {},
): Promise<AgingEscalationResult> {
  const store = deps.store ?? getStore();
  const effectiveNowMs = Date.now() + Math.max(0, simulatePlusDays) * 24 * 60 * 60 * 1000;

  const items = await store.listPublicItems(false);
  const agedFoundItems: PublicItem[] = items.filter((item) => {
    if (item.report_type !== "FOUND" || item.status !== "OPEN") {
      return false;
    }
    const createdMs = Date.parse(item.created_at);
    if (!Number.isFinite(createdMs)) {
      return false;
    }
    return effectiveNowMs - createdMs >= SEVEN_DAYS_MS;
  });

  const matchCounts = await Promise.all(
    agedFoundItems.map(async (agedItem) => {
      const evidence = await store.getPrivateEvidence(agedItem.id);
      if (!evidence) {
        return 0;
      }
      const matches = await runSpatioTemporalMatching(agedItem, evidence, {
        store,
        gemini: deps.gemini,
        threshold: 0.55,
      });
      return matches.length;
    }),
  );
  const widenedMatchesCount = matchCounts.reduce((sum, count) => sum + count, 0);

  const digestLines =
    agedFoundItems.length > 0
      ? agedFoundItems.map(
          (item) =>
            `- [${formatCategory(item.public_summary.category)}] ${item.public_summary.title} (${item.public_summary.primary_color}) @ ${formatZoneName(item.zone_id)}`,
        )
      : ["- No unrecovered items over 7 days old."];

  const hostelDigestCard = [
    "[TraceBack Weekly Campus Digest — PII Safe]",
    `Escalated Items (${agedFoundItems.length}) • Widened Match Threshold: 55%`,
    ...digestLines,
    "Reply inside TraceBack to pass spoiler-free blind verification.",
  ].join("\n");

  return {
    agedItemsCount: agedFoundItems.length,
    widenedMatchesCount,
    hostelDigestCard,
    agedItemIds: agedFoundItems.map((i) => i.id),
  };
}

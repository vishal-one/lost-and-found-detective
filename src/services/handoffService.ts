import crypto from "node:crypto";
import type { HandoffRecord, NotificationRecord } from "@/schemas/detective";
import { getCampusZoneById } from "@/services/campusGraph";
import type { DetectiveStore } from "@/services/store";

/**
 * Schedules a coordinated campus recovery handoff after blind ownership verification succeeds.
 */
export async function scheduleRecoveryHandoff(
  store: DetectiveStore,
  params: {
    verificationId: string;
    foundItemId: string;
    handoffZoneId: string;
    scheduledSlot: string;
    claimantUid: string;
  },
): Promise<HandoffRecord> {
  const session = await store.getVerificationSession(params.verificationId);
  if (!session || session.found_item_id !== params.foundItemId) {
    throw new Error("Verification session not found.");
  }
  if (session.status !== "VERIFIED") {
    throw new Error("Blind ownership verification must pass before scheduling handoff.");
  }

  const zone = getCampusZoneById(params.handoffZoneId);
  if (!zone) {
    throw new Error("Invalid handoff campus zone.");
  }

  const otpCode = String(crypto.randomInt(1000, 10000));
  const now = new Date().toISOString();

  const handoff: HandoffRecord = {
    id: `handoff-${crypto.randomUUID().slice(0, 8)}`,
    verification_id: params.verificationId,
    found_item_id: params.foundItemId,
    claimant_uid: params.claimantUid,
    handoff_zone_id: params.handoffZoneId,
    scheduled_slot: params.scheduledSlot,
    otp_code: otpCode,
    status: "SCHEDULED",
    created_at: now,
    recovered_at: null,
  };

  await store.saveHandoff(handoff);
  await store.updateItemStatus(params.foundItemId, "HANDOFF_SCHEDULED");

  const notif: NotificationRecord = {
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    recipient_uid: params.claimantUid,
    type: "HANDOFF_SCHEDULED",
    title: `Pickup Scheduled at ${zone.name}`,
    message: `Meet at ${zone.name} (${params.scheduledSlot}). Present 4-digit OTP ${otpCode} at the desk to complete recovery.`,
    related_item_id: params.foundItemId,
    match_score: session.confidence_score,
    read: false,
    created_at: now,
  };
  await store.addNotification(notif);

  return handoff;
}

/**
 * Confirms physical item recovery using the 4-digit OTP handoff code.
 */
export async function confirmRecoveryHandoff(
  store: DetectiveStore,
  recoveryId: string,
  otp: string,
): Promise<HandoffRecord> {
  const handoff = await store.getHandoff(recoveryId);
  if (!handoff) {
    throw new Error("Recovery handoff record not found.");
  }
  if (handoff.status === "RECOVERED") {
    return handoff;
  }
  if (handoff.otp_code !== otp) {
    throw new Error("Invalid 4-digit handoff OTP code.");
  }

  const now = new Date().toISOString();
  const updated: HandoffRecord = {
    ...handoff,
    status: "RECOVERED",
    recovered_at: now,
  };

  await store.saveHandoff(updated);
  await store.updateItemStatus(handoff.found_item_id, "RECOVERED");

  const notif: NotificationRecord = {
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    recipient_uid: handoff.claimant_uid,
    type: "RECOVERED",
    title: "Item Recovery Confirmed",
    message: "Handoff OTP verified. Case closed and marked RECOVERED.",
    related_item_id: handoff.found_item_id,
    match_score: 1,
    read: false,
    created_at: now,
  };
  await store.addNotification(notif);

  return updated;
}

import crypto from "node:crypto";
import type {
  CctvRequestSlip,
  IntakeAnalysis,
  MatchCandidate,
  NotificationRecord,
  PublicItem,
  VerificationSession,
} from "@/schemas/detective";
import { getCampusZoneById } from "@/services/campusGraph";
import { getStore, type DetectiveStore } from "@/services/store";

export interface TriageResult {
  proactiveOcrAlert: NotificationRecord | null;
  preVerifiedTicket: VerificationSession | null;
  cctvSlip: CctvRequestSlip | null;
  matchAlerts: NotificationRecord[];
  whatsappMatchCards: string[];
}

/**
 * Generates a structured Campus CCTV Request Slip for CRITICAL lost reports.
 */
export function generateCctvRequestSlip(item: PublicItem): CctvRequestSlip {
  const eventMs = Date.parse(item.event_timestamp);
  const baseMs = Number.isFinite(eventMs) ? eventMs : Date.now();
  const windowStart = new Date(baseMs - 30 * 60 * 1000).toISOString();
  const windowEnd = new Date(baseMs + 30 * 60 * 1000).toISOString();
  const zoneName = getCampusZoneById(item.zone_id)?.name ?? item.zone_id;

  return {
    reference_code: `CCTV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    building_zone: zoneName,
    lost_window_start: windowStart,
    lost_window_end: windowEnd,
    item_summary: `${item.public_summary.primary_color} ${item.public_summary.title} (${item.public_summary.category})`,
    created_at: new Date().toISOString(),
  };
}

/**
 * Builds a spoiler-free, PII-free copyable WhatsApp Match Card string for high-confidence matches.
 */
export function buildWhatsAppMatchCard(match: MatchCandidate): string {
  const pct = Math.round(match.overall_score * 100);
  const foundZone = getCampusZoneById(match.found_item.zone_id)?.name ?? match.found_item.zone_id;
  const lostZone = getCampusZoneById(match.lost_item.zone_id)?.name ?? match.lost_item.zone_id;

  return [
    `[Lost & Found Detective • ${pct}% Match]`,
    `Item: ${match.found_item.public_summary.title} (${match.found_item.public_summary.category})`,
    `Lost near: ${lostZone} -> Found near: ${foundZone}`,
    `Next step: Open Detective app to complete blind ownership verification (hidden traits remain sealed).`,
  ].join("\n");
}

/**
 * Agent 4 (Triage & Notification):
 * 1. If OCR identity matches `campus_directory`, fires `PROACTIVE_OCR_ALERT` + auto-creates a pre-verified ticket.
 * 2. If item is a CRITICAL LOST report, attaches a structured Campus CCTV Request Slip.
 * 3. For matches >= 75%, emits spoiler-free alerts with copyable WhatsApp Match Cards.
 */
export async function runTriageAndNotifications(
  item: PublicItem,
  analysis: IntakeAnalysis,
  matches: MatchCandidate[],
  deps: { store?: DetectiveStore } = {},
): Promise<TriageResult> {
  const store = deps.store ?? getStore();
  let proactiveOcrAlert: NotificationRecord | null = null;
  let preVerifiedTicket: VerificationSession | null = null;
  let cctvSlip: CctvRequestSlip | null = null;
  const matchAlerts: NotificationRecord[] = [];
  const whatsappMatchCards: string[] = [];

  // 1. OCR Directory Lookup -> Proactive OCR Alert + Pre-verified Ticket
  if (analysis.extracted_identity.has_identity) {
    const member = await store.lookupDirectoryMember(
      analysis.extracted_identity.roll_or_id_number,
      analysis.extracted_identity.full_name,
    );

    if (member) {
      const now = new Date().toISOString();
      if (item.report_type === "FOUND") {
        preVerifiedTicket = {
          id: `verify-ocr-${crypto.randomUUID().slice(0, 8)}`,
          found_item_id: item.id,
          lost_item_id: null,
          claimant_uid: member.uid,
          status: "VERIFIED",
          confidence_score: 0.99,
          points_score: 99,
          turns_count: 0,
          questions_asked: [],
          messages: [
            {
              id: `msg-${crypto.randomUUID().slice(0, 8)}`,
              role: "system",
              content: `Pre-verified via campus_directory OCR match (${member.roll_or_id_number}). Ready for recovery handoff.`,
              timestamp: now,
            },
          ],
          created_at: now,
          updated_at: now,
        };
        await store.saveVerificationSession(preVerifiedTicket);
        await store.updateItemStatus(item.id, "VERIFIED");
      }

      proactiveOcrAlert = {
        id: `notif-ocr-${crypto.randomUUID().slice(0, 8)}`,
        recipient_uid: member.uid,
        type: "PROACTIVE_OCR_ALERT",
        title: `Direct OCR Match: ${item.public_summary.title}`,
        message: `Campus directory matched your ID (${member.roll_or_id_number}) on a ${item.report_type} report at ${item.zone_id}. A pre-verified recovery ticket is ready.`,
        related_item_id: item.id,
        match_score: 0.99,
        read: false,
        created_at: now,
      };
      await store.addNotification(proactiveOcrAlert);
    }
  }

  // 2. CRITICAL LOST Report -> Campus CCTV Request Slip
  if (item.report_type === "LOST" && item.urgency.level === "CRITICAL") {
    cctvSlip = generateCctvRequestSlip(item);
    const slipNotif: NotificationRecord = {
      id: `notif-cctv-${crypto.randomUUID().slice(0, 8)}`,
      recipient_uid: item.reporter_uid,
      type: "VERIFICATION_UPDATE",
      title: `CRITICAL Triage: CCTV Slip ${cctvSlip.reference_code}`,
      message: `Generated Campus CCTV Request Slip for ${cctvSlip.building_zone} (${cctvSlip.lost_window_start} to ${cctvSlip.lost_window_end}).`,
      related_item_id: item.id,
      match_score: null,
      cctv_slip: cctvSlip,
      read: false,
      created_at: new Date().toISOString(),
    };
    await store.addNotification(slipNotif);
  }

  // 3. Matches >= 75% -> Spoiler-free Notification + WhatsApp Match Card
  for (const match of matches) {
    if (match.overall_score < 0.75) {
      continue;
    }
    const card = buildWhatsAppMatchCard(match);
    whatsappMatchCards.push(card);

    const alert: NotificationRecord = {
      id: `notif-match-${crypto.randomUUID().slice(0, 8)}`,
      recipient_uid: match.lost_item.reporter_uid,
      type: "MATCH_FOUND",
      title: `High-Confidence Match (${Math.round(match.overall_score * 100)}%)`,
      message: `"${match.found_item.public_summary.title}" at ${match.found_item.zone_id} matches your lost report. Start blind verification to claim.`,
      related_item_id: match.found_item_id,
      match_score: match.overall_score,
      whatsapp_match_card: card,
      read: false,
      created_at: new Date().toISOString(),
    };
    await store.addNotification(alert);
    matchAlerts.push(alert);
  }

  return {
    proactiveOcrAlert,
    preVerifiedTicket,
    cctvSlip,
    matchAlerts,
    whatsappMatchCards,
  };
}

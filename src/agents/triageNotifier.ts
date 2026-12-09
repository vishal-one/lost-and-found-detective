import crypto from "node:crypto";
import { formatCategory, formatReportType, formatZoneName } from "@/lib/formatters";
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
  const zoneName = getCampusZoneById(item.zone_id)?.name ?? formatZoneName(item.zone_id);

  const hasColorInTitle = item.public_summary.title
    .toLowerCase()
    .includes(item.public_summary.primary_color.toLowerCase());
  const itemSummary = hasColorInTitle
    ? `${item.public_summary.title} (${formatCategory(item.public_summary.category)})`
    : `${item.public_summary.primary_color} ${item.public_summary.title} (${formatCategory(item.public_summary.category)})`;

  return {
    reference_code: `CCTV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    building_zone: zoneName,
    lost_window_start: windowStart,
    lost_window_end: windowEnd,
    item_summary: itemSummary,
    created_at: new Date().toISOString(),
  };
}

/**
 * Builds a spoiler-free, PII-free copyable WhatsApp Match Card string for high-confidence matches.
 */
export function buildWhatsAppMatchCard(match: MatchCandidate): string {
  const pct = Math.round(match.overall_score * 100);
  const foundZone =
    getCampusZoneById(match.found_item.zone_id)?.name ?? formatZoneName(match.found_item.zone_id);
  const lostZone =
    getCampusZoneById(match.lost_item.zone_id)?.name ?? formatZoneName(match.lost_item.zone_id);

  return [
    `[TraceBack • ${pct}% Match]`,
    `Item: ${match.found_item.public_summary.title} (${formatCategory(match.found_item.public_summary.category)})`,
    `Lost near: ${lostZone} -> Found near: ${foundZone}`,
    `Next step: Open TraceBack to complete blind ownership verification (hidden traits remain sealed).`,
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

  const zoneLabel = formatZoneName(item.zone_id);
  const reportLabel = formatReportType(item.report_type);

  // 1. OCR Directory Lookup -> Proactive OCR Alert + Pre-verified Ticket
  const hasIdentitySignal =
    analysis.extracted_identity.has_identity ||
    Boolean(
      analysis.extracted_identity.roll_or_id_number?.trim() ||
        analysis.extracted_identity.full_name?.trim(),
    );

  if (hasIdentitySignal) {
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
              content: `Pre-verified via campus directory OCR match (${member.roll_or_id_number}). Ready for recovery handoff.`,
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
        message: preVerifiedTicket
          ? `Campus directory matched ${member.full_name} (${member.roll_or_id_number}) on a ${reportLabel} report at ${zoneLabel}. A pre-verified recovery ticket is ready.`
          : `Campus directory matched ${member.full_name} (${member.roll_or_id_number}) on a ${reportLabel} report at ${zoneLabel}.`,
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
      title: `Critical Triage: CCTV Slip ${cctvSlip.reference_code}`,
      message: `Generated Campus CCTV Request Slip for ${cctvSlip.building_zone}. Present reference ${cctvSlip.reference_code} at Security Desk.`,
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

    const foundZoneLabel = formatZoneName(match.found_item.zone_id);
    const alert: NotificationRecord = {
      id: `notif-match-${crypto.randomUUID().slice(0, 8)}`,
      recipient_uid: match.lost_item.reporter_uid,
      type: "MATCH_FOUND",
      title: `High-Confidence Match (${Math.round(match.overall_score * 100)}%)`,
      message: `"${match.found_item.public_summary.title}" at ${foundZoneLabel} matches your lost report. Start blind verification to claim.`,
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

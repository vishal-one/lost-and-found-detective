import { NextResponse } from "next/server";
import { selectMutualSafeCheckpoint } from "@/agents/recoveryCoordinator";
import { formatCategory, formatZoneName } from "@/lib/formatters";
import type {
  HandoffRecord,
  MatchCandidate,
  PublicItem,
  VerificationSession,
} from "@/schemas/detective";
import { getStore } from "@/services/store";

type MatchFilterStatus = "ALL" | "PENDING" | "VERIFIED" | "RECOVERED";
type MatchStatus = "PENDING" | "VERIFIED" | "RECOVERED";
type ReporterRole = "STUDENT" | "GUARD_DESK" | "STAFF" | "WHATSAPP_IMPORT";

const SAFE_DEMO_REPORTER_NAMES: Record<string, string> = {
  "demo-student-01": "Vishal Kumar",
  "demo-student-02": "Rohan Verma",
  "demo-user-01": "Vishal Kumar",
  "demo-user-02": "Rohan Verma",
};

function formatReporterMeta(
  reporterUid: string,
  zoneId: string,
): { reported_by_name: string; reporter_role: ReporterRole } {
  const lower = reporterUid.toLowerCase();
  const formattedZone = formatZoneName(zoneId);

  if (lower.includes("guard") || lower.includes("security")) {
    return {
      reported_by_name: `Guard Desk (${formattedZone})`,
      reporter_role: "GUARD_DESK",
    };
  }
  if (
    lower.includes("staff") ||
    lower.includes("volunteer") ||
    lower.includes("desk") ||
    lower.includes("warden") ||
    lower.includes("janitor") ||
    lower.includes("ta") ||
    lower.includes("admin")
  ) {
    return {
      reported_by_name: `${formattedZone} Desk`,
      reporter_role: "STAFF",
    };
  }
  if (lower.includes("whatsapp")) {
    return {
      reported_by_name: "Campus Chat Import",
      reporter_role: "WHATSAPP_IMPORT",
    };
  }
  if (SAFE_DEMO_REPORTER_NAMES[reporterUid]) {
    return {
      reported_by_name: SAFE_DEMO_REPORTER_NAMES[reporterUid],
      reporter_role: "STUDENT",
    };
  }
  return {
    reported_by_name: "Campus Student",
    reporter_role: "STUDENT",
  };
}

function pickBestSession(sessions: VerificationSession[]): VerificationSession | null {
  if (sessions.length === 0) return null;
  const priority = (s: VerificationSession): number => {
    if (s.status === "VERIFIED") return 4;
    if (s.status === "ESCALATED_ADMIN") return 3;
    if (s.status === "IN_PROGRESS") return 2;
    return 1;
  };
  return (
    [...sessions].sort((a, b) => {
      const diff = priority(b) - priority(a);
      if (diff !== 0) return diff;
      return b.updated_at.localeCompare(a.updated_at);
    })[0] ?? null
  );
}

function pickBestHandoff(handoffs: HandoffRecord[]): HandoffRecord | null {
  if (handoffs.length === 0) return null;
  return (
    [...handoffs].sort((a, b) => {
      if (a.status === "RECOVERED" && b.status !== "RECOVERED") return -1;
      if (b.status === "RECOVERED" && a.status !== "RECOVERED") return 1;
      return b.created_at.localeCompare(a.created_at);
    })[0] ?? null
  );
}

function buildPublicMatchItem(item: PublicItem) {
  const reporter = formatReporterMeta(item.reporter_uid, item.zone_id);
  return {
    id: item.id,
    title: item.public_summary.title,
    category: item.public_summary.category,
    formatted_category: formatCategory(item.public_summary.category),
    primary_color: item.public_summary.primary_color,
    zone_id: item.zone_id,
    formatted_zone: formatZoneName(item.zone_id),
    clean_description: item.public_summary.clean_description,
    public_redacted_image_url: item.image_data_url,
    event_timestamp: item.event_timestamp,
    reported_by_name: reporter.reported_by_name,
    reporter_role: reporter.reporter_role,
    status: item.status,
    public_summary: item.public_summary,
  };
}

/**
 * Returns ranked autonomous LOST <-> FOUND candidate matches enriched with sanitized
 * public lost/found item metadata, score breakdown, reporter attribution, verification link,
 * and pickup checkpoint details. Supports `?status=ALL|PENDING|VERIFIED|RECOVERED` and `?min_score=`.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const rawStatus = (url.searchParams.get("status") ?? "ALL").toUpperCase();
    const statusFilter: MatchFilterStatus =
      rawStatus === "PENDING" || rawStatus === "VERIFIED" || rawStatus === "RECOVERED"
        ? rawStatus
        : "ALL";
    const rawMinScore = url.searchParams.get("min_score");
    const parsedMin = rawMinScore !== null ? Number(rawMinScore) : 0;
    const minScore = Number.isFinite(parsedMin) ? Math.max(0, Math.min(100, parsedMin)) : 0;

    const store = getStore();
    const [rawMatches, sessions, handoffs] = await Promise.all([
      store.listMatches(),
      store.listVerificationSessions(),
      store.listHandoffs(),
    ]);

    const sessionsByFoundItem = new Map<string, VerificationSession[]>();
    for (const session of sessions) {
      const list = sessionsByFoundItem.get(session.found_item_id) ?? [];
      list.push(session);
      sessionsByFoundItem.set(session.found_item_id, list);
    }

    const handoffsByFoundItem = new Map<string, HandoffRecord[]>();
    for (const handoff of handoffs) {
      const list = handoffsByFoundItem.get(handoff.found_item_id) ?? [];
      list.push(handoff);
      handoffsByFoundItem.set(handoff.found_item_id, list);
    }

    const enriched = rawMatches
      .map((match: MatchCandidate) => {
        const bestSession = pickBestSession(sessionsByFoundItem.get(match.found_item_id) ?? []);
        const bestHandoff = pickBestHandoff(handoffsByFoundItem.get(match.found_item_id) ?? []);

        let status: MatchStatus = "PENDING";
        if (
          match.found_item.status === "RECOVERED" ||
          match.lost_item.status === "RECOVERED" ||
          bestHandoff?.status === "RECOVERED"
        ) {
          status = "RECOVERED";
        } else if (match.found_item.status === "VERIFIED" || bestSession?.status === "VERIFIED") {
          status = "VERIFIED";
        }

        const totalScore = Math.max(0, Math.min(100, Math.round(match.overall_score * 100)));
        const visualScore = Math.max(
          0,
          Math.min(
            100,
            Math.round((match.breakdown?.visual_similarity ?? match.attribute_score) * 100),
          ),
        );
        const semanticScore = Math.max(
          0,
          Math.min(
            100,
            Math.round((match.breakdown?.semantic_similarity ?? match.embedding_similarity) * 100),
          ),
        );
        const spatialScore = Math.max(
          0,
          Math.min(100, Math.round((match.breakdown?.drift_score ?? match.drift_score) * 100)),
        );
        const temporalScore = Math.max(
          0,
          Math.min(100, Math.round((match.breakdown?.time_compatibility ?? 0.9) * 100)),
        );

        const safeCheckpointZoneId =
          bestHandoff?.handoff_zone_id ??
          selectMutualSafeCheckpoint(match.found_item.zone_id, match.lost_item.zone_id);
        const pickupCheckpoint = formatZoneName(safeCheckpointZoneId);

        const lostPublic = buildPublicMatchItem(match.lost_item);
        const foundPublic = {
          ...buildPublicMatchItem(match.found_item),
          pickup_checkpoint: pickupCheckpoint,
        };

        const recoveryTicket =
          (status === "VERIFIED" || status === "RECOVERED") && bestHandoff
            ? {
                id: bestHandoff.id,
                status: bestHandoff.status,
                otp_code: bestHandoff.otp_code,
                qr_data_url: bestHandoff.qr_data_url,
                handoff_zone_id: bestHandoff.handoff_zone_id,
                formatted_handoff_zone: formatZoneName(bestHandoff.handoff_zone_id),
                scheduled_slot: bestHandoff.scheduled_slot,
              }
            : null;

        return {
          id: match.id,
          lost_item_id: match.lost_item_id,
          found_item_id: match.found_item_id,
          total_score: totalScore,
          overall_score: match.overall_score,
          status,
          reasoning: match.reasoning || match.drift_reason,
          breakdown: {
            visual: visualScore,
            semantic: semanticScore,
            spatial: spatialScore,
            temporal: temporalScore,
          },
          drift_path: match.drift_path,
          drift_reason: match.drift_reason,
          created_at: match.created_at,
          lost_item: lostPublic,
          found_item: foundPublic,
          verification_id: bestSession?.id ?? null,
          recovery_ticket: recoveryTicket,
        };
      })
      .filter((m) => (statusFilter === "ALL" ? true : m.status === statusFilter))
      .filter((m) => m.total_score >= minScore)
      .sort((a, b) => b.total_score - a.total_score);

    return NextResponse.json({ matches: enriched });
  } catch (error) {
    console.error("[/api/matches] unexpected error:", error);
    return NextResponse.json({ error: "Failed to load AI matches." }, { status: 500 });
  }
}

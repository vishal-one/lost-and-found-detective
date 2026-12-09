import campusZonesRaw from "@/data/campusZones.json";
import { formatZoneName } from "@/lib/formatters";
import type { CampusZone } from "@/schemas/detective";

const CAMPUS_ZONES: CampusZone[] = campusZonesRaw as CampusZone[];
const ZONE_MAP = new Map<string, CampusZone>(CAMPUS_ZONES.map((z) => [z.id, z]));

export interface DriftScoreResult {
  score: number;
  walkMinutes: number;
  path: string[];
  reason: string;
}

/**
 * Returns all campus topology zones ordered as defined in `campusZones.json`.
 */
export function getCampusZones(): CampusZone[] {
  return CAMPUS_ZONES;
}

/**
 * Looks up a single campus zone by its canonical ID.
 */
export function getCampusZoneById(zoneId: string): CampusZone | undefined {
  return ZONE_MAP.get(zoneId);
}

/**
 * Computes spatial drift plausibility between a LOST zone and a FOUND zone using
 * Dijkstra's shortest walking time over the campus graph, plus a +0.15 security-desk
 * handoff drift bonus (capped at 1.0) when found at the lost zone's downstream desk
 * or at `MAIN_GATE_SECURITY`.
 */
export function computeDriftScore(lostZoneId: string, foundZoneId: string): DriftScoreResult {
  const lostZone = ZONE_MAP.get(lostZoneId);
  const foundZone = ZONE_MAP.get(foundZoneId);

  if (!lostZone || !foundZone) {
    return {
      score: 0.4,
      walkMinutes: 10,
      path: [lostZoneId, foundZoneId],
      reason: "Unknown zone fallback baseline",
    };
  }

  if (lostZoneId === foundZoneId) {
    return {
      score: 1.0,
      walkMinutes: 0,
      path: [lostZoneId],
      reason: `Same zone (${lostZone.name})`,
    };
  }

  const distances = new Map<string, number>();
  const previous = new Map<string, string | null>();
  const unvisited = new Set<string>();

  for (const zone of CAMPUS_ZONES) {
    distances.set(zone.id, Number.POSITIVE_INFINITY);
    previous.set(zone.id, null);
    unvisited.add(zone.id);
  }
  distances.set(lostZoneId, 0);

  while (unvisited.size > 0) {
    let currentId: string | null = null;
    let smallestDist = Number.POSITIVE_INFINITY;

    for (const candidateId of unvisited) {
      const dist = distances.get(candidateId) ?? Number.POSITIVE_INFINITY;
      if (dist < smallestDist) {
        smallestDist = dist;
        currentId = candidateId;
      }
    }

    if (!currentId || smallestDist === Number.POSITIVE_INFINITY) {
      break;
    }

    unvisited.delete(currentId);
    if (currentId === foundZoneId) {
      break;
    }

    const currentZone = ZONE_MAP.get(currentId);
    if (!currentZone) {
      continue;
    }

    for (const edge of currentZone.neighbors) {
      if (!unvisited.has(edge.zone_id)) {
        continue;
      }
      const alt = smallestDist + edge.walk_minutes;
      const existing = distances.get(edge.zone_id) ?? Number.POSITIVE_INFINITY;
      if (alt < existing) {
        distances.set(edge.zone_id, alt);
        previous.set(edge.zone_id, currentId);
      }
    }
  }

  const walkMinutes = distances.get(foundZoneId) ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(walkMinutes)) {
    return {
      score: 0.25,
      walkMinutes: 15,
      path: [lostZoneId, foundZoneId],
      reason: "Disconnected campus path",
    };
  }

  const path: string[] = [];
  let cursor: string | null = foundZoneId;
  while (cursor) {
    path.unshift(cursor);
    cursor = previous.get(cursor) ?? null;
  }

  // Decay base score smoothly over 0..20 walking minutes
  const baseScore = Math.max(0.2, Math.min(1.0, 1 - walkMinutes / 18));
  const isDownstreamDesk =
    foundZoneId === lostZone.downstream_desk_id || foundZoneId === "MAIN_GATE_SECURITY";
  const driftBonus = isDownstreamDesk ? 0.15 : 0;
  const finalScore = Number(Math.min(1.0, baseScore + driftBonus).toFixed(3));

  const formattedPath = path.map((id) => formatZoneName(id)).join(" -> ");
  const reason = isDownstreamDesk
    ? `${walkMinutes} min walk via ${formattedPath} (+15% security desk drift bonus)`
    : `${walkMinutes} min walk via ${formattedPath}`;

  return {
    score: finalScore,
    walkMinutes,
    path,
    reason,
  };
}

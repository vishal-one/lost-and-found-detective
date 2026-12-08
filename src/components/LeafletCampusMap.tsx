"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { MapPin, Navigation } from "lucide-react";
import type { CampusZone, MatchCandidate, PublicItem } from "@/schemas/detective";

interface LeafletCampusMapProps {
  zones: CampusZone[];
  items: PublicItem[];
  matches: MatchCandidate[];
}

/**
 * Interactive Leaflet Campus Drift Map (dynamically imported with `ssr: false`).
 * Renders zone circle markers, item counts, downstream security desk drift polylines,
 * and a keyboard-accessible zone button bar for WCAG 2.1 AA compliance.
 */
export default function LeafletCampusMap({ zones, items, matches }: LeafletCampusMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string>(zones[0]?.id ?? "LECTURE_HALL_1");

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) {
      return;
    }

    const centerZone = zones[3] ?? zones[0];
    const map = L.map(el, {
      center: [centerZone?.lat ?? 12.9708, centerZone?.lng ?? 77.5952],
      zoom: 16,
      scrollWheelZoom: false,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    const zoneMap = new Map(zones.map((z) => [z.id, z]));

    // Draw downstream security-desk drift arrows
    for (const zone of zones) {
      const target = zoneMap.get(zone.downstream_desk_id);
      if (target && target.id !== zone.id) {
        L.polyline(
          [
            [zone.lat, zone.lng],
            [target.lat, target.lng],
          ],
          {
            color: "#fbbf24",
            weight: 2.5,
            dashArray: "6 6",
            opacity: 0.75,
          },
        ).addTo(map);
      }
    }

    // Highlight active match drift paths
    for (const match of matches.slice(0, 3)) {
      const pts = match.drift_path
        .map((id) => zoneMap.get(id))
        .filter((z): z is CampusZone => Boolean(z))
        .map((z) => [z.lat, z.lng] as [number, number]);
      if (pts.length >= 2) {
        L.polyline(pts, {
          color: "#10b981",
          weight: 4,
          opacity: 0.9,
        }).addTo(map);
      }
    }

    // Zone pins
    for (const zone of zones) {
      const count = items.filter((i) => i.zone_id === zone.id).length;
      const isDesk = zone.type === "SECURITY_DESK";
      const marker = L.circleMarker([zone.lat, zone.lng], {
        radius: isDesk ? 13 : 10,
        color: isDesk ? "#fbbf24" : "#38bdf8",
        fillColor: isDesk ? "#b45309" : "#0369a1",
        fillOpacity: 0.9,
        weight: 2.5,
      }).addTo(map);

      marker.bindTooltip(`${zone.name}: ${count} item(s)`, {
        direction: "top",
        offset: [0, -8],
      });
      marker.on("click", () => setSelectedZoneId(zone.id));
    }

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [zones, items, matches]);

  const selectedZone = zones.find((z) => z.id === selectedZoneId) ?? zones[0];
  const zoneItems = items.filter((i) => i.zone_id === selectedZoneId);

  return (
    <div className="space-y-4">
      <div className="rounded-xl overflow-hidden border border-slate-700 bg-slate-900">
        <div
          ref={containerRef}
          aria-label="Interactive Campus Drift Map"
          className="w-full h-80 sm:h-96"
        />
      </div>

      <div className="rounded-xl bg-slate-900 border border-slate-700 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Navigation className="w-4 h-4 text-amber-300" aria-hidden="true" />
            Keyboard-Accessible Zone Inspector
          </h3>
          <span className="text-xs text-slate-300">
            Dashed Amber = Security Desk Drift • Solid Emerald = Active Match Path
          </span>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Select campus zone pin">
          {zones.map((zone) => {
            const count = items.filter((i) => i.zone_id === zone.id).length;
            const active = zone.id === selectedZoneId;
            return (
              <button
                key={zone.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setSelectedZoneId(zone.id);
                  mapRef.current?.panTo([zone.lat, zone.lng]);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  active
                    ? "bg-amber-400 text-slate-950 border-amber-300"
                    : "bg-slate-800 text-slate-100 border-slate-700 hover:bg-slate-700"
                }`}
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {zone.name} ({count})
                </span>
              </button>
            );
          })}
        </div>

        {selectedZone ? (
          <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 space-y-1">
            <p className="font-bold text-white">
              {selectedZone.name} • Downstream Guard Desk: {selectedZone.downstream_desk_id}
            </p>
            <p>
              {zoneItems.length} item(s):{" "}
              {zoneItems.length > 0
                ? zoneItems.map((i) => i.public_summary.title).join(", ")
                : "None currently logged"}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

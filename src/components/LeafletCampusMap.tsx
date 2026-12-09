"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { MapPin, Navigation } from "lucide-react";
import { formatZoneName } from "@/lib/formatters";
import type { CampusZone, MatchCandidate, PublicItem } from "@/schemas/detective";

interface LeafletCampusMapProps {
  zones: CampusZone[];
  items: PublicItem[];
  matches: MatchCandidate[];
}

/**
 * Interactive Leaflet Campus Drift Map (dynamically imported with `ssr: false` only when Map tab is selected).
 */
export default function LeafletCampusMap({ zones, items, matches }: LeafletCampusMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string>(zones[0]?.id ?? "LECTURE_HALL_1");

  // Initialize Leaflet map once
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

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update zone pins, counts, and drift polylines cleanly without resetting pan/zoom
  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) {
      return;
    }
    group.clearLayers();

    const zoneMap = new Map(zones.map((z) => [z.id, z]));

    // Draw downstream security-desk drift routes
    for (const zone of zones) {
      const target = zoneMap.get(zone.downstream_desk_id);
      if (target && target.id !== zone.id) {
        L.polyline(
          [
            [zone.lat, zone.lng],
            [target.lat, target.lng],
          ],
          {
            color: "#818cf8",
            weight: 2.5,
            dashArray: "6 6",
            opacity: 0.75,
          },
        ).addTo(group);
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
        }).addTo(group);
      }
    }

    for (const zone of zones) {
      const count = items.filter((i) => i.zone_id === zone.id).length;
      const isDesk = zone.type === "SECURITY_DESK";
      const marker = L.circleMarker([zone.lat, zone.lng], {
        radius: isDesk ? 13 : 10,
        color: isDesk ? "#34d399" : "#818cf8",
        fillColor: isDesk ? "#059669" : "#4f46e5",
        fillOpacity: 0.9,
        weight: 2.5,
      }).addTo(group);

      marker.bindTooltip(`${formatZoneName(zone.id)}: ${count} item(s)`, {
        direction: "top",
        offset: [0, -8],
      });
      marker.on("click", () => setSelectedZoneId(zone.id));
    }
  }, [zones, items, matches]);

  const selectedZone = zones.find((z) => z.id === selectedZoneId) ?? zones[0];
  const zoneItems = items.filter((i) => i.zone_id === selectedZoneId);

  return (
    <div className="space-y-4">
      <div className="relative z-0 isolate rounded-2xl overflow-hidden border border-white/10 bg-[#111114]">
        <div
          ref={containerRef}
          role="region"
          aria-label="Interactive Campus Drift Map"
          className="w-full h-80 sm:h-96"
        />
      </div>

      <div className="rounded-2xl bg-[#111114] border border-white/10 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
            <Navigation className="w-4 h-4 text-indigo-400" aria-hidden="true" />
            Keyboard-Accessible Zone Inspector
          </h3>
          <span className="text-xs text-zinc-400">
            Dashed Indigo = Security Desk Drift · Solid Emerald = Active Match Path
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
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  active
                    ? "bg-indigo-600 text-white border-indigo-500"
                    : "bg-[#09090B] text-zinc-200 border-white/10 hover:border-indigo-400/40"
                }`}
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {formatZoneName(zone.id)} ({count})
                </span>
              </button>
            );
          })}
        </div>

        {selectedZone ? (
          <div className="p-3.5 rounded-xl bg-[#09090B] border border-white/10 text-xs text-zinc-300 space-y-1">
            <p className="font-semibold text-white">
              {formatZoneName(selectedZone.id)} · Downstream Guard Desk:{" "}
              {formatZoneName(selectedZone.downstream_desk_id)}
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

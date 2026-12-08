"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { LayoutGrid, Map as MapIcon, Search } from "lucide-react";
import campusZonesRaw from "@/data/campusZones.json";
import { AppShell } from "@/components/AppShell";
import { EvidenceCardGrid } from "@/components/EvidenceCardGrid";
import type { CampusZone, MatchCandidate, PublicItem } from "@/schemas/detective";

const LeafletCampusMap = dynamic(() => import("@/components/LeafletCampusMap"), {
  ssr: false,
  loading: () => (
    <div className="h-80 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-center text-sm text-slate-300">
      Loading Interactive Campus Drift Map...
    </div>
  ),
});

const CAMPUS_ZONES: CampusZone[] = campusZonesRaw as CampusZone[];

/**
 * View 2: Spoiler-Free Discovery & Campus Drift Map (`/explore`).
 * Supports semantic search via `GET /api/items?q=...` and toggling between
 * Blurred Spoiler-Free Card Grid and Leaflet Campus Drift Map.
 */
export default function ExplorePage() {
  const [query, setQuery] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "FOUND" | "LOST">("ALL");
  const [zoneFilter, setZoneFilter] = useState<string>("ALL");
  const [viewMode, setViewMode] = useState<"GRID" | "MAP">("GRID");
  const [items, setItems] = useState<PublicItem[]>([]);
  const [matches, setMatches] = useState<MatchCandidate[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const fetchItems = useCallback(async (qVal: string, typeVal: string, zoneVal: string) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (qVal.trim()) params.set("q", qVal.trim());
      if (typeVal !== "ALL") params.set("type", typeVal);
      if (zoneVal !== "ALL") params.set("zone", zoneVal);

      const [itemsRes, matchesRes] = await Promise.all([
        fetch(`/api/items?${params.toString()}`),
        fetch("/api/matches"),
      ]);
      if (itemsRes.ok) {
        const d = await itemsRes.json();
        setItems((d.items ?? []) as PublicItem[]);
      }
      if (matchesRes.ok) {
        const d = await matchesRes.json();
        setMatches((d.matches ?? []) as MatchCandidate[]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchItems("", "ALL", "ALL");
  }, [fetchItems]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void fetchItems(query, typeFilter, zoneFilter);
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <section
          aria-labelledby="explore-heading"
          className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4"
        >
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <h2 id="explore-heading" className="text-2xl font-extrabold text-white">
                Spoiler-Free Discovery &amp; Campus Drift Map
              </h2>
              <p className="text-sm text-slate-300">
                Semantic search powered by Gemini Embeddings. Thumbnails remain blurred and
                micro-defects stay hidden until blind verification succeeds.
              </p>
            </div>

            <div
              className="inline-flex rounded-xl bg-slate-950 p-1 border border-slate-700"
              role="group"
              aria-label="View mode"
            >
              <button
                type="button"
                aria-pressed={viewMode === "GRID"}
                onClick={() => setViewMode("GRID")}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold ${
                  viewMode === "GRID"
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-200 hover:bg-slate-800"
                }`}
              >
                <LayoutGrid className="w-4 h-4" aria-hidden="true" />
                <span>Card Grid</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "MAP"}
                onClick={() => setViewMode("MAP")}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold ${
                  viewMode === "MAP"
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-200 hover:bg-slate-800"
                }`}
              >
                <MapIcon className="w-4 h-4" aria-hidden="true" />
                <span>Campus Drift Map</span>
              </button>
            </div>
          </div>

          <form
            onSubmit={handleSearch}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-5">
              <label
                htmlFor="explore-search"
                className="block text-xs font-bold text-slate-200 mb-1"
              >
                Semantic Query (e.g., &quot;white earbuds&quot;, &quot;casio calculator&quot;)
              </label>
              <input
                id="explore-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by description, brand, or color..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="explore-type" className="block text-xs font-bold text-slate-200 mb-1">
                Report Type
              </label>
              <select
                id="explore-type"
                value={typeFilter}
                onChange={(e) => {
                  const v = e.target.value as "ALL" | "FOUND" | "LOST";
                  setTypeFilter(v);
                  void fetchItems(query, v, zoneFilter);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="ALL">All Reports</option>
                <option value="FOUND">Found Only</option>
                <option value="LOST">Lost Only</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label htmlFor="explore-zone" className="block text-xs font-bold text-slate-200 mb-1">
                Campus Zone
              </label>
              <select
                id="explore-zone"
                value={zoneFilter}
                onChange={(e) => {
                  const v = e.target.value;
                  setZoneFilter(v);
                  void fetchItems(query, typeFilter, v);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="ALL">All Campus Zones</option>
                {CAMPUS_ZONES.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-extrabold"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                <span>Search</span>
              </button>
            </div>
          </form>
        </section>

        <section aria-labelledby="explore-results-heading">
          <h2 id="explore-results-heading" className="text-lg font-bold text-white mb-4">
            {loading ? "Searching Semantic Index..." : `Matching Public Cases (${items.length})`}
          </h2>

          {viewMode === "GRID" ? (
            <EvidenceCardGrid items={items} blurThumbnails />
          ) : (
            <LeafletCampusMap zones={CAMPUS_ZONES} items={items} matches={matches} />
          )}
        </section>
      </div>
    </AppShell>
  );
}

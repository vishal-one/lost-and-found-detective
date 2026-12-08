"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState, useTransition, type FormEvent } from "react";
import { LayoutGrid, Map as MapIcon, Search } from "lucide-react";
import campusZonesRaw from "@/data/campusZones.json";
import { AppShell } from "@/components/AppShell";
import { EvidenceCardGrid } from "@/components/EvidenceCardGrid";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import { formatZoneName } from "@/lib/formatters";
import type { CampusZone, MatchCandidate, PublicItem } from "@/schemas/detective";

const LeafletCampusMap = dynamic(() => import("@/components/LeafletCampusMap"), {
  ssr: false,
  loading: () => (
    <div className="h-80 rounded-2xl bg-[#111114] border border-white/10 flex items-center justify-center text-sm text-zinc-300">
      Loading Interactive Campus Drift Map...
    </div>
  ),
});

const CAMPUS_ZONES: CampusZone[] = campusZonesRaw as CampusZone[];

/**
 * TraceBack Discovery & Campus Drift Map (`/explore`).
 * Unfiltered initial load returns immediately from cache without AI embedding calls;
 * Leaflet is strictly lazy-loaded only when the user selects the Map view.
 */
export default function ExplorePage() {
  const [query, setQuery] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "FOUND" | "LOST">("ALL");
  const [zoneFilter, setZoneFilter] = useState<string>("ALL");
  const [viewMode, setViewMode] = useState<"GRID" | "MAP">("GRID");
  const [items, setItems] = useState<PublicItem[]>([]);
  const [matches, setMatches] = useState<MatchCandidate[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isPending, startTransition] = useTransition();

  const fetchItems = useCallback(
    async (qVal: string, typeVal: string, zoneVal: string, includeMatches = false) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (qVal.trim()) params.set("q", qVal.trim());
        if (typeVal !== "ALL") params.set("type", typeVal);
        if (zoneVal !== "ALL") params.set("zone", zoneVal);

        const itemsPromise = fetch(`/api/items?${params.toString()}`);
        const matchesPromise = includeMatches ? fetch("/api/matches") : null;

        const itemsRes = await itemsPromise;
        if (itemsRes.ok) {
          const d = await itemsRes.json();
          startTransition(() => {
            setItems((d.items ?? []) as PublicItem[]);
          });
        }
        if (matchesPromise) {
          const matchesRes = await matchesPromise;
          if (matchesRes.ok) {
            const mData = await matchesRes.json();
            setMatches((mData.matches ?? []) as MatchCandidate[]);
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void fetchItems("", "ALL", "ALL", false);
  }, [fetchItems]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void fetchItems(query, typeFilter, zoneFilter, viewMode === "MAP");
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <section
          aria-labelledby="explore-heading"
          className="rounded-2xl bg-[#111114] border border-white/10 p-6 space-y-5"
        >
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1">
              <h1 id="explore-heading" className="text-2xl font-bold text-white">
                Privacy-Shielded Discovery &amp; Campus Map
              </h1>
              <p className="text-sm text-zinc-300">
                Search public reports semantically. Thumbnails stay veiled and micro-defects remain
                sealed until blind ownership verification passes.
              </p>
            </div>

            <div
              className="inline-flex rounded-xl bg-[#09090B] p-1 border border-white/10 shrink-0"
              role="group"
              aria-label="View mode"
            >
              <button
                type="button"
                aria-pressed={viewMode === "GRID"}
                onClick={() => setViewMode("GRID")}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  viewMode === "GRID"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-300 hover:text-white hover:bg-white/5"
                }`}
              >
                <LayoutGrid className="w-4 h-4" aria-hidden="true" />
                <span>Card Grid</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "MAP"}
                onClick={() => {
                  setViewMode("MAP");
                  if (matches.length === 0) {
                    void fetchItems(query, typeFilter, zoneFilter, true);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  viewMode === "MAP"
                    ? "bg-indigo-600 text-white"
                    : "text-zinc-300 hover:text-white hover:bg-white/5"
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
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Semantic Query (e.g., &quot;white earbuds&quot;, &quot;casio calculator&quot;)
              </label>
              <div className="flex items-start gap-2">
                <input
                  id="explore-search"
                  name="q"
                  type="search"
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by description, brand, or color…"
                  className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3.5 py-2 text-sm text-zinc-100 placeholder:text-zinc-500"
                />
                <VoiceInputButton
                  compact
                  label="Speak semantic search query"
                  onTranscript={(text) => {
                    setQuery(text);
                    void fetchItems(text, typeFilter, zoneFilter, viewMode === "MAP");
                  }}
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="explore-type"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Report Type
              </label>
              <select
                id="explore-type"
                value={typeFilter}
                onChange={(e) => {
                  const v = e.target.value as "ALL" | "FOUND" | "LOST";
                  setTypeFilter(v);
                  void fetchItems(query, v, zoneFilter, viewMode === "MAP");
                }}
                className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-zinc-100"
              >
                <option value="ALL">All Reports</option>
                <option value="FOUND">Found Only</option>
                <option value="LOST">Lost Only</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="explore-zone"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Campus Zone
              </label>
              <select
                id="explore-zone"
                value={zoneFilter}
                onChange={(e) => {
                  const v = e.target.value;
                  setZoneFilter(v);
                  void fetchItems(query, typeFilter, v, viewMode === "MAP");
                }}
                className="w-full rounded-xl border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-zinc-100"
              >
                <option value="ALL">All Campus Zones</option>
                {CAMPUS_ZONES.map((z) => (
                  <option key={z.id} value={z.id}>
                    {formatZoneName(z.id)}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                <span>Search</span>
              </button>
            </div>
          </form>
        </section>

        <section aria-labelledby="explore-results-heading">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 id="explore-results-heading" className="text-lg font-bold text-white">
              {loading || isPending
                ? "Searching Campus Index..."
                : `Matching Public Cases (${items.length})`}
            </h2>
          </div>

          {viewMode === "GRID" ? (
            loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {[0, 1, 2, 3, 4, 5].map((idx) => (
                  <div
                    key={idx}
                    className="h-72 rounded-2xl bg-[#111114] border border-white/10 animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <EvidenceCardGrid items={items} />
            )
          ) : (
            <LeafletCampusMap zones={CAMPUS_ZONES} items={items} matches={matches} />
          )}
        </section>
      </div>
    </AppShell>
  );
}

"use client";

import { ItemCard } from "@/components/ItemCard";
import type { PublicItem } from "@/schemas/detective";

interface EvidenceCardGridProps {
  items: PublicItem[];
}

/**
 * Uniform-height, spoiler-free Evidence Card Grid rendering `ItemCard` tiles
 * with clear product imagery and selectively masked PII/clue regions.
 */
export function EvidenceCardGrid({ items }: EvidenceCardGridProps) {
  if (items.length === 0) {
    return (
      <div className="rounded-2xl bg-[#111114] border border-white/10 p-10 text-center text-sm text-zinc-300">
        No public items match the current search or filters.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
      {items.map((item) => (
        <ItemCard key={item.id} item={item} />
      ))}
    </div>
  );
}

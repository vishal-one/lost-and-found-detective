import { NextResponse } from "next/server";
import { getStore } from "@/services/store";

/**
 * Returns ranked autonomous LOST <-> FOUND candidate matches with spatial drift explanations.
 */
export async function GET(): Promise<NextResponse> {
  const store = getStore();
  const matches = await store.listMatches();
  return NextResponse.json({ matches });
}

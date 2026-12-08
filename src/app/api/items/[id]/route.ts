import { NextResponse } from "next/server";
import { stripPrivateEvidence } from "@/services/piiRedactor";
import { getStore } from "@/services/store";

/**
 * Fetches a single spoiler-free public item by ID (`items` only, never `items_private`).
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  const store = getStore();
  const item = await store.getPublicItem(id);
  if (!item) {
    return NextResponse.json({ error: "Item not found." }, { status: 404 });
  }
  return NextResponse.json({ item: stripPrivateEvidence(item) });
}

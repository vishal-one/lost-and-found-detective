import { NextResponse } from "next/server";
import type { AgentTraceEvent } from "@/schemas/detective";
import { getStore } from "@/services/store";

/**
 * Returns recent `agent_traces` both flat and grouped by `correlation_id` for the Live Agent Brain Drawer.
 */
export async function GET(): Promise<NextResponse> {
  try {
    const store = getStore();
    const traces = await store.listAgentTraces();
    const groupedMap = new Map<string, AgentTraceEvent[]>();

    for (const trace of traces) {
      const existing = groupedMap.get(trace.correlation_id) ?? [];
      existing.push(trace);
      groupedMap.set(trace.correlation_id, existing);
    }

    const grouped = Array.from(groupedMap.entries()).map(([correlation_id, events]) => ({
      correlation_id,
      events: [...events].sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    }));

    return NextResponse.json({ traces, grouped });
  } catch {
    return NextResponse.json({ error: "Failed to load agent traces." }, { status: 500 });
  }
}
